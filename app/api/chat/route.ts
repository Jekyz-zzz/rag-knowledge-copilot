import { NextResponse } from "next/server";
import OpenAI from "openai";
import { retrieve, type RetrievedChunk } from "@/lib/retriever";
import { answerStream, condenseQuestion, extractQuotes, isCapacityError, isRefusal } from "@/lib/llm";
import { CAPACITY_MESSAGE } from "@/lib/errors";
import { MAX_QUESTION_CHARS, QUESTION_TOO_LONG_MESSAGE, sanitizeHistory, type ChatMessage } from "@/lib/history";
import { supabaseServer } from "@/lib/supabase";
import { SOURCES_DELIMITER, type Source } from "@/lib/sources";
import { citedNumbers } from "@/lib/markdown";
import { matchQuotes } from "@/lib/quotes";

export const runtime = "nodejs";
export const maxDuration = 30;

function getQuestion(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const q = (value as Record<string, unknown>).question;
  return typeof q === "string" && q.trim() ? q.trim() : null;
}

// Titles for the sources panel. Best effort: a failed lookup only means sources without a title.
async function documentTitles(contexts: RetrievedChunk[]): Promise<Map<string, string>> {
  const ids = Array.from(new Set(contexts.map((c) => c.document_id).filter((id): id is string => !!id)));
  const titles = new Map<string, string>();
  if (ids.length === 0) return titles;
  const { data, error } = await supabaseServer().from("documents").select("id, title").in("id", ids);
  if (error) {
    console.error("DETAIL ERROR CHAT (titles):", error);
    return titles;
  }
  for (const row of data ?? []) {
    if (typeof row.id === "string" && typeof row.title === "string") titles.set(row.id, row.title);
  }
  return titles;
}

const QUOTE_TIMEOUT_MS = 8000;

/**
 * Highlight ranges per source, or null when the lookup was skipped or failed (sources then go out
 * without marks). Cited sources get their matched ranges, [] when no quote matched; uncited none.
 */
async function quoteMarks(
  question: string,
  answer: string,
  contexts: RetrievedChunk[],
  abort: AbortController
): Promise<Map<number, [number, number][]> | null> {
  const cited = Array.from(citedNumbers(answer, contexts.length)).sort((a, b) => a - b);
  if (cited.length === 0 || isRefusal(answer)) return null;
  const timer = setTimeout(() => abort.abort(), QUOTE_TIMEOUT_MS);
  try {
    const quotes = await extractQuotes(question, answer, contexts, cited, abort.signal);
    return new Map(cited.map((n) => [n, matchQuotes(contexts[n - 1].content, quotes.get(n) ?? [])]));
  } catch (err) {
    if (err instanceof OpenAI.APIError && (err.status === 429 || err.status === 503)) {
      // Expected when both providers are busy: one line, no stack trace.
      console.warn(`Quote extraction skipped: provider returned ${err.status}.`);
    } else if (!abort.signal.aborted) console.error("DETAIL ERROR CHAT (quotes):", err);
    else console.warn(`Quote extraction skipped (timeout or client gone after ${QUOTE_TIMEOUT_MS} ms max).`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const CONDENSE_TIMEOUT_MS = 4000;

/**
 * The retrieval query for a follow-up: the condensed question, or, when the condenser fails, times out,
 * returns nothing or more than MAX_QUESTION_CHARS, the previous user question plus the new one.
 */
async function condensedQuery(question: string, history: ChatMessage[], clientSignal: AbortSignal): Promise<string> {
  const previousQuestion = history.findLast((m) => m.role === "user")?.content;
  const fallback = previousQuestion ? `${previousQuestion}\n${question}` : question;
  const abort = new AbortController();
  const onClientAbort = () => abort.abort();
  clientSignal.addEventListener("abort", onClientAbort);
  const timer = setTimeout(() => abort.abort(), CONDENSE_TIMEOUT_MS);
  let reason: string;
  try {
    const condensed = await condenseQuestion(question, history, abort.signal);
    if (condensed && condensed.length <= MAX_QUESTION_CHARS) {
      console.info(`Condensed retrieval query: ${JSON.stringify(condensed)}`);
      return condensed;
    }
    reason = condensed ? `output over ${MAX_QUESTION_CHARS} chars` : "empty output";
  } catch (err) {
    reason = abort.signal.aborted
      ? `timeout or client gone after ${CONDENSE_TIMEOUT_MS} ms max`
      : err instanceof OpenAI.APIError
        ? `provider returned ${err.status ?? "an error"}`
        : err instanceof Error
          ? err.message
          : "unknown error";
  } finally {
    clearTimeout(timer);
    clientSignal.removeEventListener("abort", onClientAbort);
  }
  console.warn(`Query condenser failed (${reason}); using previous + new question for retrieval.`);
  return fallback;
}

export async function POST(req: Request) {
  try {
    const started = Date.now();

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const question = getQuestion(body);
    if (!question) {
      return NextResponse.json({ error: "question is required" }, { status: 400 });
    }
    if (question.length > MAX_QUESTION_CHARS) {
      return NextResponse.json(
        { error: `${QUESTION_TOO_LONG_MESSAGE} The limit is ${MAX_QUESTION_CHARS} characters.` },
        { status: 400 }
      );
    }
    const history = sanitizeHistory((body as Record<string, unknown>).history);
    if (history === null) {
      return NextResponse.json({ error: "history must be an array of { role, content }" }, { status: 400 });
    }

    // A follow-up like "what about his education?" has too little to search on by itself, so it is
    // condensed into a standalone query. Retrieval only: the answer still gets the original question.
    const retrievalQuery = history.length > 0 ? await condensedQuery(question, history, req.signal) : question;
    const contexts: RetrievedChunk[] = await retrieve(retrievalQuery);

    // Start the answer before the 200 goes out: waiting for the first token means a Groq failure at
    // the start (429 rate limit, auth, outage) becomes a JSON error below. Thrown later, from inside
    // the stream, it could only abort the connection, which the browser reports as "Failed to fetch".
    // Skipped when the client already left during retrieval, so Groq is never called for nobody.
    const tokens = answerStream(question, contexts, history);
    const first = req.signal.aborted ? null : await tokens.next();
    // The answer as one stream again: the primed first token, then the rest. `finally` closes the
    // Groq stream even when the loop below stops before reaching `yield*`.
    async function* answer(): AsyncGenerator<string> {
      try {
        if (first && !first.done) {
          yield first.value;
          yield* tokens;
        }
      } finally {
        await tokens.return(undefined);
      }
    }

    const encoder = new TextEncoder();
    // Set by cancel() below when the client goes away (Stop button, closed tab, lost connection).
    let cancelled = false;
    const isAborted = () => cancelled || req.signal.aborted;
    // Stops the quote lookup when the client leaves (or after QUOTE_TIMEOUT_MS).
    const quoteAbort = new AbortController();
    req.signal.addEventListener("abort", () => quoteAbort.abort());

    const logQuery = async (answer: string) => {
      try {
        const { error } = await supabaseServer().from("queries").insert({
          question,
          answer,
          contexts: contexts.map((c) => ({ id: c.id, similarity: c.similarity })),
          latency_ms: Date.now() - started,
        });
        if (error) throw new Error(`Failed to log query: ${error.message}`);
      } catch (err) {
        console.error("DETAIL ERROR CHAT (query log):", err);
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        // enqueue() throws once the client has disconnected; treat that as an abort, not an error.
        const push = (text: string): boolean => {
          if (isAborted()) return false;
          try {
            controller.enqueue(encoder.encode(text));
            return true;
          } catch {
            cancelled = true;
            return false;
          }
        };

        // Only what actually reached the client is recorded.
        let fullAnswer = "";
        try {
          if (!isAborted()) {
            for await (const delta of answer()) {
              // Leaving the loop closes the Groq stream, so generation stops upstream too.
              if (!push(delta)) break;
              fullAnswer += delta;
            }
          }
        } catch (err) {
          // A real upstream failure mid-answer (Groq, network). The 200 response has already started,
          // so the outer catch cannot see it: log it here. The client keeps the partial answer.
          if (!isAborted()) {
            console.error("DETAIL ERROR CHAT (stream):", err);
            controller.error(err);
            return;
          }
        }

        if (isAborted()) {
          // If the client left before the loop ran, the primed Groq stream is still open: close it.
          await tokens.return(undefined);
          // Stopped by the user: still log the question and the partial answer for analytics.
          await logQuery(`[ABORTED] ${fullAnswer}`.trimEnd());
          return;
        }

        // Trailer: delimiter + the retrieved chunks, so the UI can render a Sources panel.
        // The quote lookup never fails the answer: on error or timeout the sources go out without marks.
        const [titles, marks] = await Promise.all([
          documentTitles(contexts),
          quoteMarks(question, fullAnswer, contexts, quoteAbort),
        ]);
        const sources: Source[] = contexts.map(({ id, content, similarity, document_id }, i) => ({
          id,
          content,
          similarity,
          title: document_id ? titles.get(document_id) : undefined,
          marks: marks?.get(i + 1),
        }));
        push(SOURCES_DELIMITER + JSON.stringify(sources));

        await logQuery(fullAnswer);
        try {
          controller.close();
        } catch {
          // Client disconnected right at the end: nothing left to close.
        }
      },
      cancel() {
        cancelled = true;
        quoteAbort.abort();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  } catch (error) {
    console.error("DETAIL ERROR CHAT:", error);
    // Short messages instead of the providers' raw text (Groq's includes the organization id).
    // Reaching here with a capacity error means Groq and the Gemini fallback both failed.
    if (isCapacityError(error)) {
      return NextResponse.json({ error: CAPACITY_MESSAGE }, { status: 429 });
    }
    if (error instanceof OpenAI.APIError) {
      return NextResponse.json(
        { error: "The AI provider returned an error. Please try again in a moment." },
        { status: 502 }
      );
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
