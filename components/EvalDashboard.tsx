"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { CircleAlert, FlaskConical, LoaderCircle, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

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
  return "text-red-400";
}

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
      const json = (await res.json()) as EvalResponse & { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card className="border-zinc-800 bg-zinc-900/50 shadow-none">
        <CardHeader className="flex flex-col gap-4 space-y-0 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 text-base">
              <FlaskConical className="h-4 w-4 text-indigo-400" /> Evaluation
            </CardTitle>
            <CardDescription>
              Runs every question in <code className="font-mono text-xs">scripts/eval-dataset.json</code> through the
              pipeline and scores it with an LLM judge.
            </CardDescription>
          </div>
          <Button onClick={run} disabled={loading} className="shrink-0 bg-indigo-500 text-white shadow-lg shadow-indigo-500/25 hover:bg-indigo-400">
            {loading ? <LoaderCircle className="animate-spin" /> : <Play />}
            {loading ? "Running…" : "Run evaluation"}
          </Button>
        </CardHeader>
        {(loading || error) && (
          <CardContent>
            {loading ? (
              <p className="text-sm text-muted-foreground">Retrieving, answering and judging each question. This can take up to a minute.</p>
            ) : (
              <p className="flex items-start gap-2 text-sm text-red-400">
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                {error}
              </p>
            )}
          </CardContent>
        )}
      </Card>

      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              { label: "Faithfulness", value: fmt(data.summary.faithfulness), color: scoreColor(data.summary.faithfulness) },
              { label: "Relevance", value: fmt(data.summary.relevance), color: scoreColor(data.summary.relevance) },
              { label: "Questions (n)", value: String(data.summary.n), color: "text-foreground" },
            ].map((m, i) => (
              <motion.div
                key={m.label}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: i * 0.08, ease: "easeOut" }}
              >
                <Card className="border-zinc-800 bg-zinc-900/50 shadow-none">
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs uppercase tracking-wider">{m.label}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <p className={`text-3xl font-semibold tabular-nums ${m.color}`}>{m.value}</p>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </div>

          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.25, ease: "easeOut" }}
          >
            <Card className="border-zinc-800 bg-zinc-900/50 shadow-none">
              <CardHeader>
                <CardTitle className="text-base">Results per question</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow className="border-zinc-800 hover:bg-transparent">
                      <TableHead>Question</TableHead>
                      <TableHead className="text-right">Faithfulness</TableHead>
                      <TableHead className="text-right">Relevance</TableHead>
                      <TableHead className="text-right">Retrieval count</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.results.map((r, i) => (
                      <TableRow key={i} className="border-zinc-800/70 hover:bg-zinc-800/30">
                        <TableCell className="max-w-md">{r.question}</TableCell>
                        <TableCell className={`text-right tabular-nums ${scoreColor(r.faithfulness)}`}>
                          {fmt(r.faithfulness)}
                        </TableCell>
                        <TableCell className={`text-right tabular-nums ${scoreColor(r.relevance)}`}>
                          {fmt(r.relevance)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{r.retrieval_count}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </motion.div>
        </>
      )}
    </div>
  );
}
