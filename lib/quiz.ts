// Shared by the quiz route and components/Quiz.tsx: keep this file free of server-only imports.

export const QUIZ_TYPES = ["mcq", "tf", "essay"] as const;
export type QuizType = (typeof QUIZ_TYPES)[number];

export const QUIZ_COUNTS = [3, 5, 10] as const;
export type QuizCount = (typeof QUIZ_COUNTS)[number];

/** Language of the questions: "auto" follows the source documents, "en"/"id" force English/Indonesian. */
export const QUIZ_LANGUAGES = ["auto", "en", "id"] as const;
export type QuizLanguage = (typeof QUIZ_LANGUAGES)[number];

export const MAX_TOPIC_CHARS = 300;

// A one-letter topic ("a") still pulls chunks past the similarity threshold, and the model then quizzes
// on whatever came back. Both the form and the route reject topics this short before any API call.
export const MIN_TOPIC_CHARS = 3;
export const TOPIC_TOO_SHORT_MESSAGE = `Please enter a more specific topic (min. ${MIN_TOPIC_CHARS} characters).`;
/** The model's verdict on a topic too vague to quiz on (see the quiz prompt); 422 `vague_topic`. */
export const VAGUE_TOPIC_MESSAGE = "This topic is too vague to quiz on. Please enter a more specific topic.";

/** Counts letters and digits only, so "a  " or "..." does not pass as a three-character topic. */
export const isTopicTooShort = (topic: string): boolean =>
  (topic.match(/[\p{L}\p{N}]/gu) ?? []).length < MIN_TOPIC_CHARS;

/** Multiple choice (4 options) and true/false (2 options) share one shape. */
export interface ChoiceQuestion {
  question: string;
  options: string[];
  correct_answer_index: number;
  explanation: string;
}

export interface EssayQuestion {
  question: string;
  ideal_answer: string;
  explanation: string;
}

export type QuizQuestion = ChoiceQuestion | EssayQuestion;

export const isEssay = (q: QuizQuestion): q is EssayQuestion => "ideal_answer" in q;

/** Questions per POST /api/quiz call. The UI keeps a buffer and prefetches the next batch in the background. */
export const BATCH_SIZE = 3;
export const MAX_BATCH_SIZE = 5;
/** The longest quiz; also caps startIndex and previousQuestions. */
export const MAX_QUIZ_QUESTIONS = Math.max(...QUIZ_COUNTS);
export const MAX_PREVIOUS_CHARS = 500;

/** POST /api/quiz generates a batch of `count` questions, numbered from `startIndex` within the quiz. */
export interface QuizBatchRequest {
  topic: string;
  type: QuizType;
  count: number;
  startIndex: number;
  /** Texts of the questions already generated; each request is stateless, so the model needs them to avoid repeats. */
  previousQuestions: string[];
  /** Optional for older clients; the route treats a missing value as "auto". */
  language?: QuizLanguage;
}

/**
 * `questions` may hold fewer than `count` (malformed or repeated ones are dropped).
 * `exhausted` means the documents have nothing left for a new question: stop fetching.
 */
export interface QuizBatchResponse {
  startIndex: number;
  questions: QuizQuestion[];
  exhausted: boolean;
}

/**
 * 422 `no_material`: the documents have nothing on this topic at all (first batch only).
 * 422 `vague_topic`: the model judged the topic too vague or meaningless to quiz on.
 */
export interface QuizErrorResponse {
  error: string;
  code?: "no_material" | "vague_topic";
}

export const isQuizType = (v: unknown): v is QuizType => QUIZ_TYPES.includes(v as QuizType);
export const isQuizCount = (v: unknown): v is QuizCount => QUIZ_COUNTS.includes(v as QuizCount);
export const isQuizLanguage = (v: unknown): v is QuizLanguage => QUIZ_LANGUAGES.includes(v as QuizLanguage);

/** True/false button labels per language. */
export const TF_LABELS = { en: ["True", "False"], id: ["Benar", "Salah"] } as const;

// --- LaTeX inside JSON -------------------------------------------------------------------------
// Models often forget to double LaTeX backslashes in JSON strings. Two failure modes:
// 1. An invalid escape ("\sqrt", "\alpha", "\underline") makes JSON.parse throw.
//    repairJsonEscapes() doubles every backslash that does not start a valid JSON escape.
// 2. A valid-but-wrong escape ("\frac" = form feed + "rac", "\theta" = tab + "heta") parses silently.
//    restoreLatex() turns those control characters back into the LaTeX command.

function repairJsonEscapes(raw: string): string {
  return raw.replace(/\\([\s\S])/g, (m, c: string, offset: number) => {
    if (c === "u") return /^[0-9a-fA-F]{4}/.test(raw.slice(offset + 2, offset + 6)) ? m : "\\\\u";
    return '"\\/bfnrt'.includes(c) ? m : `\\\\${c}`;
  });
}

function restoreLatex(s: string): string {
  return s
    .replace(/\f/g, "\\f")
    .replace(/\x08/g, "\\b")
    .replace(/\t(?=[a-zA-Z])/g, "\\t")
    .replace(/\r(?=[a-zA-Z])/g, "\\r")
    .replace(/\n(?=(?:abla|eq|eg|e|u|ot|mid|parallel|subseteq)(?![a-zA-Z]))/g, "\\n");
}

/** JSON.parse with the escape repair above and tolerance for a ```json fence. Returns undefined if hopeless. */
export function parseModelJson(content: string): unknown {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start === -1 || end < start) return undefined;
  const body = content.slice(start, end + 1);
  for (const candidate of [body, repairJsonEscapes(body)]) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next candidate
    }
  }
  return undefined;
}

// --- Validation --------------------------------------------------------------------------------

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? restoreLatex(v.trim()) : null;

// Models sometimes prefix options with "A. " or "(B)" despite the prompt.
const LETTER_PREFIX = /^\(?[A-D][.):]\s+/i;
// Either language is accepted from the model; the labels shown are set by the quiz language (see toChoice).
const TRUE_LABEL = /^(true|benar)$/i;
const FALSE_LABEL = /^(false|salah)$/i;
const INDONESIAN_LABEL = /^(benar|salah)$/i;

function toIndex(v: unknown, size: number): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isInteger(n) && n >= 0 && n < size ? n : null;
}

function toChoice(raw: Record<string, unknown>, type: "mcq" | "tf", language: QuizLanguage): ChoiceQuestion | null {
  const question = str(raw.question);
  const explanation = str(raw.explanation);
  const size = type === "mcq" ? 4 : 2;
  if (!question || !explanation || !Array.isArray(raw.options) || raw.options.length !== size) return null;

  const options = raw.options.map((o) => str(o)?.replace(LETTER_PREFIX, "") ?? null);
  if (options.some((o) => !o)) return null;
  const texts = options as string[];
  const index = toIndex(raw.correct_answer_index, size);
  if (index === null) return null;

  if (type === "tf") {
    // Canonical order: true first. The labels match the questions' language: forced by "en"/"id",
    // and with "auto" taken from the model's own labels (it writes Benar/Salah for Indonesian questions).
    const trueAt = texts.findIndex((o) => TRUE_LABEL.test(o));
    const falseAt = texts.findIndex((o) => FALSE_LABEL.test(o));
    if (trueAt === -1 || falseAt === -1) return null;
    const lang = language === "auto" ? (texts.some((o) => INDONESIAN_LABEL.test(o)) ? "id" : "en") : language;
    return { question, options: [...TF_LABELS[lang]], correct_answer_index: index === trueAt ? 0 : 1, explanation };
  }

  if (new Set(texts.map((o) => o.toLowerCase())).size !== size) return null;
  return { question, options: texts, correct_answer_index: index, explanation };
}

function toEssay(raw: Record<string, unknown>): EssayQuestion | null {
  const question = str(raw.question);
  const ideal_answer = str(raw.ideal_answer);
  const explanation = str(raw.explanation);
  return question && ideal_answer && explanation ? { question, ideal_answer, explanation } : null;
}

/**
 * The items of {"questions": [...]}, or null when the JSON has no such list. A lone question object
 * (the model occasionally drops the wrapper when asked for one question) counts as a list of one.
 * An empty list is the model's "nothing (left) to ask" signal.
 */
export function questionItems(raw: unknown): unknown[] | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.questions)) return obj.questions;
  return typeof obj.question === "string" ? [obj] : null;
}

/** True when the model refused the topic with {"error": "vague_topic"} instead of writing questions. */
export function isVagueTopicVerdict(raw: unknown): boolean {
  return typeof raw === "object" && raw !== null && (raw as Record<string, unknown>).error === "vague_topic";
}

/** Validates one question object from the model; null when it is malformed. */
export function parseQuestion(raw: unknown, type: QuizType, language: QuizLanguage = "auto"): QuizQuestion | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  return type === "essay" ? toEssay(obj) : toChoice(obj, type, language);
}

/** Case- and whitespace-insensitive key, used to reject a question that repeats an earlier one verbatim. */
export const questionKey = (text: string): string => text.toLowerCase().replace(/\s+/g, " ").trim();

// --- Essay grading (POST /api/quiz/grade) --------------------------------------------------------

/** Longest essay answer accepted for grading; the textarea enforces it too. */
export const MAX_ESSAY_ANSWER_CHARS = 4000;
/** Cap for the question / ideal answer / key points sent back for grading (they come from the model). */
export const MAX_GRADE_REFERENCE_CHARS = 4000;

export interface GradeRequest {
  question: string;
  userAnswer: string;
  idealAnswer: string;
  /** The question's `explanation`: the key points a good answer must mention. Optional. */
  keyPoints?: string;
}

/** `score` is an integer from 0 to 100; `feedback` is short and in English. */
export interface GradeResponse {
  score: number;
  feedback: string;
}

/** Validates the grader's JSON. A score given as "85" or 85.4 is accepted and rounded; out of range is clamped. */
export function parseGrade(raw: unknown): GradeResponse | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const n = typeof obj.score === "number" ? obj.score : typeof obj.score === "string" ? Number(obj.score) : NaN;
  const feedback = typeof obj.feedback === "string" ? obj.feedback.trim() : "";
  if (!Number.isFinite(n) || !feedback) return null;
  return { score: Math.round(Math.min(100, Math.max(0, n))), feedback };
}
