import { NextResponse } from "next/server";
import OpenAI from "openai";
import { retrieve } from "@/lib/retriever";
import { generateQuizQuestion } from "@/lib/llm";
import {
  MAX_PREVIOUS_CHARS,
  MAX_TOPIC_CHARS,
  QUIZ_COUNTS,
  QUIZ_TYPES,
  isEssay,
  isQuizCount,
  isQuizType,
  type ChoiceQuestion,
  type QuizErrorResponse,
  type QuizQuestion,
  type QuizQuestionResponse,
} from "@/lib/quiz";

export const runtime = "nodejs";
export const maxDuration = 60;

// Longer quizzes need more material to stay distinct, but every chunk is resent with every question.
const chunksFor = (total: number) => (total <= 3 ? 5 : total <= 5 ? 6 : 8);

// Models tend to put the correct answer first; shuffle so it is not always option A.
function shuffleOptions(q: ChoiceQuestion): ChoiceQuestion {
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

// MCQ options are shuffled; true/false keeps its fixed True-then-False order.
const finalize = (q: QuizQuestion, type: string): QuizQuestion =>
  type === "mcq" && !isEssay(q) ? shuffleOptions(q) : q;

const badRequest = (error: string) => NextResponse.json<QuizErrorResponse>({ error }, { status: 400 });

export async function POST(req: Request) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return badRequest("Invalid JSON body");
    }
    if (typeof body !== "object" || body === null) return badRequest("Invalid JSON body");
    const { topic: rawTopic, type, questionIndex, totalQuestions, previousQuestions = [] } = body as Record<
      string,
      unknown
    >;

    const topic = typeof rawTopic === "string" ? rawTopic.trim() : "";
    if (!topic) return badRequest("topic is required");
    if (topic.length > MAX_TOPIC_CHARS) return badRequest(`topic must be at most ${MAX_TOPIC_CHARS} characters`);
    if (!isQuizType(type)) return badRequest(`type must be one of ${QUIZ_TYPES.join(", ")}`);
    if (!isQuizCount(totalQuestions)) return badRequest(`totalQuestions must be one of ${QUIZ_COUNTS.join(", ")}`);
    if (typeof questionIndex !== "number" || !Number.isInteger(questionIndex) || questionIndex < 0 || questionIndex >= totalQuestions) {
      return badRequest(`questionIndex must be an integer from 0 to ${totalQuestions - 1}`);
    }
    if (
      !Array.isArray(previousQuestions) ||
      previousQuestions.length > totalQuestions ||
      previousQuestions.some((q) => typeof q !== "string")
    ) {
      return badRequest("previousQuestions must be an array of question texts");
    }
    const previous = (previousQuestions as string[]).map((q) => q.trim().slice(0, MAX_PREVIOUS_CHARS)).filter(Boolean);

    const contexts = await retrieve(topic, chunksFor(totalQuestions));

    // Similarity >= 0.3 is loose: an unrelated topic can still pull chunks, and the model then reports it.
    const noMaterial = NextResponse.json<QuizErrorResponse>(
      {
        error: "No documents match this topic. Ingest some material first, or try a different topic.",
        code: "no_material",
      },
      { status: 422 }
    );
    // Same rule as chat: no grounding, no LLM call.
    if (contexts.length === 0) return noMaterial;

    const result = await generateQuizQuestion(topic, contexts, type, {
      index: questionIndex,
      total: totalQuestions,
      previous,
    });
    if (result.status === "empty") {
      if (previous.length === 0) return noMaterial;
      return NextResponse.json<QuizErrorResponse>(
        { error: "The matching documents have no material left for another distinct question.", code: "exhausted" },
        { status: 422 }
      );
    }
    if (result.status === "invalid") {
      console.error("DETAIL ERROR QUIZ: model returned an invalid question for topic:", topic);
      return NextResponse.json<QuizErrorResponse>(
        { error: "The AI returned a question in an invalid format. Please try again." },
        { status: 502 }
      );
    }

    return NextResponse.json<QuizQuestionResponse>({ questionIndex, question: finalize(result.question, type) });
  } catch (error) {
    console.error("DETAIL ERROR QUIZ:", error);
    // Say so instead of leaking Groq's raw message (it includes the organization id).
    if (error instanceof OpenAI.APIError && error.status === 429) {
      return NextResponse.json<QuizErrorResponse>(
        { error: "The AI is rate-limited right now. Wait a few seconds and try again." },
        { status: 429 }
      );
    }
    return NextResponse.json<QuizErrorResponse>(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
