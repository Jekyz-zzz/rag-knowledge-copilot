// Shared by the quiz route and components/Quiz.tsx: keep this file free of server-only imports.

export const QUIZ_SIZE = 3;
export const OPTION_COUNT = 4;
export const MAX_TOPIC_CHARS = 300;

export interface QuizQuestion {
  question: string;
  options: string[];
  correct_answer_index: number;
  explanation: string;
}

export interface QuizResponse {
  topic: string;
  questions: QuizQuestion[];
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

// The prompt's schema example uses "A".."D" as placeholders, so models sometimes prefix options with "A. " or "(B)".
const LETTER_PREFIX = /^\(?[A-D][.):]\s+/i;

function toQuestion(raw: unknown): QuizQuestion | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;

  const question = str(r.question);
  const explanation = str(r.explanation);
  if (!question || !explanation || !Array.isArray(r.options) || r.options.length !== OPTION_COUNT) return null;

  const options = r.options.map((o) => str(o)?.replace(LETTER_PREFIX, "") ?? null);
  if (options.some((o) => !o)) return null;
  if (new Set(options.map((o) => o?.toLowerCase())).size !== OPTION_COUNT) return null;

  const index = typeof r.correct_answer_index === "number" ? r.correct_answer_index : Number(r.correct_answer_index);
  if (!Number.isInteger(index) || index < 0 || index >= OPTION_COUNT) return null;

  return { question, options: options as string[], correct_answer_index: index, explanation };
}

/** The model's signal that the context does not cover the topic: {"questions": []}. */
export function isEmptyQuiz(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) return false;
  const list = (raw as Record<string, unknown>).questions;
  return Array.isArray(list) && list.length === 0;
}

/** Validates the model's parsed JSON. Returns null unless it holds at least QUIZ_SIZE well-formed questions. */
export function parseQuiz(raw: unknown): QuizQuestion[] | null {
  if (typeof raw !== "object" || raw === null) return null;
  const list = (raw as Record<string, unknown>).questions;
  if (!Array.isArray(list)) return null;

  const questions = list.map(toQuestion).filter((q): q is QuizQuestion => q !== null);
  return questions.length >= QUIZ_SIZE ? questions.slice(0, QUIZ_SIZE) : null;
}
