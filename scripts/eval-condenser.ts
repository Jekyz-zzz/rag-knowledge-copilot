// Retrieval eval for the query condenser. Run from the repo root:
//   npx -y tsx --conditions=react-server --env-file=.env.local scripts/eval-condenser.ts
// (react-server lets lib/supabase.ts import "server-only" outside Next.)
//
// Per case it retrieves the top 5 chunks for three queries:
//   A = the question alone, B = previous user question + question (the route's fallback),
//   C = condenseQuestion(). A chunk is correct when it contains one of `expect` (case and
//   repeated whitespace ignored) AND belongs to the document whose title contains `expectDoc`.
//   hit@1 = the first chunk is correct, hit@5 = any of the 5 is. A failed condenser misses both.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { retrieve } from "../lib/retriever";
import { condenseQuestion } from "../lib/llm";
import { supabaseServer } from "../lib/supabase";
import { MAX_QUESTION_CHARS, type ChatMessage } from "../lib/history";

const CASE_TYPES = ["followup", "switch", "ambiguous"] as const;
type CaseType = (typeof CASE_TYPES)[number];

interface Case {
  type: CaseType;
  history: ChatMessage[];
  question: string;
  expect: string[];
  expectDoc: string;
}

interface Chunk {
  content: string;
  documentId: string | undefined;
}

interface Hit {
  at1: boolean;
  at5: boolean;
}

const DATASET = join(process.cwd(), "scripts", "condenser-dataset.json");
const CASE_DELAY_MS = 7000;
const CONDENSE_TIMEOUT_MS = 4000; // same as app/api/chat/route.ts
const TOP_K = 5;
const MISS: Hit = { at1: false, at5: false };

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isMessage(m: unknown): m is ChatMessage {
  if (typeof m !== "object" || m === null) return false;
  const r = m as Record<string, unknown>;
  return (r.role === "user" || r.role === "assistant") && typeof r.content === "string";
}

function isCase(v: unknown): v is Case {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Record<string, unknown>;
  return (
    CASE_TYPES.includes(c.type as CaseType) &&
    typeof c.question === "string" &&
    typeof c.expectDoc === "string" &&
    c.expectDoc.length > 0 &&
    Array.isArray(c.expect) &&
    c.expect.length > 0 &&
    c.expect.every((e) => typeof e === "string") &&
    Array.isArray(c.history) &&
    c.history.every(isMessage)
  );
}

function loadDataset(): Case[] {
  const raw: unknown = JSON.parse(readFileSync(DATASET, "utf8"));
  if (!Array.isArray(raw)) throw new Error("condenser-dataset.json must be an array");
  raw.forEach((c, i) => {
    if (!isCase(c)) throw new Error(`condenser-dataset.json: case ${i + 1} is malformed`);
  });
  return raw as Case[];
}

/** id -> title of every document. */
async function documentTitles(): Promise<Map<string, string>> {
  const { data, error } = await supabaseServer().from("documents").select("id, title");
  if (error) throw new Error(`reading documents failed: ${error.message}`);
  const titles = new Map<string, string>();
  for (const row of (data ?? []) as unknown[]) {
    const { id, title } = row as { id?: unknown; title?: unknown };
    if (typeof id === "string" && typeof title === "string") titles.set(id, title);
  }
  return titles;
}

/** Every chunk with its document, paged past Supabase's 1000-row limit. */
async function allChunks(): Promise<Chunk[]> {
  const chunks: Chunk[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await supabaseServer()
      .from("chunks")
      .select("content, document_id")
      .order("id")
      .range(from, from + page - 1);
    if (error) throw new Error(`reading chunks failed: ${error.message}`);
    const rows: unknown[] = data ?? [];
    for (const row of rows) {
      const { content, document_id } = row as { content?: unknown; document_id?: unknown };
      if (typeof content === "string") {
        chunks.push({ content, documentId: typeof document_id === "string" ? document_id : undefined });
      }
    }
    if (rows.length < page) return chunks;
  }
}

/** The one document whose title contains `expectDoc` (case-insensitive), else an error message. */
function resolveDoc(expectDoc: string, titles: Map<string, string>): string | { error: string } {
  const ids = [...titles].filter(([, title]) => norm(title).includes(norm(expectDoc))).map(([id]) => id);
  if (ids.length === 1) return ids[0];
  return { error: ids.length === 0 ? "no document title matches" : `${ids.length} document titles match` };
}

const isCorrect = (chunk: Chunk, c: Case, docId: string) =>
  chunk.documentId === docId && c.expect.some((e) => norm(chunk.content).includes(norm(e)));

async function score(query: string, c: Case, docId: string): Promise<Hit> {
  const chunks: Chunk[] = (await retrieve(query, TOP_K)).map((r) => ({ content: r.content, documentId: r.document_id }));
  const correct = chunks.map((ch) => isCorrect(ch, c, docId));
  return { at1: correct[0] === true, at5: correct.some(Boolean) };
}

/** The condensed query, or null when the condenser fails as the route defines it. */
async function condense(c: Case): Promise<{ query: string | null; note: string }> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), CONDENSE_TIMEOUT_MS);
  try {
    const out = await condenseQuestion(c.question, c.history, abort.signal);
    if (!out) return { query: null, note: "empty output" };
    if (out.length > MAX_QUESTION_CHARS) return { query: null, note: `over ${MAX_QUESTION_CHARS} chars` };
    return { query: out, note: "" };
  } catch (err) {
    const note = abort.signal.aborted
      ? `timeout after ${CONDENSE_TIMEOUT_MS} ms`
      : err instanceof Error
        ? err.message
        : "unknown error";
    return { query: null, note };
  } finally {
    clearTimeout(timer);
  }
}

const mark = (h: Hit) => `${h.at1 ? "1" : "-"}${h.at5 ? "5" : "-"}`;

type Tally = { n: number; a1: number; a5: number; b1: number; b5: number; c1: number; c5: number };
const emptyTally = (): Tally => ({ n: 0, a1: 0, a5: 0, b1: 0, b5: 0, c1: 0, c5: 0 });

function add(t: Tally, a: Hit, b: Hit, c: Hit) {
  t.n++;
  t.a1 += Number(a.at1);
  t.a5 += Number(a.at5);
  t.b1 += Number(b.at1);
  t.b5 += Number(b.at5);
  t.c1 += Number(c.at1);
  t.c5 += Number(c.at5);
}

function tallyLine(label: string, t: Tally): string {
  const f = (x: number) => `${x}/${t.n}`.padStart(5);
  return `  ${label.padEnd(9)} A @1 ${f(t.a1)} @5 ${f(t.a5)}   B @1 ${f(t.b1)} @5 ${f(t.b5)}   C @1 ${f(t.c1)} @5 ${f(t.c5)}`;
}

async function main() {
  const cases = loadDataset();
  const titles = await documentTitles();
  const chunks = await allChunks();

  // Pre-check, same rule as scoring: each case's expectDoc names one document that has a chunk containing an expect.
  const docIds: string[] = [];
  const problems: string[] = [];
  cases.forEach((c, i) => {
    const doc = resolveDoc(c.expectDoc, titles);
    const label = `#${i + 1} expectDoc ${JSON.stringify(c.expectDoc)}, expect ${JSON.stringify(c.expect)}`;
    if (typeof doc !== "string") {
      problems.push(`${label}: ${doc.error}`);
      return;
    }
    docIds.push(doc);
    if (!chunks.some((ch) => isCorrect(ch, c, doc))) problems.push(`${label}: no chunk of "${titles.get(doc)}" contains it`);
  });
  if (problems.length > 0) {
    console.error(`Pre-check failed (${chunks.length} chunks, ${titles.size} documents):\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  console.info(`Pre-check passed: every case has a matching chunk in its document. Running ${cases.length} cases.`);
  console.info("Marks per query: 1 = hit@1, 5 = hit@5, - = miss.\n");

  const totals = new Map<CaseType, Tally>(CASE_TYPES.map((t) => [t, emptyTally()]));
  const overall = emptyTally();

  for (const [i, c] of cases.entries()) {
    if (i > 0) await sleep(CASE_DELAY_MS);
    const docId = docIds[i];

    const previous = c.history.findLast((m) => m.role === "user")?.content;
    const queryB = previous ? `${previous}\n${c.question}` : c.question;
    const { query: queryC, note } = await condense(c);

    const a = await score(c.question, c, docId);
    const b = await score(queryB, c, docId);
    const cHit = queryC !== null ? await score(queryC, c, docId) : MISS;

    add(totals.get(c.type) ?? emptyTally(), a, b, cHit);
    add(overall, a, b, cHit);

    console.info(`#${String(i + 1).padStart(2, "0")} ${c.type.padEnd(9)} A:${mark(a)} B:${mark(b)} C:${mark(cHit)}  ${c.question}`);
    console.info(`    C = ${queryC !== null ? JSON.stringify(queryC) : `FAILED (${note})`}`);
  }

  console.info("\nTotals (hit@1 and hit@5 / cases)");
  for (const [type, t] of totals) console.info(tallyLine(type, t));
  console.info(tallyLine("total", overall));
}

main().catch((err) => {
  console.error("DETAIL ERROR EVAL-CONDENSER:", err);
  process.exit(1);
});
