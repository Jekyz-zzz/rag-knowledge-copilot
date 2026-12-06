import { NextResponse } from "next/server";
import OpenAI from "openai";
import { gradeEssay, isCapacityError } from "@/lib/llm";
import { CAPACITY_MESSAGE } from "@/lib/errors";
import {
  MAX_ESSAY_ANSWER_CHARS,
  MAX_GRADE_REFERENCE_CHARS,
  type GradeResponse,
  type QuizErrorResponse,
} from "@/lib/quiz";

export const runtime = "nodejs";
export const maxDuration = 60;

const badRequest = (error: string) => NextResponse.json<QuizErrorResponse>({ error }, { status: 400 });

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** POST { question, userAnswer, idealAnswer, keyPoints? } → { score: 0-100, feedback }. */
export async function POST(req: Request) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return badRequest("Invalid JSON body");
    }
    if (typeof body !== "object" || body === null) return badRequest("Invalid JSON body");
    const raw = body as Record<string, unknown>;
    const question = text(raw.question);
    const userAnswer = text(raw.userAnswer);
    const idealAnswer = text(raw.idealAnswer);
    const keyPoints = text(raw.keyPoints);

    if (!question || !idealAnswer) return badRequest("question and idealAnswer are required");
    if (!userAnswer) return badRequest("Write your answer before submitting it.");
    if (userAnswer.length > MAX_ESSAY_ANSWER_CHARS) {
      return badRequest(`Your answer can be at most ${MAX_ESSAY_ANSWER_CHARS} characters.`);
    }
    if ([question, idealAnswer, keyPoints].some((t) => t.length > MAX_GRADE_REFERENCE_CHARS)) {
      return badRequest(`question, idealAnswer and keyPoints must be at most ${MAX_GRADE_REFERENCE_CHARS} characters`);
    }

    const grade = await gradeEssay({ question, userAnswer, idealAnswer, keyPoints: keyPoints || undefined });
    if (!grade) {
      console.error("DETAIL ERROR QUIZ GRADE: grader returned no valid score");
      return NextResponse.json<QuizErrorResponse>(
        { error: "Your answer could not be graded. Please try again." },
        { status: 502 }
      );
    }
    return NextResponse.json<GradeResponse>(grade);
  } catch (error) {
    console.error("DETAIL ERROR QUIZ GRADE:", error);
    // Same mapping as the quiz route; the provider's raw text never reaches the client.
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
