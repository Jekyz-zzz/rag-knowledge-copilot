"use client";

import { useState } from "react";

export default function Upload() {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [status, setStatus] = useState<{ kind: "ok" | "error"; message: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function ingest() {
    if (loading) return;
    setLoading(true);
    setStatus(null);

    try {
      const res = await fetch("/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, text }),
      });
      const data = (await res.json()) as { chunks?: number; error?: string };
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
      setStatus({ kind: "ok", message: `Ingested ${data.chunks} chunks` });
    } catch (err) {
      setStatus({ kind: "error", message: err instanceof Error ? err.message : "Something went wrong" });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Document title"
        className="w-full rounded border border-gray-300 p-3 text-sm focus:border-gray-500 focus:outline-none"
      />
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Paste document text here..."
        rows={14}
        className="w-full rounded border border-gray-300 p-3 font-mono text-sm focus:border-gray-500 focus:outline-none"
      />
      <button
        onClick={ingest}
        disabled={loading || !title.trim() || !text.trim()}
        className="rounded bg-gray-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {loading ? "Ingesting..." : "Ingest"}
      </button>

      {status && (
        <p className={`text-sm ${status.kind === "ok" ? "text-green-700" : "text-red-600"}`}>{status.message}</p>
      )}
    </div>
  );
}
