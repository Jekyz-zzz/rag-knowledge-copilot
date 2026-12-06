import OpenAI from "openai";

// Gemini via its OpenAI-compatible endpoint.
const EMBEDDING_MODEL = "gemini-embedding-001";
export const EMBEDDING_DIM = 768;

let client: OpenAI | null = null;
// Also used by lib/llm.ts for the chat/quiz fallback model.
export function getGemini(): OpenAI {
  if (!client) {
    client = new OpenAI({
      apiKey: process.env.GEMINI_API_KEY,
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    });
  }
  return client;
}

export async function embed(text: string): Promise<number[]> {
  const res = await getGemini().embeddings.create({
    model: EMBEDDING_MODEL,
    input: text,
    dimensions: EMBEDDING_DIM,
  });
  const vector = res.data[0].embedding;
  if (vector.length < EMBEDDING_DIM) {
    throw new Error(`Expected ${EMBEDDING_DIM}-dim embedding, got ${vector.length}`);
  }
  // gemini-embedding-001 is Matryoshka-trained: if `dimensions` is ignored and the full
  // 3072-dim vector comes back, its leading 768 dims are a valid embedding. Cosine
  // similarity is scale-invariant, so no re-normalization is needed for pgvector `<=>`.
  return vector.slice(0, EMBEDDING_DIM);
}
