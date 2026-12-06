import { NextResponse } from "next/server";
import OpenAI from "openai";
import { retrieve } from "@/lib/retriever";
import { generateQuiz } from "@/lib/llm";
import { MAX_TOPIC_CHARS, type QuizQuestion, type QuizResponse } from "@/lib/quiz";

export const runtime = "nodejs";
export const maxDuration = 60;

function getTopic(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const t = (value as Record<string, unknown>).topic;
  return typeof t === "string" && t.trim() ? t.trim() : null;
}

// Models tend to put the correct answer first; shuffle so it is not always option A.
function shuffleOptions(q: QuizQuestion): QuizQuestion {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return {
    ...q,
    options: order.map((i) => q.options[i]),
    correct_answer_index: order.indexOf(q.correct_answer_index),
  };
}

export async function POST(req: Request) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const topic = getTopic(body);
    if (!topic) {
      return NextResponse.json({ error: "topic is required" }, { status: 400 });
    }
    if (topic.length > MAX_TOPIC_CHARS) {
      return NextResponse.json({ error: `topic must be at most ${MAX_TOPIC_CHARS} characters` }, { status: 400 });
    }

    const contexts = await retrieve(topic);

    // Similarity >= 0.3 is loose: an unrelated topic can still pull chunks, and the model then reports it.
    const noMaterial = NextResponse.json(
      { error: "No documents match this topic. Ingest some material first, or try a different topic." },
      { status: 422 }
    );
    // Same rule as chat: no grounding, no LLM call.
    if (contexts.length === 0) return noMaterial;

    const result = await generateQuiz(topic, contexts);
    if (result.status === "off_topic") return noMaterial;
    if (result.status === "invalid") {
      console.error("DETAIL ERROR QUIZ: model returned invalid quiz JSON for topic:", topic);
      return NextResponse.json(
        { error: "The AI returned a quiz in an invalid format. Please try again." },
        { status: 502 }
      );
    }

    const response: QuizResponse = { topic, questions: result.questions.map(shuffleOptions) };
    return NextResponse.json(response);
  } catch (error) {
    console.error("DETAIL ERROR QUIZ:", error);
    // A quiz costs ~3k tokens and Groq's free tier allows 8k per minute: say so instead of leaking Groq's raw message.
    if (error instanceof OpenAI.APIError && error.status === 429) {
      return NextResponse.json(
        { error: "The AI is rate-limited right now. Wait a few seconds and try again." },
        { status: 429 }
      );
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
