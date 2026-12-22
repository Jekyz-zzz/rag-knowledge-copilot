"use client";

import {
  createContext,
  useId,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { ArrowRight, ArrowUp, BookOpen, Check, Copy, LoaderCircle, RotateCcw, Square, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CAPTION, ErrorLine, PageHeader, TextAction } from "@/components/editorial";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { parseChatStream, type Source } from "@/lib/sources";
import { validMarks } from "@/lib/quotes";
import { citedNumbers, linkCitations, normalizeMath } from "@/lib/markdown";
import { MAX_HISTORY_MESSAGES, MAX_QUESTION_CHARS, type ChatMessage } from "@/lib/history";
import { CAPACITY_MESSAGE } from "@/lib/errors";

// The empty state suggests questions about the newest documents; a click sends the question as is.
// Chat sets captions and text actions at 12px (the shared CAPTION is 11px) for readability.
const CHAT_CAPTION = cn(CAPTION, "text-xs");

const SUGGESTION_COUNT = 3;
const SUGGESTION_TEMPLATES = [
  (title: string) => `What is the main topic of '${title}'?`,
  (title: string) => `Summarize the key points of '${title}'.`,
  (title: string) => `Can you explain the details in '${title}'?`,
];
// Used when no title reads like a name (only file names or ids such as "1706.03762v7").
const GENERIC_PROMPTS = [
  "What are the main ideas discussed across these documents?",
  "Can you summarize the information provided in the context?",
  "What is the most important information in these documents?",
];
// Keeps a long title (a scraped page's <title>, say) from filling the row or the question box.
const MAX_SUGGESTION_TITLE_CHARS = 80;

/** Turns a file-name-like title into words: drops .pdf/.txt/.md, "_" and "-" become spaces. */
function cleanTitle(title: string): string {
  return title
    .trim()
    .replace(/\.(pdf|txt|md)$/i, "")
    .replace(/[_-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** False for ids (no space and over 8 chars: arXiv numbers, hashes) and for very short titles. */
function isReadableTitle(title: string): boolean {
  if (title.length < 5) return false;
  return title.includes(" ") || title.length <= 8;
}

// A UUID is checked before cleaning: its dashes would otherwise become spaces and pass as words.
const UUID_TITLE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\.(pdf|txt|md))?$/i;

const shorten = (title: string) =>
  title.length > MAX_SUGGESTION_TITLE_CHARS ? `${title.slice(0, MAX_SUGGESTION_TITLE_CHARS - 1).trimEnd()}…` : title;

/**
 * Three questions from the newest readable titles (the API lists newest first); documents with unreadable
 * titles are skipped. Each row uses the next template, and with fewer than three readable titles they repeat,
 * so one document still gets three different questions. No readable title at all gives GENERIC_PROMPTS,
 * and no documents gives none.
 */
function suggestedPrompts(titles: string[]): string[] {
  if (titles.length === 0) return [];
  const readable = titles
    .filter((t) => !UUID_TITLE.test(t.trim()))
    .map(cleanTitle)
    .filter(isReadableTitle)
    .slice(0, SUGGESTION_COUNT)
    .map(shorten);
  if (readable.length === 0) return GENERIC_PROMPTS;
  return SUGGESTION_TEMPLATES.map((template, i) => template(readable[i % readable.length]));
}

/** loading: nothing shown yet. failed: suggestions hidden, so a server error never reads as "no documents". */
type DocTitles = { status: "loading" } | { status: "failed" } | { status: "ready"; titles: string[] };

function isDocumentList(value: unknown): value is { documents: { title: string }[] } {
  if (typeof value !== "object" || value === null) return false;
  const docs = (value as { documents?: unknown }).documents;
  return Array.isArray(docs) && docs.every((d) => typeof d === "object" && d !== null && typeof (d as { title?: unknown }).title === "string");
}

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

// The thread survives tab switches (Radix unmounts inactive tabs) and reloads. Each turn's `raw`
// holds both the answer and its sources trailer, so saving the turns saves the sources too.
const STORAGE_KEY = "rag-chat-history";

interface StoredChat {
  turns: Turn[];
  activeId: number | null;
}

const STATUSES: readonly Turn["status"][] = ["streaming", "done", "stopped", "error"];

function isTurn(value: unknown): value is Turn {
  if (typeof value !== "object" || value === null) return false;
  const t = value as Record<string, unknown>;
  return (
    typeof t.id === "number" &&
    typeof t.question === "string" &&
    typeof t.raw === "string" &&
    STATUSES.includes(t.status as Turn["status"]) &&
    (t.error === undefined || typeof t.error === "string")
  );
}

function loadChat(): StoredChat | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return null;
    const data = JSON.parse(stored) as { turns?: unknown; activeId?: unknown };
    if (!Array.isArray(data.turns)) return null;
    // Leaving the tab mid-answer aborts the stream after the last save, so the turn was saved as
    // "streaming": restore it as stopped, with the partial answer it had.
    const turns = data.turns.filter(isTurn).map((t) => (t.status === "streaming" ? { ...t, status: "stopped" as const } : t));
    const activeId = typeof data.activeId === "number" && turns.some((t) => t.id === data.activeId) ? data.activeId : null;
    return { turns, activeId };
  } catch {
    return null; // corrupt JSON or storage blocked (private mode): start empty
  }
}

function saveChat(chat: StoredChat) {
  try {
    if (chat.turns.length === 0) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(chat));
  } catch {
    // Quota exceeded or storage blocked: the thread still works, it just won't survive a reload.
  }
}

// Message for a failed request. fetch() and reader.read() throw a TypeError ("Failed to fetch",
// "network error") when the connection fails or the server drops it mid-answer; that says nothing
// useful to the user. Errors built from the server's JSON already carry a readable message.
function failureMessage(err: unknown): string {
  if (err instanceof TypeError || !(err instanceof Error) || !err.message) return CAPACITY_MESSAGE;
  return err.message;
}

// Message for a non-2xx response. The route returns { error } JSON with a short message
// (429 when Groq and the Gemini fallback are both busy, 502 provider error); anything else,
// e.g. an HTML 500 page, gets the capacity message.
async function responseError(res: Response): Promise<Error> {
  const data = (await res.json().catch(() => ({}))) as { error?: unknown };
  if (typeof data.error === "string" && data.error) return new Error(data.error);
  return new Error(res.status === 429 || res.status >= 500 ? CAPACITY_MESSAGE : `Request failed (${res.status})`);
}

export default function Chat() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<{ turnId: number; n: number } | null>(null);
  const [input, setInput] = useState("");
  const nextId = useRef(1);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const prevTurnCount = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // False until the saved thread has been read: the server render has no localStorage, and saving
  // before the load would overwrite the stored thread with an empty one.
  const [hydrated, setHydrated] = useState(false);

  // Leaving the Chat tab unmounts this component: stop any in-flight stream with it.
  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    const saved = loadChat();
    if (saved) {
      setTurns(saved.turns);
      setActiveId(saved.activeId);
      nextId.current = saved.turns.reduce((max, t) => Math.max(max, t.id), 0) + 1;
      prevTurnCount.current = saved.turns.length; // jump to the end without the smooth scroll
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (hydrated) saveChat({ turns, activeId });
  }, [hydrated, turns, activeId]);

  // Derived, not stored, so it can never disagree with the turns themselves.
  const isStreaming = turns.some((t) => t.status === "streaming");
  const activeTurn = turns.find((t) => t.id === activeId) ?? null;
  const activeParsed = activeTurn ? parseChatStream(activeTurn.raw) : null;
  const activeSources = activeParsed?.sources ?? null;
  const activeCited = citedNumbers(activeParsed?.answer ?? "", activeSources?.length ?? 0);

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

    // A fresh controller per question: an earlier Stop never leaves this request pre-aborted.
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history }),
        signal: controller.signal,
      });
      if (!res.ok) throw await responseError(res);
      if (!res.body) throw new Error(CAPACITY_MESSAGE);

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
      // Only this request's own signal counts: an AbortError can only come from this controller.
      if (controller.signal.aborted) {
        // Stopped by the user: keep whatever streamed in so far, no error banner.
        update(() => ({ status: "stopped" }));
      } else {
        // The partial answer (if the connection dropped mid-stream) stays in `raw` and is shown above the error.
        update(() => ({ status: "error", error: failureMessage(err) }));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  // Clears the thread (and its saved copy), which also clears the history sent with the next question.
  function clearHistory() {
    if (isStreaming) return;
    saveChat({ turns: [], activeId: null });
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
    setExpanded({ turnId, n });
    // Wait for the sidebar to render the selected turn's sources before scrolling.
    setTimeout(() => {
      document.getElementById(`source-${n}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 60);
  }

  return (
    // Mobile: header + conversation fill exactly one screen below the sticky nav, sources follow below.
    // Desktop (lg): a 12-column grid; the header spans all of it, the conversation takes 8 columns and
    // the sources 4. The grid has the viewport's height and each column scrolls on its own, so the
    // sources stay in place however long the thread gets.
    // The inner wrapper is `lg:contents`, so its children become cells of that grid.
    <div className="lg:grid lg:h-[calc(100dvh-3.5rem)] lg:grid-cols-12 lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-x-8">
      <div className="flex h-[calc(100dvh-3.5rem)] flex-col lg:contents">
        <PageHeader
          section="Chat"
          detail="Grounded Q&A"
          title="Knowledge Chat"
          className="shrink-0 pb-6 pt-8 md:pt-14 lg:col-span-12"
          action={
            turns.length > 0 && (
              <TextAction onClick={clearHistory} disabled={isStreaming} title="Delete this conversation" className="text-xs">
                <Trash2 /> Clear history
              </TextAction>
            )
          }
        />

        {/* ── Conversation: thread on the page, the input strip ruled off at the bottom ── */}
        <section className="relative flex min-h-0 min-w-0 flex-1 flex-col lg:col-span-8">
          <AnimatePresence mode="wait" initial={false}>
            {!hydrated ? (
              // Until the saved thread is read, show nothing rather than flash the empty state.
              <div key="loading" className="min-h-0 flex-1" />
            ) : turns.length === 0 ? (
              <motion.div
                key="empty"
                exit={{ opacity: 0, transition: { duration: 0.15 } }}
                className="min-h-0 flex-1 overflow-y-auto"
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
                  <div className="pt-8 pr-4">
                    {turns.map((turn, i) => (
                      <TurnView
                        key={turn.id}
                        turn={turn}
                        index={i}
                        active={turn.id === activeId}
                        onSelect={() => setActiveId(turn.id)}
                        onRetry={isStreaming ? undefined : () => void ask(turn.question)}
                        onCite={(n) => focusSource(turn.id, n)}
                        onHoverCite={(n) => turn.id === activeId && setHighlight(n)}
                      />
                    ))}
                    {/* Bottom spacer and scroll target: the newest answer always ends well above the input
                        strip and its fade, instead of running into the rule. */}
                    <div ref={endRef} aria-hidden className="h-24" />
                  </div>
                </ScrollArea>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── Input strip: one hairline on top that brightens on focus, no floating box.
                 Solid background, pinned to the bottom of the column; the fade above it lets the thread
                 dissolve into the strip as it scrolls instead of being cut off at the rule. ── */}
          <div className="sticky bottom-0 z-10 shrink-0 bg-zinc-950 pb-4">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 -top-12 h-12 bg-gradient-to-t from-zinc-950 to-transparent"
            />
            <form onSubmit={onSubmit} className="w-full">
              <div className="group/input relative border-t border-zinc-800">
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 -top-px h-px origin-left scale-x-0 bg-zinc-50 transition-transform duration-300 ease-out group-focus-within/input:scale-x-100"
                />
                <Textarea
                  ref={inputRef}
                  value={input}
                  rows={1}
                  onChange={(e) => {
                    setInput(e.target.value);
                    resizeInput();
                  }}
                  onKeyDown={onKeyDown}
                  maxLength={MAX_QUESTION_CHARS}
                  placeholder="Ask anything about your documents…"
                  className="max-h-[200px] min-h-[64px] resize-none rounded-none border-0 bg-transparent py-5 pl-0 pr-14 text-[15px] leading-6 text-zinc-100 shadow-none placeholder:text-zinc-600 focus-visible:ring-0 md:text-[15px]"
                />
                {isStreaming ? (
                  <Button
                    key="stop"
                    type="button"
                    size="icon"
                    onClick={stop}
                    aria-label="Stop generating"
                    title="Stop generating"
                    className="absolute bottom-3.5 right-0 h-9 w-9 rounded-sm border border-zinc-700 bg-transparent text-zinc-100 shadow-none transition-colors hover:border-zinc-50 hover:bg-zinc-50 hover:text-zinc-950"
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
                    className="absolute bottom-3.5 right-0 h-9 w-9 rounded-sm bg-zinc-50 text-zinc-950 shadow-none transition-colors hover:bg-zinc-200 disabled:bg-zinc-900 disabled:text-zinc-600 disabled:opacity-100"
                  >
                    <ArrowUp />
                  </Button>
                )}
              </div>
            </form>
            <p className="flex justify-between gap-4 font-mono text-xs text-zinc-600">
              <span className="hidden sm:inline">
                Answers come only from your ingested documents · Enter to send, Shift + Enter for a new line
              </span>
              {/* The counter appears near the limit; the textarea's maxLength stops input at it. */}
              {input.length > MAX_QUESTION_CHARS * 0.8 && (
                <span
                  className={cn("ml-auto tabular-nums", input.length >= MAX_QUESTION_CHARS && "text-rose-400")}
                  aria-live="polite"
                >
                  {input.length}/{MAX_QUESTION_CHARS}
                </span>
              )}
            </p>
          </div>
        </section>
      </div>

      {/* ── Sources: set off by a single vertical rule, no panel ── */}
      <aside className="flex flex-col border-t border-zinc-800 lg:col-span-4 lg:min-h-0 lg:border-l lg:border-t-0 lg:pl-8">
        <div className="flex shrink-0 items-baseline justify-between border-b border-zinc-800 py-5">
          <p className={cn(CHAT_CAPTION, "text-zinc-300")}>Sources</p>
          {activeSources && activeSources.length > 0 && (
            <span className="font-mono text-xs tabular-nums text-zinc-500">
              {activeCited.size} cited
            </span>
          )}
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="pb-8 lg:pr-3">
            <SourcesList
              key={activeId ?? "none"}
              sources={activeSources}
              cited={activeCited}
              pending={activeTurn?.status === "streaming"}
              failed={activeTurn?.status === "error"}
              highlight={highlight}
              expandedN={expanded && expanded.turnId === activeId ? expanded.n : null}
              onToggle={(n) =>
                activeId !== null &&
                setExpanded((cur) => (cur && cur.turnId === activeId && cur.n === n ? null : { turnId: activeId, n }))
              }
            />
          </div>
        </ScrollArea>
      </aside>
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────── */

function EmptyState({ onPick }: { onPick: (prompt: string) => void }) {
  // Fetched on every mount: the empty state unmounts with the tab and after the first question, so coming
  // back from Ingest (or clearing the history) shows the current documents.
  const [docs, setDocs] = useState<DocTitles>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/documents", { cache: "no-store", signal: controller.signal });
        const body: unknown = res.ok ? await res.json() : null;
        if (!isDocumentList(body)) throw new Error(`Unexpected /api/documents response (${res.status})`);
        setDocs({ status: "ready", titles: body.documents.map((d) => d.title) });
      } catch {
        if (!controller.signal.aborted) setDocs({ status: "failed" });
      }
    })();
    return () => controller.abort();
  }, []);

  const prompts = docs.status === "ready" ? suggestedPrompts(docs.titles) : [];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease }}
      className="max-w-3xl py-10"
    >
      <p className="max-w-lg text-base leading-relaxed text-zinc-400">
        Ask anything about your ingested documents. Every answer is grounded in them and cites its sources.
      </p>
      {docs.status === "ready" && prompts.length === 0 && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, ease }}
          className="mt-12 max-w-lg border-t border-zinc-800 pt-6"
        >
          <p className={cn(CHAT_CAPTION, "mb-3 text-zinc-500")}>Library — Empty</p>
          <p className="font-serif text-lg leading-snug text-zinc-300">
            No documents ingested yet. Go to the Ingest tab to add some.
          </p>
        </motion.div>
      )}
      {prompts.length > 0 && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3, ease }}>
          <p className={cn(CHAT_CAPTION, "mb-4 mt-12 text-zinc-300")}>Try asking</p>
          {/* A ruled list like the Quiz answers: hover draws a 2px white rule on the left. */}
          <ul className="border-t border-zinc-800">
            {prompts.map((prompt, i) => (
              <li key={prompt}>
                <button
                  type="button"
                  onClick={() => onPick(prompt)}
                  className="group relative flex w-full items-center gap-5 border-b border-zinc-800 py-4 pl-4 pr-1 text-left transition-colors hover:bg-zinc-900/40 focus-visible:bg-zinc-900/40 focus-visible:outline-none"
                >
                  <span
                    aria-hidden
                    className="absolute inset-y-0 left-0 w-[2px] origin-top scale-y-0 bg-zinc-50 transition-transform duration-200 group-hover:scale-y-100 group-focus-visible:scale-y-100"
                  />
                  <span className="w-5 shrink-0 font-mono text-sm text-zinc-600 transition-colors group-hover:text-zinc-50">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="flex-1 font-serif text-lg leading-snug text-zinc-300 transition-colors group-hover:text-zinc-50">
                    {prompt}
                  </span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-zinc-600 transition duration-200 group-hover:translate-x-1 group-hover:text-zinc-50" />
                </button>
              </li>
            ))}
          </ul>
        </motion.div>
      )}
    </motion.div>
  );
}

function TurnView({
  turn,
  index,
  active,
  onSelect,
  onRetry,
  onCite,
  onHoverCite,
}: {
  turn: Turn;
  index: number;
  active: boolean;
  onSelect: () => void;
  onRetry?: () => void;
  onCite: (n: number) => void;
  onHoverCite: (n: number | null) => void;
}) {
  const { answer, sources } = parseChatStream(turn.raw);
  // The one citation tooltip allowed at a time (id of its pill).
  const [tip, setTip] = useState<string | null>(null);
  const failed = turn.status === "error";
  const streaming = turn.status === "streaming";
  const stopped = turn.status === "stopped";
  const hasSources = sources !== null && sources.length > 0;
  const citedCount = citedNumbers(answer, sources?.length ?? 0).size;

  return (
    <article className="mt-10 border-t border-zinc-800 pt-10 first:mt-0 first:border-t-0 first:pt-0">
      {/* Question: caption + serif, left-aligned */}
      <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease }}>
        <p className={cn(CHAT_CAPTION, "mb-3")}>Question {String(index + 1).padStart(2, "0")}</p>
        <h3 className="whitespace-pre-wrap break-words font-serif text-2xl leading-snug tracking-tight text-zinc-50">
          {turn.question}
        </h3>
      </motion.div>

      {/* Answer */}
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, delay: 0.06, ease }}
        className="mt-6"
      >
        <p className={cn(CHAT_CAPTION, "mb-3")}>Answer</p>
        {failed && !answer ? (
          <ErrorLine>{turn.error}</ErrorLine>
        ) : answer ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.3 }}
            className={cn(
              "prose prose-invert prose-base max-w-none break-words text-zinc-200",
              "prose-headings:font-serif prose-headings:font-normal prose-headings:text-zinc-50 prose-strong:text-zinc-50",
              "prose-a:text-zinc-50 prose-a:underline-offset-4",
              "prose-code:rounded-sm prose-code:bg-zinc-800 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-normal prose-code:text-zinc-100 prose-code:before:content-none prose-code:after:content-none",
              "prose-pre:rounded-sm prose-pre:border prose-pre:border-zinc-800 prose-pre:bg-zinc-900",
              "prose-th:text-zinc-100 prose-td:border-zinc-800 prose-thead:border-zinc-700 prose-hr:border-zinc-800",
              streaming && sources === null && "streaming-cursor"
            )}
          >
            <CitationContext.Provider value={{ onCite, onHoverCite, sources, tip, setTip }}>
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
          <p className="text-sm italic text-zinc-500">Stopped before an answer was generated.</p>
        ) : (
          <p className="flex items-center gap-2 text-sm text-zinc-500">
            <LoaderCircle className="h-4 w-4 animate-spin" />
            <span className="animate-pulse">Searching your documents…</span>
          </p>
        )}

        {/* A connection that dropped mid-answer: the partial answer above, the error below it. */}
        {failed && answer && <ErrorLine className="mt-4">{turn.error}</ErrorLine>}
        {failed && onRetry && (
          <TextAction onClick={onRetry} className="mt-4 text-xs">
            <RotateCcw /> Try again
          </TextAction>
        )}

        {/* Action row: appears once the answer has stopped changing. */}
        {!streaming && !failed && (answer || hasSources) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
            className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2"
          >
            {hasSources && (
              <TextAction
                onClick={onSelect}
                className={cn("text-xs", active && "text-zinc-50 underline")}
              >
                <BookOpen />
                {citedCount === 0
                  ? `${active ? "Showing" : "Show"} retrieved chunks`
                  : `${active ? "Showing" : "Show"} ${citedCount} source${citedCount > 1 ? "s" : ""}`}
              </TextAction>
            )}
            {answer && <CopyButton text={answer} />}
            {stopped && answer && (
              <span className={cn(CHAT_CAPTION, "inline-flex items-center gap-1.5")}>
                <Square className="h-2.5 w-2.5 fill-current" /> Stopped
              </span>
            )}
          </motion.div>
        )}
      </motion.div>
    </article>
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
    <TextAction
      onClick={copy}
      aria-label={copied ? "Copied" : "Copy answer"}
      title="Copy answer"
      className={cn(
        "text-xs",
        copied && "text-emerald-400 hover:text-emerald-300",
        state === "failed" && "text-rose-400 hover:text-rose-300"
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
          {copied ? <Check /> : <Copy />}
        </motion.span>
      </AnimatePresence>
      {copied ? "Copied" : state === "failed" ? "Couldn’t copy" : "Copy"}
    </TextAction>
  );
}

/* ── Markdown answer rendering ─────────────────────────────────────── */

const CitationContext = createContext<{
  onCite: (n: number) => void;
  onHoverCite: (n: number | null) => void;
  sources: Source[] | null;
  tip: string | null;
  setTip: (id: string | null) => void;
}>({ onCite: () => undefined, onHoverCite: () => undefined, sources: null, tip: null, setTip: () => undefined });

const CITE_HREF = /^#cite-(\d+)$/;

// "[n]" citations render as clickable pills linked to the Sources sidebar; other links open in a new tab.
function CiteLink({ href, children }: { href?: string; children?: ReactNode }) {
  const { onCite, onHoverCite, sources, tip, setTip } = useContext(CitationContext);
  const tipId = useId();
  const match = CITE_HREF.exec(href ?? "");
  if (!match) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  }
  const n = Number(match[1]);
  const source = sources?.[n - 1];
  const snippet = source ? source.content.replace(/\s+/g, " ").trim().slice(0, 160) : "";
  return (
    <span className="relative not-prose inline-block align-middle">
      <button
        type="button"
        onClick={() => {
          setTip(null);
          onCite(n);
        }}
        onMouseEnter={() => {
          onHoverCite(n);
          setTip(tipId);
        }}
        onMouseLeave={() => {
          onHoverCite(null);
          setTip(null);
        }}
        onFocus={(e) => {
          onHoverCite(n);
          // Keyboard focus only: a mouse click focuses the button too and must not reopen the tip.
          if (e.currentTarget.matches(":focus-visible")) setTip(tipId);
        }}
        onBlur={() => {
          onHoverCite(null);
          if (tip === tipId) setTip(null);
        }}
        aria-label={source?.title ? `Source ${n}: ${source.title}` : `Source ${n}`}
        className="mx-0.5 inline-flex h-5 min-w-5 -translate-y-px items-center justify-center rounded-sm border border-zinc-700 px-1 align-middle font-mono text-xs leading-none text-zinc-300 transition-colors hover:border-zinc-50 hover:bg-zinc-50 hover:text-zinc-950"
      >
        {n}
      </button>
      {source && tip === tipId && (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 w-64 -translate-x-1/2 border border-zinc-700 bg-zinc-950 p-3 text-left"
        >
          {source.title && (
            <span className="mb-1.5 block font-serif text-sm leading-snug text-zinc-50">{source.title}</span>
          )}
          <span className="block text-sm leading-6 text-zinc-400">
            {snippet}
            {source.content.length > snippet.length && "…"}
          </span>
        </span>
      )}
    </span>
  );
}

// Module-level so the component identities stay stable while the answer streams in.
const markdownComponents: Components = {
  a: ({ href, children }) => <CiteLink href={href}>{children}</CiteLink>,
};

const QUOTE_NOT_FOUND =
  "We couldn't locate the exact quote. This is the section the AI referenced, so please check it directly.";

// The chunk text with the quoted passages wrapped in <mark>. `firstRef` lands on the first mark.
function MarkedText({
  text,
  marks,
  firstRef,
}: {
  text: string;
  marks: [number, number][];
  firstRef?: Ref<HTMLElement>;
}) {
  const parts: ReactNode[] = [];
  let at = 0;
  marks.forEach(([start, end], i) => {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <mark key={start} ref={i === 0 ? firstRef : undefined} className="rounded-sm bg-amber-300/15 px-px text-zinc-50">
        {text.slice(start, end)}
      </mark>
    );
    at = end;
  });
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

/** Characters of lead-in kept before the first mark in a collapsed excerpt. */
const EXCERPT_LEAD_CHARS = 60;

// Where a collapsed excerpt starts: a little before the first mark, at a word boundary.
function excerptStart(text: string, markStart: number): number {
  let i = markStart - EXCERPT_LEAD_CHARS;
  if (i <= 0) return 0;
  const space = text.slice(i, markStart).search(/\s/);
  if (space !== -1) i += space;
  while (i < markStart && /\s/.test(text[i])) i++;
  return i;
}

// Chunk text for the Sources panel. With marks, the collapsed view starts near the first mark ("…" in
// front) so the highlight is visible; the open view shows the whole chunk and scrolls to that mark.
function SourceText({ text, marks, open }: { text: string; marks?: [number, number][]; open: boolean }) {
  const firstMark = useRef<HTMLElement>(null);
  const hasMarks = !!marks && marks.length > 0;
  useEffect(() => {
    if (open && hasMarks) firstMark.current?.scrollIntoView({ block: "nearest" });
  }, [open, hasMarks]);

  if (!marks || marks.length === 0) return <>{text}</>;
  if (open) return <MarkedText text={text} marks={marks} firstRef={firstMark} />;
  const from = excerptStart(text, marks[0][0]);
  if (from === 0) return <MarkedText text={text} marks={marks} />;
  const shifted = marks.map(([start, end]): [number, number] => [start - from, end - from]);
  return (
    <>
      …<MarkedText text={text.slice(from)} marks={shifted} />
    </>
  );
}

function SourcesList({
  sources,
  pending,
  failed,
  highlight,
  cited,
  expandedN,
  onToggle,
}: {
  cited: Set<number>;
  expandedN: number | null;
  onToggle: (n: number) => void;
  sources: Source[] | null;
  pending: boolean;
  failed: boolean;
  highlight: number | null;
}) {
  const [showAll, setShowAll] = useState(false);

  if (sources === null && pending) {
    return (
      <div>
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-4 border-b border-zinc-800 py-5 pl-4">
            <div className="h-5 w-4 animate-pulse bg-zinc-800" />
            <div className="flex-1 space-y-2">
              <div className="h-2.5 w-24 animate-pulse bg-zinc-800" />
              <div className="h-2.5 w-full animate-pulse bg-zinc-800" />
              <div className="h-2.5 w-4/5 animate-pulse bg-zinc-800" />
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
    return <p className="py-6 text-sm leading-6 text-zinc-500">{message}</p>;
  }

  const others = sources.length - cited.size;
  return (
    <div>
      {cited.size === 0 && <p className="py-6 text-sm leading-6 text-zinc-500">No sources were cited in this answer.</p>}
      {sources.map((s, i) => {
        const n = i + 1;
        if (!showAll && !cited.has(n)) return null;
        const lit = highlight === n;
        const open = expandedN === n;
        // undefined: not cited, or a chat saved before highlights existed. []: cited, no quote matched.
        const marks = validMarks(s.marks, s.content.length);
        return (
          <motion.div
            key={s.id}
            id={`source-${n}`}
            initial={{ opacity: 0, x: 8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.25, delay: i * 0.05, ease }}
            className="group relative flex gap-4 border-b border-zinc-800 py-5 pl-4"
          >
            {/* Same marker as a hovered Quiz answer: a 2px rule on the left, white when cited. */}
            <span
              aria-hidden
              className={cn(
                "absolute inset-y-0 left-0 w-[2px] origin-top transition-transform duration-200",
                lit ? "scale-y-100 bg-zinc-50" : "scale-y-0 bg-zinc-600 group-hover:scale-y-100"
              )}
            />
            <span
              className={cn(
                "w-5 shrink-0 font-serif text-2xl leading-none tabular-nums transition-colors",
                lit ? "text-zinc-50" : "text-zinc-500 group-hover:text-zinc-200"
              )}
            >
              {n}
            </span>
            <div className="min-w-0 flex-1">
              <div className="mb-2 flex items-center gap-3">
                <span className="shrink-0 font-mono text-xs uppercase tracking-[0.18em] text-zinc-500">
                  Similarity {s.similarity.toFixed(2)}
                </span>
                <div className="relative h-px flex-1 bg-zinc-800">
                  <div
                    className="absolute inset-y-0 left-0 bg-zinc-400"
                    style={{ width: `${Math.round(Math.max(0, Math.min(1, s.similarity)) * 100)}%` }}
                  />
                </div>
              </div>
              {s.title && <p className="mb-1.5 break-words font-serif text-base leading-snug text-zinc-100">{s.title}</p>}
              <p
                role="button"
                tabIndex={0}
                aria-expanded={open}
                onClick={() => onToggle(n)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onToggle(n);
                  }
                }}
                className={cn(
                  "cursor-pointer whitespace-pre-wrap break-words text-sm leading-6 transition-colors focus-visible:outline-none",
                  !open && "line-clamp-5",
                  lit ? "text-zinc-200" : "text-zinc-400 group-hover:text-zinc-300"
                )}
              >
                <SourceText text={s.content} marks={marks} open={open} />
              </p>
              {marks?.length === 0 && (
                <p className="mt-2 text-xs leading-5 text-zinc-500">{QUOTE_NOT_FOUND}</p>
              )}
            </div>
          </motion.div>
        );
      })}
      {others > 0 && (
        <TextAction onClick={() => setShowAll((v) => !v)} className="my-5 text-xs">
          {showAll ? `Hide ${others} other retrieved chunk${others > 1 ? "s" : ""}` : `Show ${others} other retrieved chunk${others > 1 ? "s" : ""}`}
        </TextAction>
      )}
    </div>
  );
}
