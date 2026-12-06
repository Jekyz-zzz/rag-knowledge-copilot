"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion, type Variants } from "framer-motion";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { ArrowRight, Check, CircleAlert, LoaderCircle, Minus, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorLine, Eyebrow, Kicker, OutlineAction, TextAction, TitleMark } from "@/components/editorial";
import { cn } from "@/lib/utils";
import { normalizeMath } from "@/lib/markdown";
import { CAPACITY_MESSAGE } from "@/lib/errors";
import {
  BATCH_SIZE,
  MAX_ESSAY_ANSWER_CHARS,
  MAX_TOPIC_CHARS,
  QUIZ_COUNTS,
  QUIZ_LANGUAGES,
  QUIZ_TYPES,
  TOPIC_TOO_SHORT_MESSAGE,
  isEssay,
  isTopicTooShort,
  type ChoiceQuestion,
  type EssayQuestion,
  type GradeRequest,
  type GradeResponse,
  type QuizBatchRequest,
  type QuizBatchResponse,
  type QuizCount,
  type QuizLanguage,
  type QuizErrorResponse,
  type QuizQuestion,
  type QuizType,
} from "@/lib/quiz";

const TYPE_LABELS: Record<QuizType, string> = {
  mcq: "Multiple Choice",
  tf: "True/False",
  essay: "Essay",
};

const LANGUAGE_LABELS: Record<QuizLanguage, string> = {
  auto: "Auto",
  en: "English",
  id: "Indonesian",
};

const LETTERS = ["A", "B", "C", "D"];

// --- Motion ------------------------------------------------------------------------------------
// Short, linear-feeling tweens. No springs or bounces: movement should read as page turns.

const EASE = [0.22, 1, 0.36, 1] as const;

const SLIDE: Variants = {
  enter: { opacity: 0, x: 24 },
  center: { opacity: 1, x: 0, transition: { duration: 0.28, ease: EASE } },
  exit: { opacity: 0, x: -24, transition: { duration: 0.16, ease: "easeIn" } },
};

const SCREEN: Variants = {
  enter: { opacity: 0, y: 8 },
  center: { opacity: 1, y: 0, transition: { duration: 0.3, ease: EASE } },
  exit: { opacity: 0, transition: { duration: 0.12 } },
};

const FADE_IN = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.3, ease: EASE },
} as const;

// --- Markdown ----------------------------------------------------------------------------------

// Inline mode drops the <p> wrapper so questions and options flow as one line of text.
const INLINE: Components = { p: ({ children }) => <>{children}</> };

const PROSE =
  "prose prose-invert prose-sm max-w-none break-words text-zinc-300 prose-p:my-1.5 prose-p:leading-relaxed prose-strong:text-zinc-100 prose-code:text-zinc-100";

/** Markdown + GFM + LaTeX. Only $$...$$ is math, so prices like "$5" stay text. */
function Md({ children, inline = false }: { children: string; inline?: boolean }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
      rehypePlugins={[rehypeKatex]}
      components={inline ? INLINE : undefined}
    >
      {normalizeMath(children)}
    </ReactMarkdown>
  );
}

// --- Building blocks ---------------------------------------------------------------------------

/** Solid, square-cornered primary action. */
function SolidButton({
  children,
  onClick,
  disabled,
  type = "button",
  className,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-11 items-center justify-center gap-2 rounded-sm bg-zinc-50 px-5 text-sm font-medium text-zinc-950 transition-colors hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500 [&_svg]:size-4",
        className
      )}
    >
      {children}
    </button>
  );
}

// --- Lobby texture -----------------------------------------------------------------------------

/** Fractal-noise tile, drawn at 5% opacity so the background does not read as flat, sterile black. */
const NOISE_URI = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`;

/** Short bright L-shapes on the frame's corners: the "registration marks" of the lobby panel. */
function CornerMarks() {
  const base = "pointer-events-none absolute h-2.5 w-2.5 border-zinc-500";
  return (
    <>
      <span aria-hidden className={cn(base, "-left-px -top-px border-l border-t")} />
      <span aria-hidden className={cn(base, "-right-px -top-px border-r border-t")} />
      <span aria-hidden className={cn(base, "-bottom-px -left-px border-b border-l")} />
      <span aria-hidden className={cn(base, "-bottom-px -right-px border-b border-r")} />
    </>
  );
}

/**
 * Toggle group: inactive options are muted; hovering draws an underline from the left; the active
 * option is white, fully underlined and gets an amber check that slides in.
 */
function ToggleGroup<T extends string | number>({
  label,
  value,
  options,
  format,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  format: (v: T) => string;
  disabled?: boolean;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-4 font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-300">
        {label}
      </legend>
      <div className="flex flex-wrap gap-x-7 gap-y-3">
        {options.map((opt) => {
          const active = opt === value;
          return (
            <button
              key={String(opt)}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(opt)}
              className={cn(
                "group relative inline-flex items-center pb-1.5 text-sm transition-colors duration-200 focus-visible:outline-none disabled:cursor-not-allowed",
                active ? "text-zinc-50" : "text-zinc-500 hover:text-zinc-300 focus-visible:text-zinc-300"
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "inline-flex overflow-hidden transition-[width,opacity] duration-200 ease-out",
                  active ? "w-5 opacity-100" : "w-0 opacity-0"
                )}
              >
                <Check className="h-3.5 w-3.5 shrink-0 text-amber-400" strokeWidth={3} />
              </span>
              {format(opt)}
              <span
                aria-hidden
                className={cn(
                  "absolute inset-x-0 -bottom-px h-px origin-left transition-transform duration-300 ease-out",
                  active
                    ? "scale-x-100 bg-zinc-50"
                    : "scale-x-0 bg-zinc-500 group-hover:scale-x-100 group-focus-visible:scale-x-100"
                )}
              />
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

// --- Gameplay ----------------------------------------------------------------------------------

function QuestionText({ question }: { question: string }) {
  return (
    <h2 className="mb-12 font-serif text-4xl font-normal leading-tight tracking-tight text-zinc-50 md:text-5xl">
      <Md inline>{question}</Md>
    </h2>
  );
}

type OptionState = "idle" | "correct" | "wrong" | "dim";

function optionState(q: ChoiceQuestion, index: number, picked: number | undefined): OptionState {
  if (picked === undefined) return "idle";
  if (index === q.correct_answer_index) return "correct";
  if (index === picked) return "wrong";
  return "dim";
}

const answerName = (q: ChoiceQuestion, index: number, trueFalse: boolean) =>
  trueFalse ? q.options[index] : LETTERS[index];

function OptionRow({
  index,
  label,
  state,
  disabled,
  onPick,
}: {
  index: number;
  label: string;
  state: OptionState;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <li className="border-b border-zinc-800">
      <button
        type="button"
        onClick={onPick}
        disabled={disabled}
        aria-keyshortcuts={String(index + 1)}
        className={cn(
          // The left rule is always 2px (transparent when idle), so hover only shifts padding, not layout width.
          "group flex w-full items-baseline gap-6 border-l-2 py-5 text-left transition-[padding,border-color,color] duration-200 ease-out focus-visible:outline-none disabled:cursor-default",
          state === "idle" &&
            "border-transparent pl-0 hover:border-zinc-50 hover:pl-4 focus-visible:border-zinc-50 focus-visible:pl-4",
          state === "correct" && "border-emerald-400 pl-4",
          state === "wrong" && "border-rose-400 pl-4",
          state === "dim" && "border-transparent pl-0"
        )}
      >
        <span
          className={cn(
            "w-5 shrink-0 font-mono text-sm transition-colors",
            state === "idle" && "text-zinc-500 group-hover:text-zinc-50 group-focus-visible:text-zinc-50",
            state === "correct" && "text-emerald-400",
            state === "wrong" && "text-rose-400",
            state === "dim" && "text-zinc-700"
          )}
        >
          {LETTERS[index]}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 break-words text-lg leading-snug",
            state === "idle" && "text-zinc-200",
            state === "correct" && "text-emerald-400",
            state === "wrong" && "text-rose-400",
            state === "dim" && "text-zinc-600"
          )}
        >
          <Md inline>{label}</Md>
        </span>
        {(state === "correct" || state === "wrong") && (
          <span
            className={cn(
              "shrink-0 font-mono text-[11px] uppercase tracking-[0.18em]",
              state === "correct" ? "text-emerald-400" : "text-rose-400"
            )}
          >
            {state === "correct" ? "Correct" : "Your answer"}
          </span>
        )}
      </button>
    </li>
  );
}

/** Thin-bordered note under the answers: explanation, ideal answer. */
function NoteBox({ title, tone = "neutral", children }: { title: ReactNode; tone?: "correct" | "wrong" | "neutral"; children: ReactNode }) {
  return (
    <motion.div {...FADE_IN} className="border border-zinc-800 bg-zinc-900/50 p-6" role="status">
      <p
        className={cn(
          "mb-2 text-sm font-medium",
          tone === "correct" ? "text-emerald-400" : tone === "wrong" ? "text-rose-400" : "text-zinc-100"
        )}
      >
        {title}
      </p>
      <div className={PROSE}>{children}</div>
    </motion.div>
  );
}

function ChoiceView({
  q,
  number,
  trueFalse,
  picked,
  onPick,
}: {
  q: ChoiceQuestion;
  number: number;
  trueFalse: boolean;
  picked: number | undefined;
  onPick: (index: number) => void;
}) {
  const answered = picked !== undefined;
  const correct = picked === q.correct_answer_index;

  return (
    <div>
      <QuestionText question={q.question} />
      <ul aria-label={`Answers to question ${number}`} className="flex flex-col border-t border-zinc-800">
        {q.options.map((option, i) => (
          <OptionRow
            key={i}
            index={i}
            label={option}
            state={optionState(q, i, picked)}
            disabled={answered}
            onPick={() => onPick(i)}
          />
        ))}
      </ul>
      {answered && (
        <div className="mt-8">
          <NoteBox
            tone={correct ? "correct" : "wrong"}
            title={correct ? "Correct." : `Incorrect. The answer is ${answerName(q, q.correct_answer_index, trueFalse)}.`}
          >
            <Md>{q.explanation}</Md>
          </NoteBox>
        </div>
      )}
    </div>
  );
}

/** Emerald for a strong answer, rose for a weak one, white in between: the quiz's right/wrong colors. */
const scoreTone = (score: number) => (score >= 70 ? "text-emerald-400" : score < 40 ? "text-rose-400" : "text-zinc-50");

/** The judge's verdict: a large serif score on the left, the feedback on the right, split by one rule. */
function GradeBox({ score, feedback }: { score: number; feedback: string }) {
  return (
    <motion.div
      {...FADE_IN}
      role="status"
      className="grid border border-zinc-800 bg-zinc-900/50 sm:grid-cols-[auto_minmax(0,1fr)]"
    >
      <div className="border-b border-zinc-800 p-6 sm:border-b-0 sm:border-r sm:pr-10">
        <Eyebrow className="mb-4">Score</Eyebrow>
        <p className="flex items-baseline gap-1.5 leading-none">
          <span className={cn("font-serif text-6xl tabular-nums tracking-tight", scoreTone(score))}>{score}</span>
          <span className="font-mono text-xs text-zinc-500">/100</span>
        </p>
        {/* Hairline meter, like the similarity bar in Chat's sources. */}
        <div className="relative mt-5 h-px w-28 bg-zinc-800">
          <div className="absolute inset-y-0 left-0 bg-zinc-400" style={{ width: `${score}%` }} />
        </div>
      </div>
      <div className="p-6">
        <Eyebrow className="mb-4">Feedback</Eyebrow>
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">{feedback}</p>
      </div>
    </motion.div>
  );
}

function EssayView({
  q,
  number,
  draft,
  grade,
  onDraft,
  onSubmit,
  onSkip,
}: {
  q: EssayQuestion;
  number: number;
  draft: string;
  grade: EssayGrade | undefined;
  onDraft: (text: string) => void;
  onSubmit: () => void;
  onSkip: () => void;
}) {
  const grading = grade?.status === "grading";
  const done = grade?.status === "graded" || grade?.status === "skipped";

  return (
    <div>
      <QuestionText question={q.question} />
      <label htmlFor={`essay-${number}`} className="mb-3 block">
        <Eyebrow>Your answer</Eyebrow>
      </label>
      {/* Locked while grading and after: the score has to match the text it was given for. */}
      <textarea
        id={`essay-${number}`}
        value={draft}
        onChange={(e) => onDraft(e.target.value)}
        readOnly={grading || done}
        maxLength={MAX_ESSAY_ANSWER_CHARS}
        placeholder="Write your answer here…"
        rows={6}
        className="block w-full resize-y rounded-none border border-zinc-800 bg-transparent p-4 text-base leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none read-only:text-zinc-400 read-only:focus:border-zinc-800"
      />
      {!done ? (
        <div className="mt-6 space-y-4">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <OutlineAction onClick={onSubmit} busy={grading} busyLabel="Grading answer…" disabled={!draft.trim()}>
              Submit Answer
            </OutlineAction>
            <TextAction onClick={onSkip} disabled={grading}>
              Skip, show the ideal answer
            </TextAction>
          </div>
          {grade?.status === "error" && <ErrorLine>{grade.message}</ErrorLine>}
        </div>
      ) : (
        <div className="mt-8 space-y-4">
          {grade?.status === "graded" && <GradeBox score={grade.score} feedback={grade.feedback} />}
          <NoteBox title="Ideal answer">
            <Md>{q.ideal_answer}</Md>
          </NoteBox>
          <NoteBox title="Explanation">
            <Md>{q.explanation}</Md>
          </NoteBox>
        </div>
      )}
    </div>
  );
}

// --- Results -----------------------------------------------------------------------------------

function Results({
  questions,
  type,
  topic,
  answers,
  drafts,
  grades,
  requested,
  onRetry,
  onNewQuiz,
}: {
  questions: QuizQuestion[];
  type: QuizType;
  topic: string;
  answers: Record<number, number>;
  drafts: Record<number, string>;
  grades: Record<number, EssayGrade>;
  requested: number;
  onRetry: () => void;
  onNewQuiz: () => void;
}) {
  const essay = type === "essay";
  const trueFalse = type === "tf";
  const total = questions.length;
  const score = questions.filter((q, i) => !isEssay(q) && answers[i] === q.correct_answer_index).length;
  const written = questions.filter((_, i) => drafts[i]?.trim()).length;
  // Essays: the average over the graded answers; skipped ones are left out, not counted as 0.
  const essayScores = questions.flatMap((_, i) => {
    const g = grades[i];
    return g?.status === "graded" ? [g.score] : [];
  });
  const average = essayScores.length
    ? Math.round(essayScores.reduce((a, b) => a + b, 0) / essayScores.length)
    : null;

  return (
    <div>
      <div className="border-b border-zinc-800 pb-10">
        <Eyebrow className="mb-6">Results · {TYPE_LABELS[type]}</Eyebrow>
        {essay && average !== null ? (
          <p className="font-serif text-6xl tracking-tight text-zinc-50">
            Score: <span className="tabular-nums">{average}/100</span>
          </p>
        ) : essay ? (
          <p className="font-serif text-6xl tracking-tight text-zinc-50">
            Answered: <span className="tabular-nums">{written}/{total}</span>
          </p>
        ) : (
          <p className="font-serif text-6xl tracking-tight text-zinc-50">
            Score: <span className="tabular-nums">{score}/{total}</span>
          </p>
        )}
        <p className="mt-4 max-w-xl text-sm text-zinc-400">
          {essay
            ? average !== null
              ? `Average of ${essayScores.length} graded answer${essayScores.length > 1 ? "s" : ""} out of ${total}`
              : "No answer was graded. Compare yours with the ideal answers in the quiz."
            : `${Math.round((total ? score / total : 0) * 100)}% correct`}
          <span className="text-zinc-600"> · </span>
          <span className="text-zinc-500">{topic}</span>
        </p>
        {total < requested && (
          <p className="mt-2 text-sm text-amber-400">
            Only {total} of {requested} questions could be generated from the matching documents.
          </p>
        )}
        <div className="mt-8 flex flex-wrap gap-3">
          <Button variant="outline" onClick={onRetry} className="rounded-sm border-zinc-700 bg-transparent">
            <RotateCcw /> Play Again
          </Button>
          <Button variant="ghost" onClick={onNewQuiz} className="rounded-sm">
            Start New Quiz <ArrowRight />
          </Button>
        </div>
      </div>

      <Table className="mt-6">
        <TableHeader>
          <TableRow className="border-zinc-800 hover:bg-transparent">
            <TableHead className="w-16 px-0 font-mono text-[11px] uppercase tracking-[0.18em]">Status</TableHead>
            <TableHead className="font-mono text-[11px] uppercase tracking-[0.18em]">Question</TableHead>
            <TableHead className="w-[32%] font-mono text-[11px] uppercase tracking-[0.18em]">
              Your answer
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {questions.map((q, i) => {
            const correct = !isEssay(q) && answers[i] === q.correct_answer_index;
            const grade = grades[i];
            return (
              <TableRow key={i} className="border-zinc-800 align-top hover:bg-zinc-900/40">
                <TableCell className="px-0 py-4">
                  {isEssay(q) ? (
                    grade?.status === "graded" ? (
                      <span
                        className={cn("font-mono text-sm tabular-nums", scoreTone(grade.score))}
                        aria-label={`Score ${grade.score} of 100`}
                      >
                        {grade.score}
                      </span>
                    ) : (
                      <Minus className="h-4 w-4 text-zinc-500" aria-label="Not graded" />
                    )
                  ) : correct ? (
                    <Check className="h-4 w-4 text-emerald-400" aria-label="Correct" />
                  ) : (
                    <X className="h-4 w-4 text-rose-400" aria-label="Incorrect" />
                  )}
                </TableCell>
                <TableCell className="py-4 font-serif text-base leading-snug text-zinc-200">
                  <span className="mr-2 font-sans text-xs tabular-nums text-zinc-600">{i + 1}</span>
                  <Md inline>{q.question}</Md>
                </TableCell>
                <TableCell className="py-4 text-sm text-zinc-300">
                  {isEssay(q) ? (
                    drafts[i]?.trim() ? (
                      <span className="line-clamp-3 text-zinc-400">{drafts[i]}</span>
                    ) : (
                      <span className="text-zinc-600">No answer</span>
                    )
                  ) : (
                    <>
                      <span className={correct ? "text-zinc-200" : "text-rose-400"}>
                        {answers[i] !== undefined ? <Md inline>{q.options[answers[i]]}</Md> : "No answer"}
                      </span>
                      {!correct && (
                        <span className="mt-1 block text-xs text-zinc-500">
                          Correct: {answerName(q, q.correct_answer_index, trueFalse)}
                          {!trueFalse && (
                            <>
                              {" "}
                              (<Md inline>{q.options[q.correct_answer_index]}</Md>)
                            </>
                          )}
                        </span>
                      )}
                    </>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

// --- Quiz --------------------------------------------------------------------------------------

/** Settings frozen when a quiz starts, so changing the selects mid-quiz does not affect later batches. */
interface Session {
  topic: string;
  type: QuizType;
  language: QuizLanguage;
  total: QuizCount;
}

/** Prefetch the next batch once fewer than this many questions are buffered after the current one. */
const PREFETCH_BELOW = 2;
/** Automatic retries of a failed background fetch before the user has to press Retry. */
const MAX_AUTO_RETRIES = 2;

class BatchError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

async function requestBatch(
  session: Session,
  startIndex: number,
  previous: string[],
  signal: AbortSignal
): Promise<QuizBatchResponse> {
  const body: QuizBatchRequest = {
    topic: session.topic,
    type: session.type,
    count: Math.min(BATCH_SIZE, session.total - startIndex),
    startIndex,
    previousQuestions: previous,
    language: session.language,
  };
  let res: Response;
  try {
    res = await fetch("/api/quiz", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    // An abort is handled by the caller; anything else ("Failed to fetch") means no answer at all.
    if (signal.aborted) throw err;
    throw new BatchError(CAPACITY_MESSAGE, 0);
  }
  const json = (await res.json().catch(() => null)) as
    | (Partial<QuizBatchResponse> & Partial<QuizErrorResponse>)
    | null;
  if (!res.ok || !json || !Array.isArray(json.questions)) {
    // The route's own message when it sent one; providers busy (429) or a server/proxy failure
    // (5xx, e.g. an HTML error page) get the capacity message.
    const fallback = res.status === 429 || res.status >= 500 ? CAPACITY_MESSAGE : `Request failed (${res.status})`;
    throw new BatchError(json?.error ?? fallback, res.status);
  }
  return { startIndex, questions: json.questions, exhausted: json.exhausted === true };
}

/** Asks the LLM judge for a 0-100 score and short feedback on one essay answer. */
async function requestGrade(body: GradeRequest, signal: AbortSignal): Promise<GradeResponse> {
  let res: Response;
  try {
    res = await fetch("/api/quiz/grade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal.aborted) throw err;
    throw new BatchError(CAPACITY_MESSAGE, 0);
  }
  const json = (await res.json().catch(() => null)) as (Partial<GradeResponse> & Partial<QuizErrorResponse>) | null;
  if (!res.ok || !json || typeof json.score !== "number" || typeof json.feedback !== "string") {
    const fallback = res.status === 429 || res.status >= 500 ? CAPACITY_MESSAGE : `Request failed (${res.status})`;
    throw new BatchError(json?.error ?? fallback, res.status);
  }
  return { score: json.score, feedback: json.feedback };
}

/** Where one essay answer stands. "skipped" shows the ideal answer without a score. */
type EssayGrade =
  | { status: "grading" }
  | { status: "graded"; score: number; feedback: string }
  | { status: "error"; message: string }
  | { status: "skipped" };

// Rate limits clear in about a minute: back off longer on 429 than on a network blip.
const retryDelay = (err: unknown, attempt: number) =>
  (err instanceof BatchError && err.status === 429 ? 10_000 : 3_000) * attempt;

interface BackgroundError {
  message: string;
  /** True while an automatic retry is scheduled. */
  retrying: boolean;
}

export default function Quiz() {
  // Form
  const [topic, setTopic] = useState("");
  const [count, setCount] = useState<QuizCount>(3);
  const [type, setType] = useState<QuizType>("mcq");
  const [language, setLanguage] = useState<QuizLanguage>("auto");

  // Quiz: questions arrive in batches into a buffer; the next batch is prefetched in the background.
  const [session, setSession] = useState<Session | null>(null);
  const [questionQueue, setQuestionQueue] = useState<QuizQuestion[]>([]);
  const [current, setCurrent] = useState(0);
  const [exhausted, setExhausted] = useState(false); // the documents ran out before `total` questions
  const [showResults, setShowResults] = useState(false);
  // Bumped per quiz: keys the slides, and lets a late background response from an old quiz be ignored.
  const [generation, setGeneration] = useState(0);
  const generationRef = useRef(0);

  // Progress, keyed by question index.
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [grades, setGrades] = useState<Record<number, EssayGrade>>({});
  const gradeRef = useRef<AbortController | null>(null);

  // First batch (blocks the form) and background prefetch (never blocks).
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetchingMore, setFetchingMore] = useState(false);
  const [bgError, setBgError] = useState<BackgroundError | null>(null);
  const startRef = useRef<AbortController | null>(null);
  const bgRef = useRef<AbortController | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetriesRef = useRef(0);

  function stopBackground() {
    bgRef.current?.abort();
    bgRef.current = null;
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    autoRetriesRef.current = 0;
    setFetchingMore(false);
    setBgError(null);
  }

  // Radix Tabs unmount inactive tabs: drop in-flight requests and timers when the user leaves.
  useEffect(
    () => () => {
      startRef.current?.abort();
      bgRef.current?.abort();
      gradeRef.current?.abort();
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    },
    []
  );

  function resetProgress() {
    setAnswers({});
    setDrafts({});
    // A grade still in flight belongs to the answers being cleared.
    gradeRef.current?.abort();
    gradeRef.current = null;
    setGrades({});
  }

  async function generate(e: FormEvent) {
    e.preventDefault();
    const t = topic.trim();
    if (isTopicTooShort(t) || starting) return;

    const next: Session = { topic: t, type, language, total: count };
    startRef.current?.abort();
    stopBackground();
    const controller = new AbortController();
    startRef.current = controller;
    generationRef.current += 1;
    const gen = generationRef.current;

    setStarting(true);
    setError(null);
    setSession(null);
    setQuestionQueue([]);
    setCurrent(0);
    setExhausted(false);
    setShowResults(false);
    resetProgress();

    try {
      // The first batch is the only wait; later batches are prefetched while the user answers.
      const batch = await requestBatch(next, 0, [], controller.signal);
      if (gen !== generationRef.current) return;
      if (batch.questions.length === 0) throw new Error("No questions could be generated for this topic.");
      setSession(next);
      setQuestionQueue(batch.questions.slice(0, next.total));
      setExhausted(batch.exhausted);
      setGeneration(gen);
    } catch (err) {
      if (controller.signal.aborted || gen !== generationRef.current) return;
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      if (startRef.current === controller) {
        startRef.current = null;
        setStarting(false);
      }
    }
  }

  async function fetchMore() {
    if (!session || bgRef.current) return;
    const s = session;
    const gen = generationRef.current;
    const startIndex = questionQueue.length;
    const previous = questionQueue.map((q) => q.question);
    const controller = new AbortController();
    bgRef.current = controller;
    setFetchingMore(true);

    try {
      const batch = await requestBatch(s, startIndex, previous, controller.signal);
      if (gen !== generationRef.current) return;
      autoRetriesRef.current = 0;
      // Append only if nothing else was appended meanwhile, and never past the quiz length.
      setQuestionQueue((prev) => (prev.length === startIndex ? [...prev, ...batch.questions].slice(0, s.total) : prev));
      if (batch.exhausted) setExhausted(true);
    } catch (err) {
      if (controller.signal.aborted || gen !== generationRef.current) return;
      const message = err instanceof Error ? err.message : "Something went wrong";
      const attempt = ++autoRetriesRef.current;
      if (attempt <= MAX_AUTO_RETRIES) {
        setBgError({ message, retrying: true });
        // Clearing the error re-runs the prefetch effect below.
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          setBgError(null);
        }, retryDelay(err, attempt));
      } else {
        setBgError({ message, retrying: false });
      }
    } finally {
      if (bgRef.current === controller) {
        bgRef.current = null;
        setFetchingMore(false);
      }
    }
  }

  function retryNow() {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    autoRetriesRef.current = 0;
    setBgError(null);
  }

  // Prefetch: keep at least PREFETCH_BELOW questions buffered ahead of the current one.
  const buffered = questionQueue.length - (current + 1);
  const needMore = session !== null && !exhausted && questionQueue.length < session.total;
  useEffect(() => {
    if (!needMore || fetchingMore || bgError || buffered >= PREFETCH_BELOW) return;
    void fetchMore();
    // fetchMore reads the latest state when it runs; the listed values decide whether it should.
  }, [needMore, fetchingMore, bgError, buffered]);

  const total = session ? (exhausted ? questionQueue.length : session.total) : 0;
  const q = questionQueue[current] as QuizQuestion | undefined;
  const essayStatus = grades[current]?.status;
  const answered = q
    ? isEssay(q)
      ? essayStatus === "graded" || essayStatus === "skipped"
      : answers[current] !== undefined
    : false;
  const isLast = current >= total - 1;
  const nextBuffered = current + 1 < questionQueue.length;
  // Only when the user outruns the prefetch does Next have to wait.
  const waitingForBatch = !isLast && !nextBuffered;

  function goNext() {
    if (!answered) return;
    if (isLast) {
      setShowResults(true);
      return;
    }
    if (nextBuffered) setCurrent((c) => c + 1);
  }

  function retry() {
    resetProgress();
    setCurrent(0);
    setShowResults(false);
  }

  /** Sends the current essay answer to the judge. On failure the answer stays editable and can be resubmitted. */
  async function submitEssay() {
    const index = current;
    const question = questionQueue[index];
    const userAnswer = (drafts[index] ?? "").trim();
    if (!question || !isEssay(question) || !userAnswer || gradeRef.current) return;
    const status = grades[index]?.status;
    if (status === "graded" || status === "skipped") return;

    const controller = new AbortController();
    gradeRef.current = controller;
    setGrades((prev) => ({ ...prev, [index]: { status: "grading" } }));
    try {
      const grade = await requestGrade(
        {
          question: question.question,
          userAnswer,
          idealAnswer: question.ideal_answer,
          keyPoints: question.explanation,
        },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setGrades((prev) => ({ ...prev, [index]: { status: "graded", ...grade } }));
    } catch (err) {
      // Aborted by Quit / Play Again / leaving the tab: resetProgress already cleared the grades.
      if (controller.signal.aborted) return;
      const message = err instanceof Error && err.message ? err.message : CAPACITY_MESSAGE;
      setGrades((prev) => ({ ...prev, [index]: { status: "error", message } }));
    } finally {
      if (gradeRef.current === controller) gradeRef.current = null;
    }
  }

  /** Moves on without a score: shows the ideal answer (e.g. the user does not know, or grading keeps failing). */
  function skipEssay() {
    const status = grades[current]?.status;
    if (status === "grading" || status === "graded") return;
    setGrades((prev) => ({ ...prev, [current]: { status: "skipped" } }));
  }

  // --- Render-only helpers (no fetching logic below) ---------------------------------------

  const reduceMotion = useReducedMotion() ?? false;

  function pick(index: number) {
    setAnswers((prev) => (current in prev ? prev : { ...prev, [current]: index }));
  }

  /** Back to the lobby. Bumping the generation makes any late response from this quiz be ignored. */
  function newQuiz() {
    generationRef.current += 1;
    stopBackground();
    setSession(null);
    setQuestionQueue([]);
    setCurrent(0);
    setExhausted(false);
    setShowResults(false);
    resetProgress();
    setError(null);
  }

  // Keyboard: 1-4 / A-D to answer, Enter to continue. Ignored while typing (essay, topic).
  useEffect(() => {
    if (!session || !q || showResults) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (!isEssay(q) && !answered) {
        const key = e.key.toLowerCase();
        const n = key.length === 1 ? Math.max("1234".indexOf(key), "abcd".indexOf(key)) : -1;
        if (n >= 0 && n < q.options.length) {
          e.preventDefault();
          pick(n);
        }
        return;
      }
      // A focused button handles Enter itself.
      if (e.key === "Enter" && answered && !waitingForBatch && el?.tagName !== "BUTTON") {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const correctSoFar = questionQueue.filter((x, i) => !isEssay(x) && answers[i] === x.correct_answer_index).length;
  const screen = !session || !q ? "lobby" : showResults ? `results-${generation}` : `quiz-${generation}`;
  const playing = session !== null && q !== undefined && !showResults;
  const pad = (n: number) => String(n).padStart(2, "0");
  const keysHint = session?.type === "tf" ? "1–2" : "1–4";
  // Start stays disabled below the minimum; the hint only appears once something is typed.
  const topicTooShort = isTopicTooShort(topic.trim());
  const topicHint = topicTooShort && topic.trim() !== "";
  const motionProps = reduceMotion ? { initial: false as const } : {};

  return (
    <div>
      {/* 2px progress rule pinned to the top edge of the viewport while playing. */}
      {playing && (
        <div
          className="fixed inset-x-0 top-0 z-[60] h-[2px] bg-zinc-900"
          role="progressbar"
          aria-label="Quiz progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={current + 1}
        >
          {/* Questions already buffered */}
          <motion.div
            className="absolute inset-y-0 left-0 bg-zinc-700"
            initial={false}
            animate={{ width: `${(questionQueue.length / total) * 100}%` }}
            transition={{ duration: 0.4, ease: EASE }}
          />
          <motion.div
            className="absolute inset-y-0 left-0 bg-zinc-50"
            initial={false}
            animate={{ width: `${((current + 1) / total) * 100}%` }}
            transition={{ duration: 0.4, ease: EASE }}
          />
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {screen === "lobby" ? (
          <motion.section
            key="lobby"
            variants={SCREEN}
            initial="enter"
            animate="center"
            exit="exit"
            {...motionProps}
            className="relative isolate overflow-hidden border border-zinc-800 bg-zinc-950"
          >
            {/* Texture: a faint 40px grid that fades out from the top-left, plus 5% noise. */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_right,rgb(39_39_42/0.5)_1px,transparent_1px),linear-gradient(to_bottom,rgb(39_39_42/0.5)_1px,transparent_1px)] bg-[size:40px_40px] [mask-image:radial-gradient(ellipse_90%_80%_at_0%_0%,#000_35%,transparent_100%)]"
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 -z-10 opacity-[0.05]"
              style={{ backgroundImage: NOISE_URI }}
            />
            <CornerMarks />

            {/* Two equal columns, both centered vertically; the vertical rule sits in the middle of the gap. */}
            <div className="relative grid grid-cols-1 gap-12 p-8 sm:p-10 md:grid-cols-2 md:items-center md:gap-16 lg:p-14">
              <span aria-hidden className="absolute inset-y-0 left-1/2 hidden w-px bg-zinc-800 md:block" />

              {/* Left: title and facts */}
              <div className="flex flex-col gap-12">
                <div>
                  <Kicker section="Quiz Mode" detail="RAG" className="mb-8" />
                  <h2 className="font-serif text-5xl font-normal leading-[1.02] tracking-tight text-zinc-50 lg:text-6xl">
                    Document
                    <br />
                    Assessment
                    <TitleMark />
                  </h2>
                  <p className="mt-6 max-w-sm text-base leading-relaxed text-zinc-400">
                    Questions are written from the documents you ingested, grounded in their text, and checked as you
                    answer.
                  </p>
                </div>
                <dl className="border-t border-zinc-800 text-sm">
                  {[
                    ["Source", "Your ingested documents"],
                    ["Generation", `${BATCH_SIZE} questions at a time`],
                    ["Keys", "1–4 to answer, Enter to continue"],
                  ].map(([term, desc]) => (
                    <div key={term} className="flex items-baseline justify-between gap-6 border-b border-zinc-800 py-3">
                      <dt className="font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-500">{term}</dt>
                      <dd className="text-right text-zinc-300">{desc}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              {/* Right: the form (on mobile the facts list's last rule already separates the two) */}
              <form onSubmit={generate} className="space-y-11">
                <div>
                  <div className="relative">
                    <input
                      id="quiz-topic"
                      value={topic}
                      onChange={(e) => {
                        setTopic(e.target.value);
                        setError(null); // the last start's error no longer applies to the edited topic
                      }}
                      placeholder=" "
                      aria-describedby="quiz-topic-hint"
                      maxLength={MAX_TOPIC_CHARS}
                      disabled={starting}
                      autoComplete="off"
                      className="peer block w-full appearance-none rounded-none border-0 border-b border-zinc-700 bg-transparent px-0 pb-2.5 pt-7 text-lg text-zinc-50 outline-none transition-colors focus:border-zinc-50 focus:outline-none focus:ring-0 focus-visible:outline-none disabled:text-zinc-500"
                    />
                    {/* Focus: a bright rule sweeps in from the left over the bottom border. */}
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-px origin-left scale-x-0 bg-zinc-50 transition-transform duration-300 ease-out peer-focus:scale-x-100"
                    />
                    {/* Floating label: sits in the field when empty, moves up as a caption on focus or input. */}
                    <label
                      htmlFor="quiz-topic"
                      className="pointer-events-none absolute left-0 top-7 text-lg text-zinc-500 transition-all duration-200 peer-focus:top-0 peer-focus:font-mono peer-focus:text-[11px] peer-focus:uppercase peer-focus:tracking-[0.18em] peer-focus:text-zinc-300 peer-[:not(:placeholder-shown)]:top-0 peer-[:not(:placeholder-shown)]:font-mono peer-[:not(:placeholder-shown)]:text-[11px] peer-[:not(:placeholder-shown)]:uppercase peer-[:not(:placeholder-shown)]:tracking-[0.18em] peer-[:not(:placeholder-shown)]:text-zinc-300"
                    >
                      Topic
                    </label>
                  </div>
                  <div className="mt-2.5 flex items-baseline justify-between gap-4 text-xs">
                    {/* Once something is typed, a too-short topic swaps the example for the minimum. */}
                    <span id="quiz-topic-hint" aria-live="polite" className={topicHint ? "text-zinc-300" : "text-zinc-600"}>
                      {topicHint ? TOPIC_TOO_SHORT_MESSAGE : "e.g. Buatkan kuis tentang sejarah AI"}
                    </span>
                    <span className="font-mono tabular-nums text-zinc-600">
                      {topic.length}/{MAX_TOPIC_CHARS}
                    </span>
                  </div>
                </div>

                <ToggleGroup<QuizCount>
                  label="Questions"
                  value={count}
                  options={QUIZ_COUNTS}
                  format={(n) => `${n} questions`}
                  disabled={starting}
                  onChange={setCount}
                />
                <ToggleGroup<QuizType>
                  label="Type"
                  value={type}
                  options={QUIZ_TYPES}
                  format={(t) => TYPE_LABELS[t]}
                  disabled={starting}
                  onChange={setType}
                />
                <ToggleGroup<QuizLanguage>
                  label="Language"
                  value={language}
                  options={QUIZ_LANGUAGES}
                  format={(l) => LANGUAGE_LABELS[l]}
                  disabled={starting}
                  onChange={setLanguage}
                />

                <div className="space-y-4 border-t border-zinc-800 pt-8">
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                    <OutlineAction
                      type="submit"
                      busy={starting}
                      busyLabel="Writing questions"
                      disabled={topicTooShort}
                    >
                      Start quiz
                    </OutlineAction>
                    <span className="hidden font-mono text-[11px] text-zinc-600 sm:inline">
                      or press{" "}
                      <kbd className="rounded-sm border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-zinc-400">
                        Enter
                      </kbd>
                    </span>
                  </div>
                  {error && (
                    <p role="alert" className="flex items-start gap-2 text-sm text-rose-400">
                      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      {error}
                    </p>
                  )}
                </div>
              </form>
            </div>
          </motion.section>
        ) : showResults && session ? (
          <motion.section
            key={screen}
            variants={SCREEN}
            initial="enter"
            animate="center"
            exit="exit"
            {...motionProps}
            className="mx-auto max-w-3xl"
          >
            <Results
              questions={questionQueue}
              type={session.type}
              topic={session.topic}
              answers={answers}
              drafts={drafts}
              grades={grades}
              requested={session.total}
              onRetry={retry}
              onNewQuiz={newQuiz}
            />
          </motion.section>
        ) : session && q ? (
          <motion.section
            key={screen}
            variants={SCREEN}
            initial="enter"
            animate="center"
            exit="exit"
            {...motionProps}
            className="mx-auto max-w-3xl"
          >
            <header className="mb-12 flex items-baseline justify-between gap-4 border-b border-zinc-800 pb-4">
              <Eyebrow className="text-zinc-300" >
                <span aria-live="polite">
                  Question {pad(current + 1)} <span className="text-zinc-600">/ {pad(total)}</span>
                </span>
              </Eyebrow>
              <div className="flex items-baseline gap-5">
                <Eyebrow className="hidden sm:block">
                  {TYPE_LABELS[session.type]}
                  {session.type !== "essay" && ` · ${correctSoFar} correct`}
                </Eyebrow>
                <button
                  type="button"
                  onClick={newQuiz}
                  className="text-xs text-zinc-500 underline-offset-4 transition-colors hover:text-zinc-200 hover:underline focus-visible:text-zinc-200 focus-visible:underline focus-visible:outline-none"
                >
                  Quit
                </button>
              </div>
            </header>

            {/* One question per screen; slides move in from the right. */}
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={`q-${generation}-${current}`}
                variants={SLIDE}
                initial="enter"
                animate="center"
                exit="exit"
                {...motionProps}
              >
                {isEssay(q) ? (
                  <EssayView
                    q={q}
                    number={current + 1}
                    draft={drafts[current] ?? ""}
                    grade={grades[current]}
                    onDraft={(text) => setDrafts((prev) => ({ ...prev, [current]: text }))}
                    onSubmit={() => void submitEssay()}
                    onSkip={skipEssay}
                  />
                ) : (
                  <ChoiceView
                    q={q}
                    number={current + 1}
                    trueFalse={session.type === "tf"}
                    picked={answers[current]}
                    onPick={pick}
                  />
                )}
              </motion.div>
            </AnimatePresence>

            <footer className="mt-12 flex flex-col-reverse gap-4 border-t border-zinc-800 pt-6 sm:flex-row sm:items-center sm:justify-between">
              <p className="min-h-5 text-xs">
                {exhausted && isLast ? (
                  <span className="text-amber-400">No more distinct questions in the documents. This is the last one.</span>
                ) : !answered ? (
                  <span className="text-zinc-500">
                    {isEssay(q) ? "Submit your answer for grading, or skip it, to continue." : `Choose an answer, or press ${keysHint}.`}
                  </span>
                ) : (
                  <span className="hidden text-zinc-500 sm:inline">Press Enter to continue.</span>
                )}
              </p>
              {waitingForBatch && bgError && !fetchingMore ? (
                <SolidButton onClick={retryNow}>
                  <RotateCcw /> Retry loading
                </SolidButton>
              ) : (
                <SolidButton onClick={goNext} disabled={!answered || waitingForBatch}>
                  {waitingForBatch ? (
                    <>
                      <LoaderCircle className="animate-spin" /> Generating next question…
                    </>
                  ) : isLast ? (
                    <>
                      See Results <ArrowRight />
                    </>
                  ) : (
                    <>
                      Next Question <ArrowRight />
                    </>
                  )}
                </SolidButton>
              )}
            </footer>
          </motion.section>
        ) : null}
      </AnimatePresence>

      {/* Background-fetch status: a small corner note that never blocks the current question. */}
      <AnimatePresence>
        {session && (fetchingMore || bgError) && (
          <motion.div
            key={fetchingMore ? "fetching" : "error"}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.2, ease: EASE }}
            role="status"
            className={cn(
              "fixed bottom-4 right-4 z-50 flex max-w-xs items-center gap-2 rounded-sm border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs shadow-sm",
              fetchingMore ? "text-zinc-400" : bgError?.retrying ? "text-amber-400" : "text-rose-400"
            )}
          >
            {fetchingMore ? (
              <>
                <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin" /> Fetching next batch…
              </>
            ) : bgError?.retrying ? (
              <>
                <CircleAlert className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate" title={bgError.message}>
                  {bgError.message} Retrying soon…
                </span>
              </>
            ) : (
              <>
                <CircleAlert className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate" title={bgError?.message}>
                  Couldn&apos;t load more questions.
                </span>
                <button
                  type="button"
                  onClick={retryNow}
                  className="shrink-0 font-medium text-zinc-200 underline underline-offset-2"
                >
                  Retry
                </button>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
