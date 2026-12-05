import { NextResponse } from "next/server";
import { chunkText } from "@/lib/chunker";
import { embed } from "@/lib/embedder";
import { supabaseServer } from "@/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 60;

interface IngestBody {
  title: string;
  text: string;
}

function isIngestBody(value: unknown): value is IngestBody {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.title === "string" && typeof v.text === "string";
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Unknown error";
}

export async function POST(req: Request) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    if (!isIngestBody(body) || !body.title.trim() || !body.text.trim()) {
      return NextResponse.json({ error: "title and text are required" }, { status: 400 });
    }

    const title = body.title.trim();
    const chunks = chunkText(body.text);

    const { data: doc, error: docError } = await supabaseServer()
      .from("documents")
      .insert({ title, source_type: "text" })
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

    return NextResponse.json({ document_id: documentId, chunks: chunks.length });
  } catch (error) {
    console.error("DETAIL ERROR INGEST:", error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
