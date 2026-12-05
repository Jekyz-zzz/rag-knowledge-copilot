import { NextResponse } from "next/server";
import dataset from "@/scripts/eval-dataset.json";
import { retrieve } from "@/lib/retriever";
import { answerStream, CHAT_MODEL, formatContexts, getGroq } from "@/lib/llm";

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
  const res = await getGroq().chat.completions.create({
    model: CHAT_MODEL,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: JUDGE_PROMPT },
      {
        role: "user",
        content: `QUESTION:\n${question}\n\nCONTEXTS:\n${formatContexts(contexts) || "(none)"}\n\nANSWER:\n${answer}`,
      },
    ],
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(res.choices[0]?.message?.content ?? "{}");
  } catch {
    parsed = {};
  }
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
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
