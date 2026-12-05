"use client";

import { useState } from "react";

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

const fmt = (n: number) => n.toFixed(2);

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
      <button
        onClick={run}
        disabled={loading}
        className="rounded bg-gray-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {loading ? "Running..." : "Run evaluation"}
      </button>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {data && (
        <>
          <div className="grid grid-cols-3 gap-4">
            <MetricCard label="Faithfulness" value={fmt(data.summary.faithfulness)} />
            <MetricCard label="Relevance" value={fmt(data.summary.relevance)} />
            <MetricCard label="n" value={String(data.summary.n)} />
          </div>

          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-gray-300 text-left">
                <th className="py-2 pr-4 font-medium">Question</th>
                <th className="py-2 pr-4 font-medium">Faithfulness</th>
                <th className="py-2 pr-4 font-medium">Relevance</th>
                <th className="py-2 font-medium">Retrieval count</th>
              </tr>
            </thead>
            <tbody>
              {data.results.map((r, i) => (
                <tr key={i} className="border-b border-gray-100 align-top">
                  <td className="py-2 pr-4">{r.question}</td>
                  <td className="py-2 pr-4 tabular-nums">{fmt(r.faithfulness)}</td>
                  <td className="py-2 pr-4 tabular-nums">{fmt(r.relevance)}</td>
                  <td className="py-2 tabular-nums">{r.retrieval_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-gray-200 p-4">
      <div className="text-xs uppercase tracking-wide text-gray-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}
