import { NextResponse } from "next/server";
import { chunkText } from "@/lib/chunker";
import { embed } from "@/lib/embedder";
import { supabaseServer } from "@/lib/supabase";
import {
  BLOCKED_MESSAGE,
  extractPdfText,
  extractUrlText,
  extractUrlViaJina,
  IngestError,
  looksBlocked,
  MAX_PDF_BYTES,
  MAX_TEXT_CHARS,
  MIN_TEXT_CHARS,
  type UrlExtraction,
} from "@/lib/extract";

export const runtime = "nodejs";
export const maxDuration = 60;

type SourceType = "text" | "pdf" | "url";

interface Source {
  title: string;
  text: string;
  sourceType: SourceType;
  /** For URLs: which extractor produced the text. */
  extractedWith?: "cheerio" | "jina";
}

/*
 * POST /api/ingest accepts two request shapes:
 *   application/json     { type: "text" | "url", title: string, content: string }
 *                        (content is the text itself, or the URL to scrape; title is optional for URLs)
 *   multipart/form-data  file: <PDF>, title?: string  (defaults to the file name)
 * Every source ends in the same pipeline: chunk → embed → insert.
 */
export async function POST(req: Request) {
  try {
    const contentType = req.headers.get("content-type") ?? "";
    const source = contentType.includes("multipart/form-data") ? await fromFormData(req) : await fromJson(req);

    if (!source.text) {
      throw new IngestError(
        422,
        source.sourceType === "pdf"
          ? "No text could be extracted from this PDF. It may be a scanned image without a text layer."
          : "No readable text was found at that URL."
      );
    }
    if (source.text.length > MAX_TEXT_CHARS) {
      throw new IngestError(
        413,
        `The extracted text is ${source.text.length.toLocaleString("en-US")} characters; the limit is ${MAX_TEXT_CHARS.toLocaleString("en-US")}. Split it into smaller documents.`
      );
    }
    if (source.text.trim().length < MIN_TEXT_CHARS) {
      throw new IngestError(
        400,
        source.sourceType === "text"
          ? `The content is too short. Enter at least ${MIN_TEXT_CHARS} characters.`
          : "Extracted content is too short or empty."
      );
    }
    await assertNewTitle(source.title);

    // ── Unchanged pipeline: chunk → embed → insert ──
    const chunks = chunkText(source.text);

    const { data: doc, error: docError } = await supabaseServer()
      .from("documents")
      .insert({ title: source.title, source_type: source.sourceType })
      .select("id")
      .single();
    if (docError || !doc) {
      throw new Error(`Failed to insert document: ${docError?.message ?? "no row returned"}`);
    }
    const documentId = String(doc.id);

    try {
      const embeddings = await Promise.all(chunks.map((c) => embed(c.content)));
      const rows = chunks.map((c, i) => ({
        document_id: documentId,
        content: c.content,
        chunk_index: c.index,
        embedding: embeddings[i],
      }));
      const { error: chunkError } = await supabaseServer().from("chunks").insert(rows);
      if (chunkError) throw new Error(`Failed to insert chunks: ${chunkError.message}`);
    } catch (err) {
      // Roll back the document so a failed ingest leaves no orphan row, then let the outer catch log it.
      await supabaseServer().from("documents").delete().eq("id", documentId);
      throw err;
    }

    return NextResponse.json({
      document_id: documentId,
      chunks: chunks.length,
      title: source.title,
      source_type: source.sourceType,
      ...(source.extractedWith && { extracted_with: source.extractedWith }),
      chars: source.text.length,
    });
  } catch (error) {
    console.error("DETAIL ERROR INGEST:", error);
    const status = error instanceof IngestError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status }
    );
  }
}

/* ── Duplicate check ───────────────────────────────────────────────── */

// "%" and "_" are wildcards in ILIKE; escape them (and the escape character) so the title matches literally.
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Rejects a title that is already in the knowledge base (case-insensitive), before any embedding call.
 * Re-ingesting the same page or file would duplicate every chunk, and retrieval would then return the
 * same passage twice. The check is best effort: two simultaneous ingests can still both pass it.
 */
async function assertNewTitle(title: string): Promise<void> {
  const { data, error } = await supabaseServer()
    .from("documents")
    .select("id")
    .ilike("title", escapeLike(title))
    .limit(1);
  if (error) throw new Error(`Failed to check for duplicate documents: ${error.message}`);
  if (data && data.length > 0) {
    throw new IngestError(
      409,
      `A document titled "${title}" already exists. Delete it first, or ingest this one under a different title.`
    );
  }
}

/* ── Request parsing ───────────────────────────────────────────────── */

async function fromJson(req: Request): Promise<Source> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new IngestError(400, "Invalid JSON body.");
  }
  if (typeof body !== "object" || body === null) throw new IngestError(400, "Invalid JSON body.");
  const b = body as Record<string, unknown>;

  const type = b.type ?? "text";
  const title = typeof b.title === "string" ? b.title.trim() : "";
  const content = typeof b.content === "string" ? b.content.trim() : "";

  if (type === "text") {
    if (!title || !content) throw new IngestError(400, "title and content are required.");
    return { title, text: content, sourceType: "text" };
  }
  if (type === "url") {
    if (!content) throw new IngestError(400, "A URL is required.");
    const page = await scrapeUrl(content);
    return {
      title: title || page.pageTitle || new URL(page.finalUrl).hostname,
      text: page.text,
      sourceType: "url",
      extractedWith: page.via,
    };
  }
  throw new IngestError(400, `Unknown type "${String(type)}". Use "text" or "url", or send a PDF as multipart/form-data.`);
}

/* ── URL scraping: direct fetch + cheerio, Jina Reader as fallback ─── */

// Below this, a direct fetch probably hit a JS-only page or a stub, so Jina (which renders) is tried.
const MIN_SCRAPED_CHARS = 100;
// Direct-fetch failures worth retrying through Jina: HTTP errors (403/503 from bot protection),
// unreachable or timed-out hosts. Validation errors (bad URL, private network, 400) are never
// retried, so internal URLs are not handed to a third-party service.
const FALLBACK_STATUSES = new Set([422, 502, 504]);

async function scrapeUrl(url: string): Promise<UrlExtraction> {
  let direct: UrlExtraction | null = null;
  let directError: IngestError | null = null;
  try {
    direct = await extractUrlText(url);
    if (direct.text.length >= MIN_SCRAPED_CHARS && !looksBlocked(direct.text, direct.pageTitle)) return direct;
  } catch (err) {
    if (!(err instanceof IngestError) || !FALLBACK_STATUSES.has(err.status)) throw err;
    directError = err;
  }

  try {
    return await extractUrlViaJina(direct?.finalUrl ?? new URL(url.trim()).href);
  } catch (err) {
    // Jina also saw a block/CAPTCHA page: that is the most useful message for the user.
    if (err instanceof IngestError && err.message === BLOCKED_MESSAGE) throw err;
    if (direct) {
      if (looksBlocked(direct.text, direct.pageTitle)) throw new IngestError(400, BLOCKED_MESSAGE);
      // Short-but-real text (e.g. a one-paragraph page) beats nothing; empty text is reported by the caller.
      return direct;
    }
    // Otherwise report the original failure (e.g. "HTTP 404"), which is clearer than Jina's.
    throw directError ?? err;
  }
}

async function fromFormData(req: Request): Promise<Source> {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new IngestError(400, "Invalid multipart form data.");
  }

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new IngestError(400, "Attach a PDF file in the \"file\" field.");
  if (file.size > MAX_PDF_BYTES) {
    throw new IngestError(413, `PDF is too large (${(file.size / 1048576).toFixed(1)} MB). The limit is ${MAX_PDF_BYTES / 1048576} MB.`);
  }
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  if (!isPdf) throw new IngestError(415, "Only PDF files are supported.");

  const text = await extractPdfText(new Uint8Array(await file.arrayBuffer()));
  const formTitle = form.get("title");
  const title = (typeof formTitle === "string" && formTitle.trim()) || file.name.replace(/\.pdf$/i, "") || "Untitled PDF";
  return { title, text, sourceType: "pdf" };
}
