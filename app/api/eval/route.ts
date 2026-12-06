import { NextResponse } from "next/server";
import dataset from "@/scripts/eval-dataset.json";
import { retrieve } from "@/lib/retriever";
import OpenAI from "openai";
import { answerStream, formatContexts, isCapacityError, withFallback } from "@/lib/llm";
import { CAPACITY_MESSAGE } from "@/lib/errors";
import { parseModelJson } from "@/lib/quiz";

export const runtime = "nodejs";
export const maxDuration = 60;

const JUDGE_PROMPT = `Rate the answer given question + contexts.
Return JSON: {"faithfulness": 0-1, "relevance": 0-1, "reason": string}`;

interface EvalResult {
  question: string;
  answer: string;
  faithfulness: number;
  relevance: number;
  retrieval_count: number;
}

function toScore(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function isQuestionItem(item: unknown): item is { question: string } {
  return (
    typeof item === "object" &&
    item !== null &&
    typeof (item as Record<string, unknown>).question === "string"
  );
}

async function judge(question: string, contexts: { content: string }[], answer: string) {
  // Same fallback as chat: with Groq rate-limited, Gemini judges (scores can differ between judges).
  const res = await withFallback("eval judge", ({ client, model }) =>
    client.chat.completions.create({
      model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: JUDGE_PROMPT },
        {
          role: "user",
          content: `QUESTION:\n${question}\n\nCONTEXTS:\n${formatContexts(contexts) || "(none)"}\n\nANSWER:\n${answer}`,
        },
      ],
    })
  );

  // Same tolerant parse as the quiz: a ```json fence or text around the object does not zero the scores.
  // Unparseable output still scores 0 instead of failing the whole run; it is logged so it shows up.
  const content = res.choices[0]?.message?.content ?? "";
  const parsed = parseModelJson(content);
  if (parsed === undefined) console.error("DETAIL ERROR EVAL: judge returned unparseable JSON:", content.slice(0, 200));
  const obj = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  return { faithfulness: toScore(obj.faithfulness), relevance: toScore(obj.relevance) };
}

async function evaluate(question: string): Promise<EvalResult> {
  const contexts = await retrieve(question);
  let answer = "";
  for await (const delta of answerStream(question, contexts)) answer += delta;
  const scores = await judge(question, contexts, answer);
  return { question, answer, ...scores, retrieval_count: contexts.length };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export async function POST() {
  try {
    const items: unknown = dataset;
    if (!Array.isArray(items)) throw new Error("eval-dataset.json must be an array");
    const questions = items.filter(isQuestionItem).map((i) => i.question);

    const results = await Promise.all(questions.map(evaluate));
    return NextResponse.json({
      summary: {
        faithfulness: mean(results.map((r) => r.faithfulness)),
        relevance: mean(results.map((r) => r.relevance)),
        n: results.length,
      },
      results,
    });
  } catch (error) {
    console.error("DETAIL ERROR EVAL:", error);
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
