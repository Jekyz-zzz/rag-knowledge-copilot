"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type Variants,
} from "framer-motion";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import {
  ArrowRight,
  Check,
  CircleAlert,
  Eye,
  Flame,
  GraduationCap,
  Lightbulb,
  LoaderCircle,
  PenLine,
  Plus,
  RotateCcw,
  Sparkles,
  Trophy,
  X,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { normalizeMath } from "@/lib/markdown";
import {
  BATCH_SIZE,
  MAX_TOPIC_CHARS,
  QUIZ_COUNTS,
  isEssay,
  isQuizCount,
  isQuizType,
  type ChoiceQuestion,
  type EssayQuestion,
  type QuizBatchRequest,
  type QuizBatchResponse,
  type QuizCount,
  type QuizErrorResponse,
  type QuizQuestion,
  type QuizType,
} from "@/lib/quiz";

const TYPE_LABELS: Record<QuizType, string> = {
  mcq: "Pilihan Ganda",
  tf: "Benar/Salah",
  essay: "Esai",
};

const LETTERS = ["A", "B", "C", "D"];

// One hue per answer slot, so options are recognisable at a glance (and by key: 1-4 / A-D).
const LETTER_TONES = [
  "bg-indigo-500/20 text-indigo-200 ring-indigo-400/40",
  "bg-violet-500/20 text-violet-200 ring-violet-400/40",
  "bg-sky-500/20 text-sky-200 ring-sky-400/40",
  "bg-amber-500/20 text-amber-200 ring-amber-400/40",
];

// --- Motion ------------------------------------------------------------------------------------

const SPRING = { type: "spring", stiffness: 380, damping: 26 } as const;
const BOUNCY = { type: "spring", stiffness: 260, damping: 14 } as const;

/** Question slides: spring in from the right, quick fade out to the left. */
const SLIDE: Variants = {
  enter: { opacity: 0, x: 72, scale: 0.97 },
  center: { opacity: 1, x: 0, scale: 1, transition: { type: "spring", stiffness: 260, damping: 26 } },
  exit: { opacity: 0, x: -72, scale: 0.97, transition: { duration: 0.18, ease: "easeIn" } },
};

/** Whole screens (lobby, quiz, results). */
const SCREEN: Variants = {
  enter: { opacity: 0, y: 16 },
  center: { opacity: 1, y: 0, transition: SPRING },
  exit: { opacity: 0, y: -12, transition: { duration: 0.15 } },
};

// --- Markdown ----------------------------------------------------------------------------------

// Inline mode drops the <p> wrapper so questions and options flow as one line of text.
const INLINE: Components = { p: ({ children }) => <>{children}</> };

const PROSE =
  "prose prose-invert prose-sm max-w-none break-words text-zinc-300 prose-p:my-1.5 prose-strong:text-zinc-100 prose-code:text-zinc-100";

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

/** Glass panel with a thin gradient border (the 1px padding of the gradient shell is the border). */
function GlassCard({ children, className, glow }: { children: ReactNode; className?: string; glow?: string }) {
  return (
    <div
      className={cn(
        "rounded-3xl bg-gradient-to-br from-indigo-400/50 via-white/[0.06] to-fuchsia-400/40 p-px shadow-2xl shadow-black/40",
        glow
      )}
    >
      <div className={cn("relative rounded-[calc(1.5rem-1px)] bg-zinc-950/75 backdrop-blur-xl", className)}>
        {children}
      </div>
    </div>
  );
}

function PrimaryButton({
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
    <motion.button
      type={type}
      onClick={onClick}
      disabled={disabled}
      whileHover={disabled ? undefined : { scale: 1.03, y: -1 }}
      whileTap={disabled ? undefined : { scale: 0.95 }}
      transition={SPRING}
      className={cn(
        "inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500 px-6 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30 outline-none ring-offset-2 ring-offset-zinc-950 focus-visible:ring-2 focus-visible:ring-indigo-300 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none [&_svg]:size-4",
        className
      )}
    >
      {children}
    </motion.button>
  );
}

function GhostButton({ children, onClick, className }: { children: ReactNode; onClick: () => void; className?: string }) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileHover={{ scale: 1.03 }}
      whileTap={{ scale: 0.95 }}
      transition={SPRING}
      className={cn(
        "inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-5 text-sm font-medium text-zinc-200 outline-none transition-colors hover:bg-white/[0.08] focus-visible:ring-2 focus-visible:ring-indigo-300 [&_svg]:size-4",
        className
      )}
    >
      {children}
    </motion.button>
  );
}

/** The question itself: large type on a glass card. */
function QuestionCard({ number, question }: { number: number; question: string }) {
  return (
    <GlassCard className="px-6 py-8 sm:px-10 sm:py-12">
      <p className="mb-4 font-mono text-xs font-medium uppercase tracking-[0.25em] text-indigo-300/80">
        Question {String(number).padStart(2, "0")}
      </p>
      <h2 className="text-balance text-2xl font-semibold leading-snug tracking-tight text-zinc-50 sm:text-3xl">
        <Md inline>{question}</Md>
      </h2>
    </GlassCard>
  );
}

type OptionState = "idle" | "correct" | "wrong" | "dim";

const OPTION_STYLES: Record<OptionState, string> = {
  idle: "border-white/10 bg-white/[0.035] text-zinc-100 hover:border-indigo-400/60 hover:bg-indigo-500/10",
  correct:
    "border-emerald-400/90 bg-emerald-500/15 text-emerald-50 shadow-[0_0_36px_-6px_rgba(16,185,129,0.65)]",
  wrong: "border-rose-400/90 bg-rose-500/15 text-rose-50 shadow-[0_0_36px_-6px_rgba(244,63,94,0.6)]",
  dim: "border-white/5 bg-white/[0.02] text-zinc-400 opacity-50",
};

function optionState(q: ChoiceQuestion, index: number, picked: number | undefined): OptionState {
  if (picked === undefined) return "idle";
  if (index === q.correct_answer_index) return "correct";
  if (index === picked) return "wrong";
  return "dim";
}

const answerName = (q: ChoiceQuestion, index: number, trueFalse: boolean) =>
  trueFalse ? q.options[index] : LETTERS[index];

function OptionButton({
  index,
  label,
  state,
  trueFalse,
  disabled,
  reduceMotion,
  onPick,
}: {
  index: number;
  label: string;
  state: OptionState;
  trueFalse: boolean;
  disabled: boolean;
  reduceMotion: boolean;
  onPick: () => void;
}) {
  // A wrong pick shakes; the right answer pops. Skipped for users who prefer reduced motion.
  const feedback =
    reduceMotion || state === "idle" || state === "dim"
      ? undefined
      : state === "wrong"
        ? { x: [0, -10, 9, -6, 4, 0], transition: { duration: 0.45 } }
        : { scale: [1, 1.04, 1], transition: { duration: 0.4 } };

  const badge =
    state === "correct" ? (
      <Check className="h-5 w-5" strokeWidth={3} />
    ) : state === "wrong" ? (
      <X className="h-5 w-5" strokeWidth={3} />
    ) : trueFalse ? (
      index === 0 ? (
        <Check className="h-5 w-5" strokeWidth={2.5} />
      ) : (
        <X className="h-5 w-5" strokeWidth={2.5} />
      )
    ) : (
      LETTERS[index]
    );

  return (
    <motion.button
      type="button"
      onClick={onPick}
      disabled={disabled}
      aria-pressed={state === "correct" || state === "wrong" ? true : undefined}
      aria-keyshortcuts={String(index + 1)}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0, ...feedback }}
      transition={{ ...BOUNCY, delay: 0.08 + index * 0.05 }}
      whileHover={disabled ? undefined : { y: -3, scale: 1.015 }}
      whileTap={disabled ? undefined : { scale: 0.96 }}
      className={cn(
        "group flex min-h-[76px] w-full items-center gap-4 rounded-2xl border-2 px-4 py-3.5 text-left text-base font-medium outline-none backdrop-blur-sm transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-indigo-300 disabled:cursor-default sm:min-h-[88px] sm:text-lg",
        OPTION_STYLES[state],
        trueFalse && "justify-center text-center sm:min-h-[112px] sm:text-xl"
      )}
    >
      <span
        className={cn(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-mono text-sm font-bold ring-1 transition-colors",
          state === "correct"
            ? "bg-emerald-500 text-emerald-950 ring-emerald-300"
            : state === "wrong"
              ? "bg-rose-500 text-rose-950 ring-rose-300"
              : trueFalse
                ? index === 0
                  ? "bg-emerald-500/15 text-emerald-300 ring-emerald-400/30"
                  : "bg-rose-500/15 text-rose-300 ring-rose-400/30"
                : LETTER_TONES[index]
        )}
      >
        {badge}
      </span>
      <span className={cn("min-w-0 break-words", !trueFalse && "flex-1")}>
        <Md inline>{label}</Md>
      </span>
    </motion.button>
  );
}

function FeedbackPanel({
  tone,
  title,
  children,
}: {
  tone: "correct" | "wrong" | "info";
  title: ReactNode;
  children: ReactNode;
}) {
  const accent = {
    correct: "border-emerald-400/30 bg-emerald-500/[0.07] text-emerald-300",
    wrong: "border-rose-400/30 bg-rose-500/[0.07] text-rose-300",
    info: "border-indigo-400/30 bg-indigo-500/[0.07] text-indigo-300",
  }[tone];
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING, delay: 0.15 }}
      className={cn("rounded-2xl border px-5 py-4 backdrop-blur-sm", accent)}
      role="status"
    >
      <p className="mb-1.5 flex items-center gap-2 text-sm font-semibold">{title}</p>
      <div className={PROSE}>{children}</div>
    </motion.div>
  );
}

function ChoiceView({
  q,
  number,
  trueFalse,
  picked,
  reduceMotion,
  onPick,
}: {
  q: ChoiceQuestion;
  number: number;
  trueFalse: boolean;
  picked: number | undefined;
  reduceMotion: boolean;
  onPick: (index: number) => void;
}) {
  const answered = picked !== undefined;
  const correct = picked === q.correct_answer_index;

  return (
    <div className="space-y-5">
      <QuestionCard number={number} question={q.question} />
      <div
        role="group"
        aria-label={`Answers to question ${number}`}
        className={cn("grid gap-3", trueFalse ? "grid-cols-2" : "sm:grid-cols-2")}
      >
        {q.options.map((option, i) => (
          <OptionButton
            key={i}
            index={i}
            label={option}
            state={optionState(q, i, picked)}
            trueFalse={trueFalse}
            disabled={answered}
            reduceMotion={reduceMotion}
            onPick={() => onPick(i)}
          />
        ))}
      </div>
      {answered && (
        <FeedbackPanel
          tone={correct ? "correct" : "wrong"}
          title={
            correct ? (
              <>
                <Sparkles className="h-4 w-4" /> Correct!
              </>
            ) : (
              <>
                <Lightbulb className="h-4 w-4" /> Not quite. The answer is {answerName(q, q.correct_answer_index, trueFalse)}.
              </>
            )
          }
        >
          <Md>{q.explanation}</Md>
        </FeedbackPanel>
      )}
    </div>
  );
}

function EssayView({
  q,
  number,
  draft,
  revealed,
  onDraft,
  onReveal,
}: {
  q: EssayQuestion;
  number: number;
  draft: string;
  revealed: boolean;
  onDraft: (text: string) => void;
  onReveal: () => void;
}) {
  return (
    <div className="space-y-5">
      <QuestionCard number={number} question={q.question} />
      <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING, delay: 0.1 }}>
        <Textarea
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          readOnly={revealed}
          placeholder="Tulis jawabanmu di sini…"
          aria-label={`Answer to question ${number}`}
          className="min-h-[140px] rounded-2xl border-2 border-white/10 bg-white/[0.035] px-4 py-3 text-base text-zinc-100 backdrop-blur-sm placeholder:text-zinc-500 focus-visible:border-indigo-400/60 focus-visible:ring-0"
        />
      </motion.div>
      {!revealed ? (
        <GhostButton onClick={onReveal}>
          <Eye /> Lihat Jawaban Ideal
        </GhostButton>
      ) : (
        <div className="space-y-3">
          <FeedbackPanel
            tone="info"
            title={
              <>
                <Sparkles className="h-4 w-4" /> Jawaban ideal
              </>
            }
          >
            <Md>{q.ideal_answer}</Md>
          </FeedbackPanel>
          <FeedbackPanel
            tone="info"
            title={
              <>
                <Lightbulb className="h-4 w-4" /> Penjelasan
              </>
            }
          >
            <Md>{q.explanation}</Md>
          </FeedbackPanel>
        </div>
      )}
    </div>
  );
}

// --- Results -----------------------------------------------------------------------------------

const CONFETTI_COLORS = ["#818cf8", "#a78bfa", "#f472b6", "#34d399", "#fbbf24", "#38bdf8"];

/** A one-shot burst of falling paper strips, clipped to the results card. */
function Confetti() {
  const [pieces] = useState(() =>
    Array.from({ length: 56 }, (_, i) => ({
      id: i,
      left: Math.random() * 100,
      width: 6 + Math.random() * 6,
      height: 10 + Math.random() * 8,
      delay: Math.random() * 0.35,
      duration: 1.8 + Math.random() * 1.4,
      drift: (Math.random() - 0.5) * 160,
      spin: (Math.random() - 0.5) * 900,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    }))
  );
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]" aria-hidden>
      {pieces.map((p) => (
        <motion.span
          key={p.id}
          className="absolute -top-4 block rounded-[2px]"
          style={{ left: `${p.left}%`, width: p.width, height: p.height, backgroundColor: p.color }}
          initial={{ y: 0, x: 0, rotate: 0, opacity: 1 }}
          animate={{ y: 560, x: p.drift, rotate: p.spin, opacity: [1, 1, 0] }}
          transition={{ duration: p.duration, delay: p.delay, ease: [0.2, 0.6, 0.4, 1] }}
        />
      ))}
    </div>
  );
}

/** Counts up from 0 to `value`. */
function CountUp({ value, reduceMotion }: { value: number; reduceMotion: boolean }) {
  const mv = useMotionValue(reduceMotion ? value : 0);
  const rounded = useTransform(mv, (v) => Math.round(v));
  useEffect(() => {
    if (reduceMotion) return;
    const controls = animate(mv, value, { duration: 0.9, ease: "easeOut", delay: 0.25 });
    return () => controls.stop();
  }, [mv, value, reduceMotion]);
  return <motion.span>{rounded}</motion.span>;
}

function verdict(ratio: number): string {
  if (ratio === 1) return "Perfect score!";
  if (ratio >= 0.8) return "Great job!";
  if (ratio >= 0.6) return "Nice work!";
  if (ratio >= 0.4) return "Getting there. Keep practicing!";
  return "Keep practicing. You've got this!";
}

function Results({
  questions,
  type,
  answers,
  drafts,
  requested,
  reduceMotion,
  onRetry,
  onNewQuiz,
}: {
  questions: QuizQuestion[];
  type: QuizType;
  answers: Record<number, number>;
  drafts: Record<number, string>;
  requested: number;
  reduceMotion: boolean;
  onRetry: () => void;
  onNewQuiz: () => void;
}) {
  const essay = type === "essay";
  const trueFalse = type === "tf";
  const total = questions.length;
  const score = questions.filter((q, i) => !isEssay(q) && answers[i] === q.correct_answer_index).length;
  const ratio = total ? score / total : 0;
  const celebrate = !reduceMotion && (essay || ratio >= 0.6);

  return (
    <div className="space-y-5">
      <GlassCard className="overflow-hidden px-6 py-10 text-center sm:px-10 sm:py-14">
        {celebrate && <Confetti />}
        {/* Glow behind the score */}
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 h-56 w-56 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-indigo-500/40 via-violet-500/30 to-fuchsia-500/30 blur-3xl"
        />
        <div className="relative">
          <motion.div
            initial={{ scale: 0, rotate: -20 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={BOUNCY}
            className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300 to-orange-500 text-amber-950 shadow-lg shadow-orange-500/40"
          >
            <Trophy className="h-7 w-7" />
          </motion.div>
          <p className="font-mono text-xs font-medium uppercase tracking-[0.25em] text-zinc-400">
            {essay ? "Essay questions done" : "Your score"}
          </p>
          <motion.p
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ ...BOUNCY, delay: 0.1 }}
            className="mt-2 bg-gradient-to-br from-white via-indigo-100 to-fuchsia-300 bg-clip-text text-7xl font-black tabular-nums tracking-tight text-transparent drop-shadow-[0_0_28px_rgba(129,140,248,0.55)] sm:text-8xl"
          >
            <CountUp value={essay ? total : score} reduceMotion={reduceMotion} />
            {!essay && <span className="text-zinc-500/80">/{total}</span>}
          </motion.p>
          <motion.p
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...SPRING, delay: 0.5 }}
            className="mt-3 text-lg font-semibold text-zinc-100"
          >
            {essay ? "Compare your answers with the ideal ones anytime." : verdict(ratio)}
          </motion.p>
          {!essay && (
            <p className="mt-1 text-sm text-zinc-400">{Math.round(ratio * 100)}% accuracy</p>
          )}
          {total < requested && (
            <p className="mt-3 text-sm text-amber-300/90">
              Only {total} of {requested} questions could be generated from the matching documents.
            </p>
          )}
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <PrimaryButton onClick={onRetry}>
              <RotateCcw /> Coba Lagi
            </PrimaryButton>
            <GhostButton onClick={onNewQuiz}>
              <Plus /> New quiz
            </GhostButton>
          </div>
        </div>
      </GlassCard>

      <ol className="space-y-2">
        {questions.map((q, i) => {
          const correct = !isEssay(q) && answers[i] === q.correct_answer_index;
          return (
            <motion.li
              key={i}
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ ...SPRING, delay: 0.6 + i * 0.05 }}
              className="flex gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.025] px-4 py-3 text-sm backdrop-blur-sm"
            >
              <span
                className={cn(
                  "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg",
                  isEssay(q)
                    ? "bg-indigo-500/20 text-indigo-300"
                    : correct
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-rose-500/20 text-rose-300"
                )}
              >
                {isEssay(q) ? (
                  <PenLine className="h-3.5 w-3.5" />
                ) : correct ? (
                  <Check className="h-3.5 w-3.5" strokeWidth={3} />
                ) : (
                  <X className="h-3.5 w-3.5" strokeWidth={3} />
                )}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-zinc-200">
                  <span className="mr-1.5 tabular-nums text-zinc-500">{i + 1}.</span>
                  <Md inline>{q.question}</Md>
                </p>
                {isEssay(q) ? (
                  <p className="text-xs text-zinc-500">{drafts[i]?.trim() ? "Answer written" : "No answer written"}</p>
                ) : (
                  !correct && (
                    <p className="text-xs text-zinc-500">
                      Your answer: {answerName(q, answers[i], trueFalse)} · Correct:{" "}
                      {answerName(q, q.correct_answer_index, trueFalse)}
                    </p>
                  )
                )}
              </div>
            </motion.li>
          );
        })}
      </ol>
    </div>
  );
}

// --- Quiz --------------------------------------------------------------------------------------

/** Settings frozen when a quiz starts, so changing the selects mid-quiz does not affect later batches. */
interface Session {
  topic: string;
  type: QuizType;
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
  };
  const res = await fetch("/api/quiz", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const json = (await res.json().catch(() => null)) as
    | (Partial<QuizBatchResponse> & Partial<QuizErrorResponse>)
    | null;
  if (!res.ok || !json || !Array.isArray(json.questions)) {
    throw new BatchError(json?.error ?? `Request failed (${res.status})`, res.status);
  }
  return { startIndex, questions: json.questions, exhausted: json.exhausted === true };
}

// Groq's limit is per minute: back off longer on 429 than on a network blip.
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
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});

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
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    },
    []
  );

  function resetProgress() {
    setAnswers({});
    setDrafts({});
    setRevealed({});
  }

  async function generate(e: FormEvent) {
    e.preventDefault();
    const t = topic.trim();
    if (!t || starting) return;

    const next: Session = { topic: t, type, total: count };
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
  const answered = q ? (isEssay(q) ? revealed[current] === true : answers[current] !== undefined) : false;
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

  // Keyboard play: 1-4 / A-D to answer, Enter to continue. Ignored while typing (essay, topic).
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

  // Consecutive correct answers up to the current question (choice quizzes only).
  let streak = 0;
  for (let i = answers[current] !== undefined ? current : current - 1; i >= 0; i--) {
    const x = questionQueue[i];
    if (!x || isEssay(x) || answers[i] !== x.correct_answer_index) break;
    streak++;
  }
  const correctSoFar = questionQueue.filter((x, i) => !isEssay(x) && answers[i] === x.correct_answer_index).length;

  const screen = !session || !q ? "lobby" : showResults ? `results-${generation}` : `quiz-${generation}`;
  const keysHint = session?.type === "tf" ? "1–2" : "1–4";

  return (
    <div className="relative isolate">
      {/* Ambient glow behind the game area */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-16 left-1/2 -z-10 h-72 w-full max-w-xl -translate-x-1/2 rounded-full bg-gradient-to-r from-indigo-600/25 via-violet-600/20 to-fuchsia-600/20 blur-3xl"
      />

      <AnimatePresence mode="wait" initial={false}>
        {screen === "lobby" ? (
          <motion.section key="lobby" variants={SCREEN} initial="enter" animate="center" exit="exit">
            <GlassCard className="px-6 py-10 sm:px-10 sm:py-12">
              <div className="mx-auto max-w-xl text-center">
                <motion.div
                  initial={{ scale: 0, rotate: -15 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={BOUNCY}
                  className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 shadow-lg shadow-violet-500/40"
                >
                  <GraduationCap className="h-7 w-7 text-white" />
                </motion.div>
                <h2 className="mt-5 bg-gradient-to-br from-white to-indigo-200 bg-clip-text text-3xl font-bold tracking-tight text-transparent sm:text-4xl">
                  Quiz Mode
                </h2>
                <p className="mt-2 text-balance text-zinc-400">
                  Turn your documents into a quick game. Questions are written from what you ingested, {BATCH_SIZE} at
                  a time, while you play.
                </p>
              </div>

              <form onSubmit={generate} className="mx-auto mt-8 max-w-xl space-y-3">
                <Input
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g. Buatkan kuis tentang sejarah AI"
                  maxLength={MAX_TOPIC_CHARS}
                  disabled={starting}
                  aria-label="Quiz topic"
                  className="h-14 rounded-2xl border-2 border-white/10 bg-white/[0.04] px-5 text-base text-zinc-100 placeholder:text-zinc-500 focus-visible:border-indigo-400/60 focus-visible:ring-0 md:text-lg"
                />
                <div className="grid grid-cols-2 gap-3">
                  <Select
                    value={String(count)}
                    onValueChange={(v) => {
                      const n = Number(v);
                      if (isQuizCount(n)) setCount(n);
                    }}
                    disabled={starting}
                  >
                    <SelectTrigger
                      aria-label="Jumlah soal"
                      className="h-12 rounded-2xl border-2 border-white/10 bg-white/[0.04] px-4 text-sm"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {QUIZ_COUNTS.map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {n} soal
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={type}
                    onValueChange={(v) => {
                      if (isQuizType(v)) setType(v);
                    }}
                    disabled={starting}
                  >
                    <SelectTrigger
                      aria-label="Tipe kuis"
                      className="h-12 rounded-2xl border-2 border-white/10 bg-white/[0.04] px-4 text-sm"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(TYPE_LABELS) as QuizType[]).map((t) => (
                        <SelectItem key={t} value={t}>
                          {TYPE_LABELS[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <PrimaryButton type="submit" disabled={starting || !topic.trim()} className="h-14 w-full text-base">
                  {starting ? (
                    <>
                      <LoaderCircle className="animate-spin" /> Writing your first questions…
                    </>
                  ) : (
                    <>
                      <Sparkles /> Generate quiz
                    </>
                  )}
                </PrimaryButton>
                <AnimatePresence>
                  {error && (
                    <motion.p
                      role="alert"
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={SPRING}
                      className="flex items-start gap-2 rounded-2xl border border-rose-400/30 bg-rose-500/[0.07] px-4 py-3 text-sm text-rose-300"
                    >
                      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      {error}
                    </motion.p>
                  )}
                </AnimatePresence>
              </form>
            </GlassCard>
          </motion.section>
        ) : showResults && session ? (
          <motion.section key={screen} variants={SCREEN} initial="enter" animate="center" exit="exit">
            <Results
              questions={questionQueue}
              type={session.type}
              answers={answers}
              drafts={drafts}
              requested={session.total}
              reduceMotion={reduceMotion}
              onRetry={retry}
              onNewQuiz={newQuiz}
            />
          </motion.section>
        ) : session && q ? (
          <motion.section key={screen} variants={SCREEN} initial="enter" animate="center" exit="exit" className="space-y-5">
            {/* HUD: position, streak, score, gradient progress */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm" aria-live="polite">
                  <span className="font-semibold tabular-nums text-zinc-100">Question {current + 1}</span>{" "}
                  <span className="tabular-nums text-zinc-500">of {total}</span>
                </p>
                <div className="flex items-center gap-2">
                  {streak >= 2 && (
                    <motion.span
                      key={streak}
                      initial={{ scale: 1.5 }}
                      animate={{ scale: 1 }}
                      transition={BOUNCY}
                      title={`${streak} correct in a row`}
                      className="inline-flex items-center gap-1 rounded-full border border-orange-400/30 bg-orange-500/15 px-2.5 py-1 text-xs font-semibold tabular-nums text-orange-300"
                    >
                      <Flame className="h-3.5 w-3.5" /> {streak}
                    </motion.span>
                  )}
                  {session.type !== "essay" && (
                    <span
                      title="Correct answers"
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold tabular-nums text-emerald-300"
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={3} /> {correctSoFar}
                    </span>
                  )}
                  <span className="hidden rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-400 sm:inline">
                    {TYPE_LABELS[session.type]}
                  </span>
                  <motion.button
                    type="button"
                    onClick={newQuiz}
                    whileTap={{ scale: 0.9 }}
                    aria-label="Quit and start a new quiz"
                    title="New quiz"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
                  >
                    <X className="h-4 w-4" />
                  </motion.button>
                </div>
              </div>
              {/* Light layer: questions already in the buffer. Gradient: progress through the quiz. */}
              <div
                className="relative h-2.5 overflow-hidden rounded-full bg-white/[0.06] ring-1 ring-white/5"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={current + 1}
                aria-label="Quiz progress"
              >
                <motion.div
                  className="absolute inset-y-0 left-0 rounded-full bg-white/10"
                  initial={false}
                  animate={{ width: `${(questionQueue.length / total) * 100}%` }}
                  transition={SPRING}
                />
                <motion.div
                  className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500 shadow-[0_0_14px_rgba(217,70,239,0.55)]"
                  initial={false}
                  animate={{ width: `${((current + 1) / total) * 100}%` }}
                  transition={{ type: "spring", stiffness: 120, damping: 18 }}
                />
              </div>
              <p className="truncate text-xs text-zinc-500" title={session.topic}>
                {session.topic}
              </p>
            </div>

            {/* One question per screen; slides spring in from the right. */}
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={`q-${generation}-${current}`} variants={SLIDE} initial="enter" animate="center" exit="exit">
                {isEssay(q) ? (
                  <EssayView
                    q={q}
                    number={current + 1}
                    draft={drafts[current] ?? ""}
                    revealed={revealed[current] === true}
                    onDraft={(text) => setDrafts((prev) => ({ ...prev, [current]: text }))}
                    onReveal={() => setRevealed((prev) => ({ ...prev, [current]: true }))}
                  />
                ) : (
                  <ChoiceView
                    q={q}
                    number={current + 1}
                    trueFalse={session.type === "tf"}
                    picked={answers[current]}
                    reduceMotion={reduceMotion}
                    onPick={pick}
                  />
                )}
              </motion.div>
            </AnimatePresence>

            <div className="flex flex-col-reverse items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="min-h-5 text-sm">
                {exhausted && isLast ? (
                  <span className="text-amber-300/90">No more distinct questions in the documents. This is the last one.</span>
                ) : !answered ? (
                  <span className="text-zinc-500">
                    {isEssay(q) ? "Reveal the ideal answer to continue." : `Pick an answer, or press ${keysHint}.`}
                  </span>
                ) : (
                  <span className="hidden text-zinc-500 sm:inline">Press Enter to continue.</span>
                )}
              </p>
              {waitingForBatch && bgError && !fetchingMore ? (
                <PrimaryButton onClick={retryNow}>
                  <RotateCcw /> Retry loading
                </PrimaryButton>
              ) : (
                <PrimaryButton onClick={goNext} disabled={!answered || waitingForBatch}>
                  {waitingForBatch ? (
                    <>
                      <LoaderCircle className="animate-spin" /> Generating next question…
                    </>
                  ) : isLast ? (
                    <>
                      <Trophy /> See Results
                    </>
                  ) : (
                    <>
                      Next Question <ArrowRight />
                    </>
                  )}
                </PrimaryButton>
              )}
            </div>
          </motion.section>
        ) : null}
      </AnimatePresence>

      {/* Background-fetch status: a small corner pill that never blocks the current question. */}
      <AnimatePresence>
        {session && (fetchingMore || bgError) && (
          <motion.div
            key={fetchingMore ? "fetching" : "error"}
            initial={{ opacity: 0, y: 12, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.9 }}
            transition={SPRING}
            role="status"
            className={cn(
              "fixed bottom-4 right-4 z-50 flex max-w-xs items-center gap-2 rounded-full border px-3.5 py-2 text-xs shadow-xl backdrop-blur-xl",
              fetchingMore
                ? "border-white/10 bg-zinc-900/80 text-zinc-300"
                : bgError?.retrying
                  ? "border-amber-400/40 bg-zinc-900/85 text-amber-300"
                  : "border-rose-400/40 bg-zinc-900/85 text-rose-300"
            )}
          >
            {fetchingMore ? (
              <>
                <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-300" /> Fetching next batch…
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
                <button type="button" onClick={retryNow} className="shrink-0 font-semibold underline underline-offset-2">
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
