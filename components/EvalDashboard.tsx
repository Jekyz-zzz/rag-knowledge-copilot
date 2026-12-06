"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CAPTION, ErrorLine, OutlineAction, PageHeader, SectionHeading } from "@/components/editorial";
import { cn } from "@/lib/utils";
import { CAPACITY_MESSAGE } from "@/lib/errors";

interface EvalResult {
  question: string;
  answer: string;
  faithfulness: number;
  relevance: number;
  retrieval_count: number;
}

interface EvalResponse {
  summary: { faithfulness: number; relevance: number; n: number };
  results: EvalResult[];
}

// 3 decimals: with 2, an average like 0.996 would display as a misleading "1.00".
const fmt = (n: number) => n.toFixed(3);

function scoreColor(n: number): string {
  if (n >= 0.8) return "text-emerald-400";
  if (n >= 0.5) return "text-amber-400";
  return "text-rose-400";
}

const EASE = [0.22, 1, 0.36, 1] as const;

export default function EvalDashboard() {
  const [data, setData] = useState<EvalResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function run() {
    if (loading) return;
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/eval", { method: "POST" });
      const json = (await res.json().catch(() => null)) as (EvalResponse & { error?: string }) | null;
      if (!res.ok || !json) {
        const fallback = res.status === 429 || res.status >= 500 ? CAPACITY_MESSAGE : `Request failed (${res.status})`;
        throw new Error(json?.error ?? fallback);
      }
      setData(json);
    } catch (err) {
      // fetch() throws a TypeError ("Failed to fetch") when the server is down or drops the connection.
      setError(err instanceof TypeError || !(err instanceof Error) ? CAPACITY_MESSAGE : err.message);
    } finally {
      setLoading(false);
    }
  }

  const metrics = data
    ? [
        { label: "Faithfulness", value: fmt(data.summary.faithfulness), share: data.summary.faithfulness },
        { label: "Relevance", value: fmt(data.summary.relevance), share: data.summary.relevance },
        { label: "Questions", value: String(data.summary.n).padStart(2, "0"), share: null },
      ]
    : null;
  const head = cn(CAPTION, "h-10 px-0");

  return (
    <div className="space-y-12">
      <PageHeader
        section="Eval"
        detail="LLM judge"
        title="System Evaluation"
        description={
          <>
            Runs every question in <code className="font-mono text-xs text-zinc-300">scripts/eval-dataset.json</code>{" "}
            through retrieval and answering, then scores each answer for faithfulness and relevance.
          </>
        }
        action={
          <OutlineAction onClick={() => void run()} busy={loading} busyLabel="Running">
            Run evaluation
          </OutlineAction>
        }
      />

      {loading && (
        <p className="text-sm text-zinc-400">
          Retrieving, answering and judging each question. This can take up to a minute.
        </p>
      )}
      {error && !loading && <ErrorLine>{error}</ErrorLine>}

      {!data && !loading && !error && (
        <div className="border-b border-zinc-800 pb-12">
          <p className={cn(CAPTION, "mb-2")}>No run yet</p>
          <p className="font-serif text-xl text-zinc-200">Run the evaluation to see scores.</p>
          <p className="mt-1 text-sm text-zinc-500">Each score runs from 0 (worst) to 1 (best), as judged by the Groq model.</p>
        </div>
      )}

      {data && metrics && (
        <>
          {/* Swiss metrics: no boxes, a caption, a big serif number and a rule that fills to the score. */}
          <div className="grid gap-10 sm:grid-cols-3 sm:gap-12">
            {metrics.map((m, i) => (
              <motion.div
                key={m.label}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: i * 0.06, ease: EASE }}
              >
                <p className={cn(CAPTION, "mb-4")}>{m.label}</p>
                <p className="font-serif text-5xl tabular-nums tracking-tight text-zinc-50">{m.value}</p>
                <div className="relative mt-5 h-px bg-zinc-800">
                  {m.share !== null && (
                    <motion.div
                      className="absolute inset-y-0 left-0 bg-zinc-50"
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.round(Math.max(0, Math.min(1, m.share)) * 100)}%` }}
                      transition={{ duration: 0.5, delay: 0.1 + i * 0.06, ease: EASE }}
                    />
                  )}
                </div>
              </motion.div>
            ))}
          </div>

          <motion.section
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 0.2, ease: EASE }}
          >
            <SectionHeading title="Results per question" meta={String(data.results.length).padStart(2, "0")} />
            <Table>
              <TableHeader>
                <TableRow className="border-zinc-800 hover:bg-transparent">
                  <TableHead className={cn(head, "w-12")}>No.</TableHead>
                  <TableHead className={head}>Question</TableHead>
                  <TableHead className={cn(head, "w-32")}>Faithfulness</TableHead>
                  <TableHead className={cn(head, "w-32")}>Relevance</TableHead>
                  <TableHead className={cn(head, "w-24")}>Retrieved</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="[&_tr:last-child]:border-b">
                {data.results.map((r, i) => (
                  <TableRow key={i} className="border-zinc-800 hover:bg-zinc-900/40">
                    <TableCell className="px-0 py-4 align-top font-mono text-xs tabular-nums text-zinc-600">
                      {String(i + 1).padStart(2, "0")}
                    </TableCell>
                    <TableCell className="px-0 py-4 pr-6 align-top font-serif text-base leading-snug text-zinc-200">
                      {r.question}
                    </TableCell>
                    <TableCell className={cn("px-0 py-4 align-top font-mono text-sm tabular-nums", scoreColor(r.faithfulness))}>
                      {fmt(r.faithfulness)}
                    </TableCell>
                    <TableCell className={cn("px-0 py-4 align-top font-mono text-sm tabular-nums", scoreColor(r.relevance))}>
                      {fmt(r.relevance)}
                    </TableCell>
                    <TableCell className="px-0 py-4 align-top font-mono text-sm tabular-nums text-zinc-400">
                      {r.retrieval_count}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </motion.section>
        </>
      )}
    </div>
  );
}
