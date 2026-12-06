"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import {
  ArrowUp,
  BookOpen,
  Check,
  Brain,
  CircleAlert,
  Code,
  Copy,
  Layers,
  LoaderCircle,
  RotateCcw,
  Sparkles,
  Square,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { parseChatStream, type Source } from "@/lib/sources";
import { normalizeMath } from "@/lib/markdown";
import { MAX_HISTORY_MESSAGES, type ChatMessage } from "@/lib/history";

// Short chip label, full question sent on click.
const SUGGESTED_PROMPTS: { icon: LucideIcon; label: string; prompt: string }[] = [
  { icon: Code, label: "Primary language", prompt: "What is the candidate's primary programming language?" },
  { icon: Brain, label: "LLM experience", prompt: "Summarize their experience with LLMs." },
  { icon: Layers, label: "ML frameworks", prompt: "Which ML frameworks does the candidate use?" },
];

// One question + its streamed answer. Finished turns are also sent back to /api/chat as history.
interface Turn {
  id: number;
  question: string;
  raw: string;
  // "stopped" = aborted by the user (isAborted); the partial answer is kept.
  status: "streaming" | "done" | "stopped" | "error";
  error?: string;
}

const ease = [0.22, 1, 0.36, 1] as const;

export default function Chat() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [input, setInput] = useState("");
  const nextId = useRef(1);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const prevTurnCount = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // Leaving the Chat tab unmounts this component: stop any in-flight stream with it.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Derived, not stored, so it can never disagree with the turns themselves.
  const isStreaming = turns.some((t) => t.status === "streaming");
  const activeTurn = turns.find((t) => t.id === activeId) ?? null;
  const activeSources = activeTurn ? parseChatStream(activeTurn.raw).sources : null;

  // Keep the newest message in view: smooth for a new turn, instant while tokens stream in.
  useEffect(() => {
    const isNewTurn = turns.length !== prevTurnCount.current;
    prevTurnCount.current = turns.length;
    endRef.current?.scrollIntoView({ block: "end", behavior: isNewTurn ? "smooth" : "auto" });
  }, [turns]);

  function resizeInput() {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }

  async function ask(text: string) {
    const question = text.trim();
    if (!question || isStreaming) return;

    // Snapshot of the conversation before this question: finished or stopped turns with some answer text
    // (failed ones are skipped),
    // with the answer text stripped of the sources trailer.
    const history: ChatMessage[] = turns
      .filter((t) => (t.status === "done" || t.status === "stopped") && parseChatStream(t.raw).answer.trim() !== "")
      .flatMap((t): ChatMessage[] => [
        { role: "user", content: t.question },
        { role: "assistant", content: parseChatStream(t.raw).answer },
      ])
      .slice(-MAX_HISTORY_MESSAGES);

    const id = nextId.current++;
    const update = (patch: (t: Turn) => Partial<Turn>) =>
      setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch(t) } : t)));

    setTurns((ts) => [...ts, { id, question, raw: "", status: "streaming" }]);
    setActiveId(id);
    setHighlight(null);
    setInput("");
    requestAnimationFrame(resizeInput);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? `Request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const delta = decoder.decode(value, { stream: true });
        update((t) => ({ raw: t.raw + delta }));
      }
      const tail = decoder.decode();
      update((t) => ({ raw: t.raw + tail, status: "done" }));
    } catch (err) {
      if (controller.signal.aborted) {
        // Stopped by the user: keep whatever streamed in so far, no error banner.
        update(() => ({ status: "stopped" }));
      } else {
        update(() => ({ status: "error", error: err instanceof Error ? err.message : "Something went wrong" }));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  // Clears the thread, which also clears the history sent with the next question.
  function newChat() {
    if (isStreaming) return;
    setTurns([]);
    setActiveId(null);
    setHighlight(null);
    inputRef.current?.focus();
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(input);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void ask(input);
    }
  }

  function focusSource(turnId: number, n: number) {
    setActiveId(turnId);
    setHighlight(n);
    // Wait for the sidebar to render the selected turn's sources before scrolling.
    setTimeout(() => {
      document.getElementById(`source-${n}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 60);
  }

  return (
    <div className="flex flex-col lg:h-[calc(100dvh-3.5rem)] lg:flex-row">
      {/* ── Conversation: full height, no card, blends into the page ── */}
      <section className="relative flex h-[calc(100dvh-3.5rem)] min-w-0 shrink-0 flex-col lg:h-full lg:flex-1 lg:shrink">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(99,102,241,0.10),transparent)]"
        />

        <AnimatePresence mode="wait" initial={false}>
          {turns.length === 0 ? (
            <motion.div
              key="empty"
              exit={{ opacity: 0, y: -12, transition: { duration: 0.2 } }}
              className="relative flex min-h-0 flex-1 items-center justify-center px-4"
            >
              <EmptyState onPick={(p) => void ask(p)} />
            </motion.div>
          ) : (
            <motion.div
              key="thread"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="relative flex min-h-0 flex-1 flex-col"
            >
              <ScrollArea className="min-h-0 flex-1">
                <div className="mx-auto max-w-3xl space-y-8 px-4 pb-12 pt-8 sm:px-6">
                  {turns.map((turn) => (
                    <TurnView
                      key={turn.id}
                      turn={turn}
                      active={turn.id === activeId}
                      onSelect={() => setActiveId(turn.id)}
                      onCite={(n) => focusSource(turn.id, n)}
                      onHoverCite={(n) => turn.id === activeId && setHighlight(n)}
                    />
                  ))}
                  <div ref={endRef} />
                </div>
              </ScrollArea>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── Bottom bar: pinned to the chat column, faded edge above it ── */}
        <div className="relative z-10 shrink-0 px-4 pb-4 sm:px-6">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 -top-12 h-12 bg-gradient-to-t from-zinc-950 to-transparent"
          />
          <form onSubmit={onSubmit} className="mx-auto w-full max-w-3xl">
            <div
              className={cn(
                "relative rounded-2xl border border-zinc-800 bg-zinc-900 shadow-xl shadow-black/40 transition-all duration-200",
                "focus-within:border-zinc-600 focus-within:ring-4 focus-within:ring-indigo-500/15"
              )}
            >
              <Textarea
                ref={inputRef}
                value={input}
                rows={1}
                onChange={(e) => {
                  setInput(e.target.value);
                  resizeInput();
                }}
                onKeyDown={onKeyDown}
                placeholder="Ask anything about your documents…"
                className="max-h-[200px] min-h-[60px] resize-none border-0 bg-transparent py-[18px] pl-5 pr-16 text-[15px] leading-6 text-zinc-100 shadow-none placeholder:text-zinc-500 focus-visible:ring-0 md:text-[15px]"
              />
              {isStreaming ? (
                <Button
                  key="stop"
                  type="button"
                  size="icon"
                  onClick={stop}
                  aria-label="Stop generating"
                  title="Stop generating"
                  className="absolute bottom-3 right-3 h-9 w-9 rounded-xl bg-zinc-100 text-zinc-900 shadow-lg shadow-black/30 transition hover:bg-white"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </Button>
              ) : (
                <Button
                  key="send"
                  type="submit"
                  size="icon"
                  aria-label="Send"
                  title="Send"
                  disabled={!input.trim()}
                  className={cn(
                    "absolute bottom-3 right-3 h-9 w-9 rounded-xl bg-indigo-500 text-white shadow-lg shadow-indigo-500/25 transition hover:bg-indigo-400",
                    "disabled:bg-zinc-800 disabled:text-zinc-500 disabled:opacity-100 disabled:shadow-none"
                  )}
                >
                  <ArrowUp />
                </Button>
              )}
            </div>
          </form>
          <div className="flex items-center justify-center gap-2 pt-2 text-[11px] text-zinc-600">
            <span className="hidden sm:inline">
              Answers come only from your ingested documents · Enter to send, Shift + Enter for a new line
            </span>
            {turns.length > 0 && (
              <>
                <span aria-hidden className="hidden sm:inline">
                  ·
                </span>
                <button
                  type="button"
                  onClick={newChat}
                  disabled={isStreaming}
                  className="inline-flex items-center gap-1 rounded text-zinc-500 transition-colors hover:text-zinc-200 disabled:pointer-events-none disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  New chat
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* ── Sources sidebar: solid panel with a hairline divider ── */}
      <aside className="flex shrink-0 flex-col border-t border-zinc-800 bg-zinc-900/40 lg:h-full lg:w-[360px] lg:border-l lg:border-t-0 xl:w-[400px]">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-800 px-5">
          <h2 className="flex items-center gap-2 text-sm font-medium text-zinc-200">
            <BookOpen className="h-4 w-4 text-indigo-400" /> Sources
          </h2>
          {activeSources && activeSources.length > 0 && (
            <span className="rounded-full border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] tabular-nums text-zinc-300">
              {activeSources.length} chunk{activeSources.length > 1 ? "s" : ""}
            </span>
          )}
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-5">
            <SourcesList
              key={activeId ?? "none"}
              sources={activeSources}
              pending={activeTurn?.status === "streaming"}
              failed={activeTurn?.status === "error"}
              highlight={highlight}
            />
          </div>
        </ScrollArea>
      </aside>
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────── */

function EmptyState({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, ease }}
      className="w-full max-w-2xl text-center"
    >
      <div className="mx-auto mb-6 flex h-12 w-12 items-center justify-center rounded-2xl border border-zinc-800 bg-gradient-to-br from-indigo-500/25 to-zinc-900 shadow-[0_0_40px_-12px_rgba(99,102,241,0.8)]">
        <Sparkles className="h-5 w-5 text-indigo-300" />
      </div>
      <h2 className="text-3xl font-semibold tracking-tight text-zinc-50 sm:text-4xl">What do you want to know?</h2>
      <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-zinc-400">
        Ask anything about your ingested documents. Every answer is grounded in them and cites its sources.
      </p>
      <div className="mt-8 flex flex-row flex-wrap justify-center gap-2">
        {SUGGESTED_PROMPTS.map(({ icon: Icon, label, prompt }, i) => (
          <motion.button
            key={label}
            type="button"
            title={prompt}
            onClick={() => onPick(prompt)}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.15 + i * 0.07, ease }}
            className="group inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-sm text-zinc-400 transition-colors duration-200 hover:border-zinc-700 hover:bg-zinc-800/80 hover:text-zinc-100"
          >
            <Icon className="h-3.5 w-3.5 text-zinc-500 transition-colors group-hover:text-indigo-400" />
            {label}
          </motion.button>
        ))}
      </div>
    </motion.div>
  );
}

function TurnView({
  turn,
  active,
  onSelect,
  onCite,
  onHoverCite,
}: {
  turn: Turn;
  active: boolean;
  onSelect: () => void;
  onCite: (n: number) => void;
  onHoverCite: (n: number | null) => void;
}) {
  const { answer, sources } = parseChatStream(turn.raw);
  const streaming = turn.status === "streaming";
  const stopped = turn.status === "stopped";
  const hasSources = sources !== null && sources.length > 0;

  return (
    <div className="space-y-5">
      {/* User bubble */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease }}
        className="flex justify-end"
      >
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-zinc-800 px-4 py-2.5 text-[15px] leading-6 text-zinc-100">
          {turn.question}
        </div>
      </motion.div>

      {/* Assistant message */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, delay: 0.08, ease }}
        className="flex gap-3.5"
      >
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-gradient-to-br from-indigo-500/30 to-zinc-900">
          <Sparkles className="h-3.5 w-3.5 text-indigo-300" />
        </div>

        <div className="min-w-0 flex-1 pt-0.5">
          {turn.status === "error" ? (
            <p className="flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-300">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="break-words">{turn.error}</span>
            </p>
          ) : answer ? (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.4 }}
              className={cn(
                "prose prose-invert prose-sm max-w-none break-words text-zinc-200",
                "prose-headings:text-zinc-50 prose-strong:text-zinc-50",
                "prose-a:text-indigo-400 prose-a:no-underline hover:prose-a:underline",
                "prose-code:rounded prose-code:bg-zinc-800 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-normal prose-code:text-zinc-100 prose-code:before:content-none prose-code:after:content-none",
                "prose-pre:border prose-pre:border-zinc-800 prose-pre:bg-zinc-900",
                "prose-th:text-zinc-100 prose-td:border-zinc-800 prose-thead:border-zinc-700 prose-hr:border-zinc-800",
                streaming && sources === null && "streaming-cursor"
              )}
            >
              <CitationContext.Provider value={{ onCite, onHoverCite }}>
                <ReactMarkdown
                  remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
                  rehypePlugins={[rehypeKatex]}
                  components={markdownComponents}
                >
                  {linkCitations(normalizeMath(answer))}
                </ReactMarkdown>
              </CitationContext.Provider>
            </motion.div>
          ) : stopped ? (
            <p className="pt-0.5 text-sm italic text-zinc-500">Stopped before an answer was generated.</p>
          ) : (
            <p className="flex items-center gap-2 pt-0.5 text-sm text-zinc-500">
              <LoaderCircle className="h-4 w-4 animate-spin text-indigo-400" />
              <span className="animate-pulse">Searching your documents…</span>
            </p>
          )}

          {/* Action row: appears once the answer has stopped changing. */}
          {!streaming && turn.status !== "error" && (answer || hasSources) && (
            <motion.div
              initial={{ opacity: 0, y: 2 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="mt-3 flex flex-wrap items-center gap-1.5"
            >
              {hasSources && (
                <button
                  type="button"
                  onClick={onSelect}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors",
                    active
                      ? "border-indigo-500/30 bg-indigo-500/10 text-indigo-300"
                      : "border-zinc-800 text-zinc-500 hover:border-zinc-700 hover:text-zinc-200"
                  )}
                >
                  <BookOpen className="h-3 w-3" />
                  {active ? "Showing" : "Show"} {sources.length} source{sources.length > 1 ? "s" : ""}
                </button>
              )}
              {answer && <CopyButton text={answer} />}
              {stopped && answer && (
                <span className="inline-flex items-center gap-1 pl-1 text-xs text-zinc-500">
                  <Square className="h-2.5 w-2.5 fill-current" /> Stopped
                </span>
              )}
            </motion.div>
          )}
        </div>
      </motion.div>
    </div>
  );
}

/* ── Copy answer ───────────────────────────────────────────────────── */

// Copies the answer as Markdown, with gpt-oss "【n†…】" citations normalized to "[n]".
function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function copy() {
    const plain = text.replace(/【(\d+)[^】]*】/g, "[$1]").replace(/ /g, " ").trim();
    try {
      await navigator.clipboard.writeText(plain);
      setState("copied");
    } catch {
      setState("failed"); // e.g. clipboard permission denied or insecure (non-https) origin
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  }

  const copied = state === "copied";
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={copy}
      aria-label={copied ? "Copied" : "Copy answer"}
      title="Copy answer"
      className={cn(
        "h-7 gap-1.5 rounded-md px-2 text-xs font-normal transition-all duration-200",
        copied
          ? "bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/15 hover:text-emerald-300"
          : state === "failed"
            ? "text-red-400 hover:bg-red-500/10 hover:text-red-300"
            : "text-zinc-500 hover:bg-zinc-800/80 hover:text-zinc-100"
      )}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={copied ? "check" : "copy"}
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.6 }}
          transition={{ duration: 0.15 }}
          className="inline-flex"
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        </motion.span>
      </AnimatePresence>
      {copied ? "Copied!" : state === "failed" ? "Couldn’t copy" : "Copy"}
    </Button>
  );
}

/* ── Markdown answer rendering ─────────────────────────────────────── */

const CitationContext = createContext<{
  onCite: (n: number) => void;
  onHoverCite: (n: number | null) => void;
}>({ onCite: () => undefined, onHoverCite: () => undefined });

const CITE_HREF = /^#cite-(\d+)$/;

// Matches "[n]" (not an existing link) and the "【n】" / "【n†L3-L5】" form gpt-oss sometimes emits.
const CITATION = /\[(\d+)\](?!\()|【(\d+)(?:†[^】]*)?】/g;

// Turns citations into "[n](#cite-n)" links so the Markdown renderer hands them to CiteLink.
// Code spans, fenced blocks (including one still open mid-stream) and $$math$$ are left untouched,
// so an index like $$x_{[1]}$$ stays LaTeX. Single $ is plain text (prices), so "[1]" after "$5" still links.
function linkCitations(markdown: string): string {
  return markdown
    // gpt-oss uses narrow no-break spaces (U+202F) in dates/numbers; Inter renders them almost invisibly.
    .replace(/ /g, " ")
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`|\$\$[\s\S]*?(?:\$\$|$))/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(CITATION, (_m, a: string | undefined, b: string | undefined) => {
            const n = a ?? b;
            return `[${n}](#cite-${n})`;
          })
    )
    .join("");
}

// "[n]" citations render as clickable pills linked to the Sources sidebar; other links open in a new tab.
function CiteLink({ href, children }: { href?: string; children?: ReactNode }) {
  const { onCite, onHoverCite } = useContext(CitationContext);
  const match = CITE_HREF.exec(href ?? "");
  if (!match) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  }
  const n = Number(match[1]);
  return (
    <button
      type="button"
      onClick={() => onCite(n)}
      onMouseEnter={() => onHoverCite(n)}
      onMouseLeave={() => onHoverCite(null)}
      aria-label={`Source ${n}`}
      className="not-prose mx-0.5 inline-flex h-[18px] min-w-[18px] -translate-y-px items-center justify-center rounded-md border border-indigo-500/30 bg-indigo-500/15 px-1 align-middle text-[10px] font-semibold leading-none text-indigo-300 transition hover:border-indigo-400/60 hover:bg-indigo-500/25"
    >
      {n}
    </button>
  );
}

// Module-level so the component identities stay stable while the answer streams in.
const markdownComponents: Components = {
  a: ({ href, children }) => <CiteLink href={href}>{children}</CiteLink>,
};

function SourcesList({
  sources,
  pending,
  failed,
  highlight,
}: {
  sources: Source[] | null;
  pending: boolean;
  failed: boolean;
  highlight: number | null;
}) {
  if (sources === null && pending) {
    return (
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-4 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="h-7 w-5 animate-pulse rounded bg-zinc-800" />
            <div className="flex-1 space-y-2">
              <div className="h-3 w-24 animate-pulse rounded bg-zinc-800" />
              <div className="h-3 w-full animate-pulse rounded bg-zinc-800" />
              <div className="h-3 w-4/5 animate-pulse rounded bg-zinc-800" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (sources === null || sources.length === 0) {
    const message = failed
      ? "This request failed, so no sources were returned."
      : sources === null
        ? "Sources for the selected answer appear here, ranked by similarity."
        : "No chunk passed the similarity threshold, so the model was not given any context.";
    return (
      <div className="flex flex-col items-center rounded-xl border border-dashed border-zinc-800 px-5 py-10 text-center">
        <BookOpen className="mb-3 h-5 w-5 text-zinc-600" />
        <p className="text-sm leading-6 text-zinc-500">{message}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {sources.map((s, i) => {
        const n = i + 1;
        const lit = highlight === n;
        return (
          <motion.div
            key={s.id}
            id={`source-${n}`}
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.4, delay: i * 0.07, ease }}
          >
            <Card
              className={cn(
                "group flex gap-4 border-zinc-800 bg-zinc-900 p-4 shadow-none transition-all duration-300",
                "hover:border-indigo-500/40 hover:shadow-[0_0_0_1px_rgba(99,102,241,0.2),0_0_24px_-8px_rgba(99,102,241,0.45)]",
                lit && "border-indigo-500/60 shadow-[0_0_0_1px_rgba(99,102,241,0.3),0_0_24px_-6px_rgba(99,102,241,0.6)]"
              )}
            >
              <span className="w-6 shrink-0 bg-gradient-to-b from-zinc-100 to-indigo-400 bg-clip-text text-center text-3xl font-semibold leading-none tabular-nums text-transparent">
                {n}
              </span>
              <div className="min-w-0 flex-1">
                <div className="mb-2 flex items-center gap-2">
                  <span className="shrink-0 rounded-md border border-zinc-700/60 bg-zinc-800/80 px-1.5 py-0.5 font-mono text-[10px] tracking-wide text-zinc-400">
                    Similarity: {s.similarity.toFixed(2)}
                  </span>
                  <div className="h-1 flex-1 overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-400"
                      style={{ width: `${Math.round(Math.max(0, Math.min(1, s.similarity)) * 100)}%` }}
                    />
                  </div>
                </div>
                <p className="line-clamp-5 whitespace-pre-wrap break-words text-xs leading-5 text-zinc-400 transition-colors group-hover:text-zinc-300">
                  {s.content}
                </p>
              </div>
            </Card>
          </motion.div>
        );
      })}
    </div>
  );
}
