"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import {
  ArrowRight,
  CircleAlert,
  CircleCheck,
  CircleX,
  Eye,
  GraduationCap,
  LoaderCircle,
  PenLine,
  RotateCcw,
  Sparkles,
  Trophy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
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

// --- Markdown ----------------------------------------------------------------------------------

// Inline mode drops the <p> wrapper so questions and options sit on one line next to their controls.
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

// --- Question cards ----------------------------------------------------------------------------

function optionClass(q: ChoiceQuestion, index: number, picked: number | undefined): string {
  if (picked === undefined) return "border-zinc-800 hover:border-indigo-500/50 hover:bg-zinc-800/40 cursor-pointer";
  if (index === q.correct_answer_index) return "border-emerald-500/60 bg-emerald-500/10 text-emerald-200";
  if (index === picked) return "border-red-500/60 bg-red-500/10 text-red-200";
  return "border-zinc-800 opacity-60";
}

const answerName = (q: ChoiceQuestion, index: number, trueFalse: boolean) =>
  trueFalse ? q.options[index] : LETTERS[index];

function QuestionTitle({ question }: { question: string }) {
  return (
    <CardHeader className="pb-4">
      <CardTitle className="text-base font-medium leading-relaxed">
        <Md inline>{question}</Md>
      </CardTitle>
    </CardHeader>
  );
}

function ChoiceCard({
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
  const groupId = `quiz-q${number}`;

  return (
    <Card className="border-zinc-800 bg-zinc-900/50 shadow-none">
      <QuestionTitle question={q.question} />
      <CardContent className="space-y-4">
        <RadioGroup
          value={answered ? String(picked) : ""}
          onValueChange={(v) => onPick(Number(v))}
          disabled={answered}
          aria-label={`Question ${number}`}
          className={trueFalse ? "grid-cols-2" : undefined}
        >
          {q.options.map((option, i) => {
            const id = `${groupId}-o${i}`;
            return (
              <label
                key={i}
                htmlFor={id}
                className={cn(
                  "flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors",
                  optionClass(q, i, picked)
                )}
              >
                <RadioGroupItem
                  id={id}
                  value={String(i)}
                  className="border-zinc-600 text-indigo-400 disabled:opacity-100 [&_svg]:fill-current"
                />
                {!trueFalse && <span className="w-4 shrink-0 font-mono text-xs text-zinc-500">{LETTERS[i]}</span>}
                <span className="min-w-0 flex-1 break-words">
                  <Md inline>{option}</Md>
                </span>
                {answered && i === q.correct_answer_index && <CircleCheck className="h-4 w-4 shrink-0 text-emerald-400" />}
                {answered && i === picked && !correct && <CircleX className="h-4 w-4 shrink-0 text-red-400" />}
              </label>
            );
          })}
        </RadioGroup>

        {answered && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className={cn(
              "rounded-lg border px-3 py-2.5 text-sm",
              correct ? "border-emerald-500/30 bg-emerald-500/5" : "border-red-500/30 bg-red-500/5"
            )}
          >
            <p className={cn("mb-1 font-medium", correct ? "text-emerald-400" : "text-red-400")}>
              {correct ? "Correct!" : `Incorrect. The answer is ${answerName(q, q.correct_answer_index, trueFalse)}.`}
            </p>
            <div className={PROSE}>
              <Md>{q.explanation}</Md>
            </div>
          </motion.div>
        )}
      </CardContent>
    </Card>
  );
}

function EssayCard({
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
    <Card className="border-zinc-800 bg-zinc-900/50 shadow-none">
      <QuestionTitle question={q.question} />
      <CardContent className="space-y-3">
        <Textarea
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          readOnly={revealed}
          placeholder="Tulis jawabanmu di sini…"
          aria-label={`Answer to question ${number}`}
          className="min-h-[96px] border-zinc-800 bg-zinc-950/60 text-sm"
        />
        {!revealed ? (
          <Button
            type="button"
            variant="outline"
            onClick={onReveal}
            className="border-zinc-700 bg-transparent hover:bg-zinc-800"
          >
            <Eye /> Lihat Jawaban Ideal
          </Button>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="space-y-3 rounded-lg border border-indigo-500/30 bg-indigo-500/5 px-3 py-2.5 text-sm"
          >
            <div>
              <p className="mb-1 font-medium text-indigo-300">Jawaban ideal</p>
              <div className={PROSE}>
                <Md>{q.ideal_answer}</Md>
              </div>
            </div>
            <div>
              <p className="mb-1 font-medium text-indigo-300">Penjelasan</p>
              <div className={PROSE}>
                <Md>{q.explanation}</Md>
              </div>
            </div>
          </motion.div>
        )}
      </CardContent>
    </Card>
  );
}

// --- Results -----------------------------------------------------------------------------------

function Results({
  questions,
  type,
  answers,
  drafts,
  requested,
  onRetry,
}: {
  questions: QuizQuestion[];
  type: QuizType;
  answers: Record<number, number>;
  drafts: Record<number, string>;
  requested: number;
  onRetry: () => void;
}) {
  const score = questions.filter((q, i) => !isEssay(q) && answers[i] === q.correct_answer_index).length;
  const trueFalse = type === "tf";

  return (
    <Card className="border-zinc-800 bg-zinc-900/50 shadow-none">
      <CardHeader className="pb-4">
        <CardDescription className="flex items-center gap-2 text-xs uppercase tracking-wider">
          <Trophy className="h-3.5 w-3.5 text-indigo-400" /> Results
        </CardDescription>
        <CardTitle className="text-3xl font-semibold tabular-nums">
          {type === "essay" ? (
            <span className="text-xl">{questions.length} essay questions reviewed</span>
          ) : (
            <>
              {score} <span className="text-zinc-500">/ {questions.length}</span>
            </>
          )}
        </CardTitle>
        {questions.length < requested && (
          <p className="text-sm text-amber-400/90">
            Only {questions.length} of {requested} questions could be generated from the matching documents.
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <ol className="space-y-2">
          {questions.map((q, i) => {
            const correct = !isEssay(q) && answers[i] === q.correct_answer_index;
            return (
              <li key={i} className="flex gap-3 rounded-lg border border-zinc-800 px-3 py-2.5 text-sm">
                {isEssay(q) ? (
                  <PenLine className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
                ) : correct ? (
                  <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                ) : (
                  <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                )}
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
              </li>
            );
          })}
        </ol>
        <Button variant="outline" onClick={onRetry} className="border-zinc-700 bg-transparent hover:bg-zinc-800">
          <RotateCcw /> Coba Lagi
        </Button>
      </CardContent>
    </Card>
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

const SLIDE = {
  initial: { opacity: 0, x: 24 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -24 },
  transition: { duration: 0.22, ease: "easeOut" },
} as const;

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

  const slideKey = showResults ? `results-${generation}` : `q-${generation}-${current}`;

  return (
    <div className="space-y-6">
      <Card className="border-zinc-800 bg-zinc-900/50 shadow-none">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <GraduationCap className="h-4 w-4 text-indigo-400" /> Quiz Mode
          </CardTitle>
          <CardDescription>
            Generates questions from your ingested documents in batches of {BATCH_SIZE}, fetching the next batch while
            you answer. Multiple-choice and true/false answers are checked right away; essay answers are compared with
            an ideal answer.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form onSubmit={generate} className="flex flex-col gap-2 md:flex-row">
            <Input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Buatkan kuis tentang sejarah AI"
              maxLength={MAX_TOPIC_CHARS}
              disabled={starting}
              aria-label="Quiz topic"
              className="border-zinc-800 bg-zinc-950/60 md:flex-1"
            />
            <div className="flex gap-2">
              <Select
                value={String(count)}
                onValueChange={(v) => {
                  const n = Number(v);
                  if (isQuizCount(n)) setCount(n);
                }}
                disabled={starting}
              >
                <SelectTrigger aria-label="Jumlah soal" className="w-[104px] border-zinc-800 bg-zinc-950/60">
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
                  className="flex-1 border-zinc-800 bg-zinc-950/60 md:w-[148px] md:flex-none"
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
            <Button
              type="submit"
              disabled={starting || !topic.trim()}
              className="shrink-0 bg-indigo-500 text-white shadow-lg shadow-indigo-500/25 hover:bg-indigo-400"
            >
              {starting ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
              {starting ? "Generating…" : "Generate quiz"}
            </Button>
          </form>
          {starting && (
            <p className="text-sm text-muted-foreground">
              Retrieving relevant chunks and writing the first {Math.min(BATCH_SIZE, count)} questions…
            </p>
          )}
          {error && (
            <p role="alert" className="flex items-start gap-2 text-sm text-red-400">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </p>
          )}
        </CardContent>
      </Card>

      {session && q && (
        <div className="space-y-4">
          {!showResults && (
            <div className="space-y-2" aria-live="polite">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>
                  Question <span className="tabular-nums text-zinc-200">{current + 1}</span> of{" "}
                  <span className="tabular-nums">{total}</span>
                </span>
                <span>{TYPE_LABELS[session.type]}</span>
              </div>
              {/* Light bar: questions loaded into the buffer. Solid bar: the current question. */}
              <div className="relative h-1.5 overflow-hidden rounded-full bg-zinc-800">
                <motion.div
                  className="absolute inset-y-0 left-0 rounded-full bg-indigo-500/25"
                  initial={false}
                  animate={{ width: `${(questionQueue.length / total) * 100}%` }}
                  transition={{ duration: 0.35, ease: "easeOut" }}
                />
                <motion.div
                  className="absolute inset-y-0 left-0 rounded-full bg-indigo-500"
                  initial={false}
                  animate={{ width: `${((current + 1) / total) * 100}%` }}
                  transition={{ duration: 0.35, ease: "easeOut" }}
                />
              </div>
            </div>
          )}

          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={slideKey} {...SLIDE}>
              {showResults ? (
                <Results
                  questions={questionQueue}
                  type={session.type}
                  answers={answers}
                  drafts={drafts}
                  requested={session.total}
                  onRetry={retry}
                />
              ) : isEssay(q) ? (
                <EssayCard
                  q={q}
                  number={current + 1}
                  draft={drafts[current] ?? ""}
                  revealed={revealed[current] === true}
                  onDraft={(text) => setDrafts((prev) => ({ ...prev, [current]: text }))}
                  onReveal={() => setRevealed((prev) => ({ ...prev, [current]: true }))}
                />
              ) : (
                <ChoiceCard
                  q={q}
                  number={current + 1}
                  trueFalse={session.type === "tf"}
                  picked={answers[current]}
                  onPick={(index) => setAnswers((prev) => (current in prev ? prev : { ...prev, [current]: index }))}
                />
              )}
            </motion.div>
          </AnimatePresence>

          {!showResults && (
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-h-5 text-sm">
                {exhausted && isLast ? (
                  <p className="text-amber-400/90">
                    No more distinct questions in the matching documents. This is the last one.
                  </p>
                ) : !answered ? (
                  <p className="text-zinc-500">
                    {isEssay(q) ? "Reveal the ideal answer to continue." : "Pick an answer to continue."}
                  </p>
                ) : null}
              </div>
              {waitingForBatch && bgError && !fetchingMore ? (
                <Button
                  onClick={retryNow}
                  className="shrink-0 bg-indigo-500 text-white shadow-lg shadow-indigo-500/25 hover:bg-indigo-400"
                >
                  <RotateCcw /> Retry loading
                </Button>
              ) : (
                <Button
                  onClick={goNext}
                  disabled={!answered || waitingForBatch}
                  className="shrink-0 bg-indigo-500 text-white shadow-lg shadow-indigo-500/25 hover:bg-indigo-400"
                >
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
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Background-fetch status: a small corner pill that never blocks the current question. */}
      <AnimatePresence>
        {session && (fetchingMore || bgError) && (
          <motion.div
            key={fetchingMore ? "fetching" : "error"}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            role="status"
            className={cn(
              "fixed bottom-4 right-4 z-50 flex max-w-xs items-center gap-2 rounded-full border px-3 py-1.5 text-xs shadow-lg backdrop-blur",
              fetchingMore
                ? "border-zinc-700 bg-zinc-900/90 text-zinc-300"
                : bgError?.retrying
                  ? "border-amber-500/40 bg-zinc-900/90 text-amber-300"
                  : "border-red-500/40 bg-zinc-900/90 text-red-300"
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
                <button type="button" onClick={retryNow} className="shrink-0 font-medium underline underline-offset-2">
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
