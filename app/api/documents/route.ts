import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase";

export const runtime = "nodejs";
// A GET handler that doesn't read the request is cached at build time by default in Next 14;
// the document list must always be live.
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DocumentSummary {
  id: string;
  title: string;
  source_type: string;
  created_at: string;
  chunk_count: number;
}

function toSummary(row: unknown): DocumentSummary | null {
  if (typeof row !== "object" || row === null) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.title !== "string" || typeof r.created_at !== "string") return null;
  // PostgREST embeds the aggregate as chunks: [{ count: n }]
  const agg = Array.isArray(r.chunks) ? (r.chunks[0] as Record<string, unknown> | undefined) : undefined;
  const count = typeof agg?.count === "number" ? agg.count : 0;
  const sourceType = typeof r.source_type === "string" ? r.source_type : "text";
  return { id: r.id, title: r.title, source_type: sourceType, created_at: r.created_at, chunk_count: count };
}

function errorResponse(label: string, error: unknown) {
  console.error(`DETAIL ERROR DOCUMENTS (${label}):`, error);
  return NextResponse.json(
    { error: error instanceof Error ? error.message : "Unknown error" },
    { status: 500 }
  );
}

// GET /api/documents → { documents: DocumentSummary[] }, newest first
export async function GET() {
  try {
    const { data, error } = await supabaseServer()
      .from("documents")
      .select("id, title, source_type, created_at, chunks(count)")
      .order("created_at", { ascending: false });
    if (error) throw new Error(`Failed to list documents: ${error.message}`);

    const rows: unknown = data;
    const documents = Array.isArray(rows)
      ? rows.map(toSummary).filter((d): d is DocumentSummary => d !== null)
      : [];
    return NextResponse.json({ documents });
  } catch (error) {
    return errorResponse("GET", error);
  }
}

const sha256 = (s: string) => createHash("sha256").update(s).digest();

// Compares the Authorization header ("<secret>" or "Bearer <secret>") with ADMIN_SECRET.
// Fails closed when ADMIN_SECRET is unset, and compares fixed-length hashes in constant time.
function isAuthorized(req: Request): boolean {
  const secret = process.env.ADMIN_SECRET;
  const header = req.headers.get("authorization");
  if (!secret || !header) return false;
  const provided = header.replace(/^Bearer\s+/i, "");
  return timingSafeEqual(sha256(provided), sha256(secret));
}

// DELETE /api/documents?id=<uuid> with header Authorization: <ADMIN_SECRET>
// → { deleted: id }. Chunks go with it via ON DELETE CASCADE.
export async function DELETE(req: Request) {
  try {
    if (!isAuthorized(req)) {
      return NextResponse.json({ error: "Unauthorized: wrong or missing admin password" }, { status: 401 });
    }

    const id = new URL(req.url).searchParams.get("id");
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: "A valid document id is required" }, { status: 400 });
    }

    const { data, error } = await supabaseServer().from("documents").delete().eq("id", id).select("id");
    if (error) throw new Error(`Failed to delete document: ${error.message}`);
    if (!data || data.length === 0) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }
    return NextResponse.json({ deleted: id });
  } catch (error) {
    return errorResponse("DELETE", error);
  }
}
