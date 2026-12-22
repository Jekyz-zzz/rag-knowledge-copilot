import { embed } from "./embedder";
import { supabaseServer } from "./supabase";

export interface RetrievedChunk {
  id: string;
  content: string;
  similarity: number;
  document_id?: string;
}

const MATCH_THRESHOLD = 0.3;

function isMatch(row: unknown): row is RetrievedChunk {
  if (typeof row !== "object" || row === null) return false;
  const r = row as Record<string, unknown>;
  return typeof r.id === "string" && typeof r.content === "string" && typeof r.similarity === "number";
}

export async function retrieve(question: string, k = 5): Promise<RetrievedChunk[]> {
  const queryEmbedding = await embed(question);
  const { data, error } = await supabaseServer().rpc("match_chunks", {
    query_embedding: queryEmbedding,
    match_threshold: MATCH_THRESHOLD,
    match_count: k,
  });
  if (error) throw new Error(`match_chunks failed: ${error.message}`);

  const rows: unknown = data;
  if (!Array.isArray(rows)) return [];
  return rows.filter(isMatch).map(({ id, content, similarity, document_id }) => ({
    id,
    content,
    similarity,
    document_id: typeof document_id === "string" ? document_id : undefined,
  }));
}
