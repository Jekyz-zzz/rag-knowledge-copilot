import OpenAI from "openai";
import type { RetrievedChunk } from "./retriever";

export const REFUSAL = "I don't have enough information in the provided documents.";

const SYSTEM_PROMPT = `You are a retrieval-grounded assistant.
Answer ONLY using the provided CONTEXT.
Cite sources inline using [1], [2], etc.
If the answer is not in the context, reply exactly:
"${REFUSAL}"`;

export const CHAT_MODEL = "openai/gpt-oss-120b";
let client: OpenAI | null = null;

// Groq via its OpenAI-compatible endpoint.
export function getGroq(): OpenAI {
  if (!client) {
    client = new OpenAI({
      apiKey: process.env.GROQ_API_KEY,
      baseURL: "https://api.groq.com/openai/v1",
    });
  }
  return client;
}

export function formatContexts(contexts: Pick<RetrievedChunk, "content">[]): string {
  return contexts.map((c, i) => `[${i + 1}] ${c.content}`).join("\n\n");
}

export async function* answerStream(
  question: string,
  contexts: Pick<RetrievedChunk, "content">[]
): AsyncGenerator<string> {
  // Nothing retrieved above the similarity threshold: refuse without calling the model.
  if (contexts.length === 0) {
    yield REFUSAL;
    return;
  }

  const stream = await getGroq().chat.completions.create({
    model: CHAT_MODEL,
    temperature: 0.2,
    stream: true,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `CONTEXT:\n${formatContexts(contexts)}\n\nQUESTION: ${question}` },
    ],
  });

  for await (const part of stream) {
    const delta = part.choices[0]?.delta?.content;
    if (delta) yield delta;
  }
}
