"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { CircleAlert, CircleCheck, CircleX, GraduationCap, LoaderCircle, RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import { MAX_TOPIC_CHARS, type QuizResponse, type QuizQuestion } from "@/lib/quiz";

const LETTERS = ["A", "B", "C", "D"];

function optionClass(q: QuizQuestion, index: number, picked: number | undefined): string {
  if (picked === undefined) return "border-zinc-800 hover:border-indigo-500/50 hover:bg-zinc-800/40 cursor-pointer";
  if (index === q.correct_answer_index) return "border-emerald-500/60 bg-emerald-500/10 text-emerald-200";
  if (index === picked) return "border-red-500/60 bg-red-500/10 text-red-200";
  return "border-zinc-800 opacity-60";
}

function QuestionCard({
  q,
  number,
  picked,
  onPick,
}: {
  q: QuizQuestion;
  number: number;
  picked: number | undefined;
  onPick: (index: number) => void;
}) {
  const answered = picked !== undefined;
  const correct = picked === q.correct_answer_index;
  const groupId = `quiz-q${number}`;

  return (
    <Card className="border-zinc-800 bg-zinc-900/50 shadow-none">
      <CardHeader className="pb-4">
        <CardDescription className="text-xs uppercase tracking-wider">Question {number}</CardDescription>
        <CardTitle className="text-base font-medium leading-relaxed">{q.question}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <RadioGroup
          value={answered ? String(picked) : ""}
          onValueChange={(v) => onPick(Number(v))}
          disabled={answered}
          aria-label={`Question ${number}`}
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
                <span className="w-4 shrink-0 font-mono text-xs text-zinc-500">{LETTERS[i]}</span>
                <span className="flex-1">{option}</span>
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
              {correct ? "Correct!" : `Incorrect. The answer is ${LETTERS[q.correct_answer_index]}.`}
            </p>
            <p className="leading-relaxed text-zinc-300">{q.explanation}</p>
          </motion.div>
        )}
      </CardContent>
    </Card>
  );
}

export default function Quiz() {
  const [topic, setTopic] = useState("");
  const [quiz, setQuiz] = useState<QuizResponse | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Radix Tabs unmount inactive tabs: drop an in-flight request when the user leaves.
  useEffect(() => () => abortRef.current?.abort(), []);

  async function generate(e: FormEvent) {
    e.preventDefault();
    const t = topic.trim();
    if (!t || loading) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    setQuiz(null);
    setAnswers({});

    try {
      const res = await fetch("/api/quiz", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: t }),
        signal: controller.signal,
      });
      const json = (await res.json().catch(() => ({}))) as Partial<QuizResponse> & { error?: string };
      if (!res.ok || !json.questions) throw new Error(json.error ?? `Request failed (${res.status})`);
      setQuiz({ topic: json.topic ?? t, questions: json.questions });
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }

  const answeredCount = Object.keys(answers).length;
  const score = quiz ? quiz.questions.filter((q, i) => answers[i] === q.correct_answer_index).length : 0;
  const finished = quiz !== null && answeredCount === quiz.questions.length;

  return (
    <div className="space-y-6">
      <Card className="border-zinc-800 bg-zinc-900/50 shadow-none">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <GraduationCap className="h-4 w-4 text-indigo-400" /> Quiz Mode
          </CardTitle>
          <CardDescription>
            Generates 3 multiple-choice questions from your ingested documents. Pick an answer to check it right away.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form onSubmit={generate} className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Buatkan kuis tentang sejarah AI"
              maxLength={MAX_TOPIC_CHARS}
              disabled={loading}
              aria-label="Quiz topic"
              className="border-zinc-800 bg-zinc-950/60"
            />
            <Button
              type="submit"
              disabled={loading || !topic.trim()}
              className="shrink-0 bg-indigo-500 text-white shadow-lg shadow-indigo-500/25 hover:bg-indigo-400"
            >
              {loading ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
              {loading ? "Generating…" : "Generate quiz"}
            </Button>
          </form>
          {loading && (
            <p className="text-sm text-muted-foreground">Retrieving relevant chunks and writing questions…</p>
          )}
          {error && (
            <p role="alert" className="flex items-start gap-2 text-sm text-red-400">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </p>
          )}
        </CardContent>
      </Card>

      {quiz && (
        <>
          {quiz.questions.map((q, i) => (
            <motion.div
              key={`${quiz.topic}-${i}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: i * 0.08, ease: "easeOut" }}
            >
              <QuestionCard
                q={q}
                number={i + 1}
                picked={answers[i]}
                onPick={(index) => setAnswers((prev) => (i in prev ? prev : { ...prev, [i]: index }))}
              />
            </motion.div>
          ))}

          <Card className="border-zinc-800 bg-zinc-900/50 shadow-none">
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-zinc-400" aria-live="polite">
                {finished ? (
                  <>
                    Score:{" "}
                    <span className="font-semibold tabular-nums text-zinc-100">
                      {score} / {quiz.questions.length}
                    </span>
                  </>
                ) : (
                  `${answeredCount} of ${quiz.questions.length} answered`
                )}
              </p>
              <Button
                variant="outline"
                onClick={() => setAnswers({})}
                disabled={answeredCount === 0}
                className="border-zinc-700 bg-transparent hover:bg-zinc-800"
              >
                <RotateCcw /> Coba Lagi
              </Button>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
