"use client";

import { useState } from "react";
import Chat from "@/components/Chat";
import Upload from "@/components/Upload";
import EvalDashboard from "@/components/EvalDashboard";

type Tab = "chat" | "ingest" | "eval";
const TABS: Tab[] = ["chat", "ingest", "eval"];

export default function Home() {
  const [tab, setTab] = useState<Tab>("chat");

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="mb-6 text-2xl font-semibold">RAG Knowledge Copilot</h1>

      <nav className="mb-6 flex gap-2 border-b border-gray-200">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium capitalize ${
              tab === t
                ? "border-gray-900 text-gray-900"
                : "border-transparent text-gray-500 hover:text-gray-700"
            }`}
          >
            {t}
          </button>
        ))}
      </nav>

      {tab === "chat" && <Chat />}
      {tab === "ingest" && <Upload />}
      {tab === "eval" && <EvalDashboard />}
    </main>
  );
}
