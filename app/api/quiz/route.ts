import { NextResponse } from "next/server";
import OpenAI from "openai";
import { retrieve } from "@/lib/retriever";
import { generateQuizBatch, isCapacityError } from "@/lib/llm";
import { CAPACITY_MESSAGE } from "@/lib/errors";
import {
  MAX_BATCH_SIZE,
  MAX_PREVIOUS_CHARS,
  MAX_QUIZ_QUESTIONS,
  MAX_TOPIC_CHARS,
  QUIZ_LANGUAGES,
  QUIZ_TYPES,
  TOPIC_TOO_SHORT_MESSAGE,
  VAGUE_TOPIC_MESSAGE,
  isEssay,
  isTopicTooShort,
  isQuizLanguage,
  isQuizType,
  type ChoiceQuestion,
  type QuizBatchResponse,
  type QuizErrorResponse,
  type QuizQuestion,
} from "@/lib/quiz";

export const runtime = "nodejs";
export const maxDuration = 60;

// The first three questions need little material; later batches need more to stay distinct.
// Every chunk is resent with every batch, so this is a token trade-off.
const chunksFor = (startIndex: number, count: number) => (startIndex + count <= 3 ? 5 : 8);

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

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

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
    const {
      topic: rawTopic,
      type,
      count,
      startIndex,
      previousQuestions = [],
      language = "auto",
    } = body as Record<string, unknown>;

    const topic = typeof rawTopic === "string" ? rawTopic.trim() : "";
    if (!topic) return badRequest("topic is required");
    if (isTopicTooShort(topic)) return badRequest(TOPIC_TOO_SHORT_MESSAGE);
    if (topic.length > MAX_TOPIC_CHARS) return badRequest(`topic must be at most ${MAX_TOPIC_CHARS} characters`);
    if (!isQuizType(type)) return badRequest(`type must be one of ${QUIZ_TYPES.join(", ")}`);
    if (!isQuizLanguage(language)) return badRequest(`language must be one of ${QUIZ_LANGUAGES.join(", ")}`);
    if (!isInt(count, 1, MAX_BATCH_SIZE)) return badRequest(`count must be an integer from 1 to ${MAX_BATCH_SIZE}`);
    if (!isInt(startIndex, 0, MAX_QUIZ_QUESTIONS - 1)) {
      return badRequest(`startIndex must be an integer from 0 to ${MAX_QUIZ_QUESTIONS - 1}`);
    }
    if (
      !Array.isArray(previousQuestions) ||
      previousQuestions.length > MAX_QUIZ_QUESTIONS ||
      previousQuestions.some((q) => typeof q !== "string")
    ) {
      return badRequest("previousQuestions must be an array of question texts");
    }
    const previous = (previousQuestions as string[]).map((q) => q.trim().slice(0, MAX_PREVIOUS_CHARS)).filter(Boolean);

    const contexts = await retrieve(topic, chunksFor(startIndex, count));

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

    const result = await generateQuizBatch(topic, contexts, type, { startIndex, count, previous, language });
    if (result.status === "empty") {
      // Nothing at all on the first batch is a bad topic; later, it means the material ran out.
      if (previous.length === 0) return noMaterial;
      return NextResponse.json<QuizBatchResponse>({ startIndex, questions: [], exhausted: true });
    }
    if (result.status === "vague") {
      // Mid-quiz the topic has already produced questions: treat a late refusal as running out.
      if (previous.length > 0) return NextResponse.json<QuizBatchResponse>({ startIndex, questions: [], exhausted: true });
      return NextResponse.json<QuizErrorResponse>({ error: VAGUE_TOPIC_MESSAGE, code: "vague_topic" }, { status: 422 });
    }
    if (result.status === "invalid") {
      console.error("DETAIL ERROR QUIZ: model returned invalid questions for topic:", topic);
      return NextResponse.json<QuizErrorResponse>(
        { error: "The AI returned questions in an invalid format. Please try again." },
        { status: 502 }
      );
    }

    return NextResponse.json<QuizBatchResponse>({
      startIndex,
      questions: result.questions.map((q) => finalize(q, type)),
      exhausted: false,
    });
  } catch (error) {
    console.error("DETAIL ERROR QUIZ:", error);
    // Say so instead of leaking the provider's raw message (Groq's includes the organization id).
    // A capacity error here means Groq and the Gemini fallback both failed.
    if (isCapacityError(error)) {
      return NextResponse.json<QuizErrorResponse>({ error: CAPACITY_MESSAGE }, { status: 429 });
    }
    if (error instanceof OpenAI.APIError) {
      return NextResponse.json<QuizErrorResponse>(
        { error: "The AI provider returned an error. Please try again in a moment." },
        { status: 502 }
      );
    }
    return NextResponse.json<QuizErrorResponse>(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
