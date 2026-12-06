"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, CircleCheck, FileText, FileUp, Globe, KeyRound, LoaderCircle, RefreshCw, Trash2, X } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { CAPTION, ErrorLine, OutlineAction, PageHeader, SectionHeading, TextAction } from "@/components/editorial";
import { cn } from "@/lib/utils";
import { CAPACITY_MESSAGE } from "@/lib/errors";
import type { DocumentSummary } from "@/app/api/documents/route";

// Single-line fields are underline-only, like the Quiz topic; the rule turns white on focus.
const underlineField =
  "h-11 rounded-none border-0 border-b border-zinc-700 bg-transparent px-0 text-base text-zinc-50 shadow-none transition-colors placeholder:text-zinc-600 focus-visible:border-zinc-50 focus-visible:ring-0 md:text-base";
// The pasted-text area keeps a hairline frame so its extent stays visible.
const areaField =
  "rounded-sm border-zinc-800 bg-transparent shadow-none transition-colors placeholder:text-zinc-600 focus-visible:border-zinc-500 focus-visible:ring-0";
const invalidField = "border-rose-500/60 focus-visible:border-rose-400";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

type Mode = "text" | "pdf" | "url";
const MODES: { value: Mode; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "pdf", label: "PDF" },
  { value: "url", label: "URL" },
];

// What happens to an ingested document; mirrors lib/chunker.ts, lib/embedder.ts and lib/extract.ts.
const PIPELINE: [string, string][] = [
  ["Chunking", "1,200 chars · 200 overlap"],
  ["Embedding", "Gemini · 768 dims"],
  ["Storage", "Supabase pgvector"],
  ["Limit", "60,000 chars · 4 MB PDF"],
];
const isMode = (v: string): v is Mode => v === "text" || v === "pdf" || v === "url";

// Mirrors the server limit (lib/extract.ts): Vercel rejects request bodies over 4.5 MB.
const MAX_PDF_BYTES = 4 * 1024 * 1024;
const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

interface IngestResponse {
  chunks?: number;
  title?: string;
  chars?: number;
  error?: string;
}

export default function Upload() {
  const [mode, setMode] = useState<Mode>("text");
  const [textTitle, setTextTitle] = useState("");
  const [text, setText] = useState("");
  const [pdfTitle, setPdfTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [urlTitle, setUrlTitle] = useState("");
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<{ kind: "ok" | "error"; message: string } | null>(null);
  // Label shown on the button while a request runs; null when idle.
  const [phase, setPhase] = useState<string | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const phaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loading = phase !== null;
  const urlInvalid = url.trim() !== "" && !isHttpUrl(url);
  const ready =
    mode === "text" ? textTitle.trim() !== "" && text.trim() !== "" : mode === "pdf" ? file !== null : isHttpUrl(url);

  useEffect(() => () => {
    if (phaseTimer.current) clearTimeout(phaseTimer.current);
  }, []);

  async function ingest(e: FormEvent) {
    e.preventDefault();
    if (loading || !ready) return;
    setStatus(null);
    // PDF/URL first spend a few seconds extracting; switch the label once that is likely done.
    setPhase(mode === "text" ? "Embedding…" : "Extracting text…");
    if (mode !== "text") phaseTimer.current = setTimeout(() => setPhase("Embedding chunks…"), 3500);

    try {
      let res: Response;
      if (mode === "pdf" && file) {
        const form = new FormData();
        form.append("file", file);
        if (pdfTitle.trim()) form.append("title", pdfTitle.trim());
        res = await fetch("/api/ingest", { method: "POST", body: form });
      } else {
        const body =
          mode === "text"
            ? { type: "text", title: textTitle, content: text }
            : { type: "url", title: urlTitle, content: url.trim() };
        res = await fetch("/api/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      }

      const data = (await res.json().catch(() => ({}))) as IngestResponse;
      if (!res.ok) {
        if (res.status === 413 && !data.error) throw new Error("The upload is too large for the server.");
        throw new Error(data.error ?? `Request failed (${res.status})`);
      }

      const n = data.chunks ?? 0;
      const chars = data.chars ? ` · ${data.chars.toLocaleString("en-US")} chars` : "";
      setStatus({ kind: "ok", message: `Ingested ${n} chunk${n === 1 ? "" : "s"} from “${data.title}”${chars}` });
      if (mode === "text") {
        setTextTitle("");
        setText("");
      } else if (mode === "pdf") {
        setPdfTitle("");
        setFile(null);
      } else {
        setUrlTitle("");
        setUrl("");
      }
      setRefreshSignal((x) => x + 1);
    } catch (err) {
      // fetch() throws a TypeError ("Failed to fetch") when the server is down or drops the connection.
      setStatus({
        kind: "error",
        message: err instanceof TypeError || !(err instanceof Error) ? CAPACITY_MESSAGE : err.message,
      });
    } finally {
      if (phaseTimer.current) clearTimeout(phaseTimer.current);
      setPhase(null);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: "easeOut" }}
      className="space-y-12"
    >
      <PageHeader
        section="Ingest"
        detail="Knowledge base"
        title="Document Ingestion"
        description="Add pasted text, a PDF or a web page. It is split into overlapping chunks, embedded with Gemini and stored in pgvector, where the chat and the quiz can find it."
      />

      {/* Form section: pipeline facts | the form, closed by a hairline rule above the document list. */}
      <section className="grid grid-cols-1 gap-12 border-b border-zinc-800 pb-14 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:gap-16">
        <div>
          <p className={cn(CAPTION, "mb-4 text-zinc-300")}>Pipeline</p>
          <dl className="border-t border-zinc-800 text-sm">
            {PIPELINE.map(([term, desc]) => (
              <div key={term} className="flex items-baseline justify-between gap-6 border-b border-zinc-800 py-3">
                <dt className={CAPTION}>{term}</dt>
                <dd className="text-right text-zinc-300">{desc}</dd>
              </div>
            ))}
          </dl>
        </div>

        <form onSubmit={ingest} className="min-w-0 space-y-10">
          <Tabs
            value={mode}
            onValueChange={(v) => {
              if (isMode(v)) {
                setMode(v);
                setStatus(null);
              }
            }}
          >
            <p className={cn(CAPTION, "mb-4 text-zinc-300")}>Source</p>
            {/* Same toggle language as the Quiz lobby: underline on hover, white rule and amber check when active. */}
            <TabsList className="mb-10 flex h-auto w-full justify-start gap-7 rounded-none border-b border-zinc-800 bg-transparent p-0">
              {MODES.map(({ value, label }) => (
                <TabsTrigger
                  key={value}
                  value={value}
                  disabled={loading}
                  className="group relative rounded-none px-0 pb-3 pt-0 text-sm font-normal text-zinc-500 transition-colors hover:text-zinc-300 focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:text-zinc-300 data-[state=active]:bg-transparent data-[state=active]:text-zinc-50 data-[state=active]:shadow-none"
                >
                  <span
                    aria-hidden
                    className="inline-flex w-0 overflow-hidden opacity-0 transition-[width,opacity] duration-200 ease-out group-data-[state=active]:w-5 group-data-[state=active]:opacity-100"
                  >
                    <Check className="h-3.5 w-3.5 shrink-0 text-amber-400" strokeWidth={3} />
                  </span>
                  {label}
                  <span
                    aria-hidden
                    className="absolute inset-x-0 -bottom-px h-px origin-left scale-x-0 bg-zinc-500 transition-transform duration-300 ease-out group-hover:scale-x-100 group-data-[state=active]:scale-x-100 group-data-[state=active]:bg-zinc-50"
                  />
                </TabsTrigger>
              ))}
            </TabsList>

            {/* ── Text ── */}
            <TabsContent value="text" className="mt-0 space-y-8">
              <Field label="Title" htmlFor="text-title">
                <Input
                  id="text-title"
                  value={textTitle}
                  onChange={(e) => setTextTitle(e.target.value)}
                  placeholder="e.g. Jane Doe – CV"
                  disabled={loading}
                  className={underlineField}
                />
              </Field>
              <Field
                label="Content"
                htmlFor="text-content"
                aside={<span className="tabular-nums">{text.length.toLocaleString()} chars</span>}
              >
                <Textarea
                  id="text-content"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Paste document text here…"
                  rows={12}
                  disabled={loading}
                  className={cn("resize-y font-mono text-xs leading-5", areaField)}
                />
              </Field>
            </TabsContent>

            {/* ── PDF ── */}
            <TabsContent value="pdf" className="mt-0 space-y-8">
              <Field label="Title" htmlFor="pdf-title" aside="Optional, defaults to the file name">
                <Input
                  id="pdf-title"
                  value={pdfTitle}
                  onChange={(e) => setPdfTitle(e.target.value)}
                  placeholder={file ? file.name.replace(/\.pdf$/i, "") : "e.g. Annual report 2025"}
                  disabled={loading}
                  className={underlineField}
                />
              </Field>
              <Field label="PDF file" htmlFor="pdf-file">
                <PdfDropzone file={file} onFile={setFile} disabled={loading} />
              </Field>
            </TabsContent>

            {/* ── URL ── */}
            <TabsContent value="url" className="mt-0 space-y-8">
              <Field label="Title" htmlFor="url-title" aside="Optional, defaults to the page title">
                <Input
                  id="url-title"
                  value={urlTitle}
                  onChange={(e) => setUrlTitle(e.target.value)}
                  placeholder="e.g. RAG overview"
                  disabled={loading}
                  className={underlineField}
                />
              </Field>
              <Field label="Page URL" htmlFor="url-input">
                <div className="relative">
                  <Globe className="pointer-events-none absolute left-0 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <Input
                    id="url-input"
                    type="url"
                    inputMode="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com/article"
                    disabled={loading}
                    aria-invalid={urlInvalid}
                    className={cn(underlineField, "pl-7", urlInvalid && invalidField)}
                  />
                </div>
                <p className={cn("text-xs", urlInvalid ? "text-rose-400" : "text-zinc-500")}>
                  {urlInvalid
                    ? "Enter a full http:// or https:// URL."
                    : "Public HTML pages, plain text or PDF links. The main content is kept; scripts, styles and navigation are removed."}
                </p>
              </Field>
            </TabsContent>
          </Tabs>

          <div className="flex flex-col items-start gap-4 border-t border-zinc-800 pt-8 sm:flex-row sm:items-center sm:gap-6">
            <OutlineAction type="submit" busy={loading} busyLabel={phase} disabled={!ready}>
              Ingest document
            </OutlineAction>

            <AnimatePresence mode="wait">
              {status && (
                <motion.div
                  key={status.message}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                >
                  {status.kind === "ok" ? (
                    <p className="flex items-start gap-2 text-sm text-emerald-400">
                      <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" />
                      {status.message}
                    </p>
                  ) : (
                    <ErrorLine>{status.message}</ErrorLine>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </form>
      </section>

      <IngestedDocuments refreshSignal={refreshSignal} />
    </motion.div>
  );
}

/* ───────────────────────────────────────────────────────────────── */

function Field({
  label,
  htmlFor,
  aside,
  children,
}: {
  label: string;
  htmlFor: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className={cn(CAPTION, "text-zinc-300")}>
          {label}
        </label>
        {aside && <span className="text-xs text-zinc-600">{aside}</span>}
      </div>
      {children}
    </div>
  );
}

function PdfDropzone({
  file,
  onFile,
  disabled,
}: {
  file: File | null;
  onFile: (file: File | null) => void;
  disabled: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function accept(candidate: File | undefined) {
    if (!candidate) return;
    if (candidate.type !== "application/pdf" && !candidate.name.toLowerCase().endsWith(".pdf")) {
      setError("Only .pdf files are supported.");
      return;
    }
    if (candidate.size > MAX_PDF_BYTES) {
      setError(`That file is ${formatSize(candidate.size)}. The limit is ${formatSize(MAX_PDF_BYTES)}.`);
      return;
    }
    setError(null);
    onFile(candidate);
  }

  function clear() {
    onFile(null);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragging(false);
    if (!disabled) accept(e.dataTransfer.files[0]);
  }

  return (
    <div className="space-y-2">
      {file ? (
        <div className="flex items-center gap-4 border-y border-zinc-800 py-4">
          <FileText className="h-4 w-4 shrink-0 text-zinc-500" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-zinc-100">{file.name}</p>
            <p className="font-mono text-[11px] text-zinc-500">{formatSize(file.size)}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={clear}
            disabled={disabled}
            aria-label="Remove file"
            className="h-8 w-8 rounded-sm text-zinc-500 hover:bg-transparent hover:text-zinc-50"
          >
            <X />
          </Button>
        </div>
      ) : (
        <label
          htmlFor="pdf-file"
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            "flex cursor-pointer items-center gap-4 rounded-sm border border-dashed px-5 py-8 transition-colors",
            dragging ? "border-zinc-50 bg-zinc-900/60" : "border-zinc-700 hover:border-zinc-500",
            disabled && "pointer-events-none opacity-50"
          )}
        >
          <FileUp className="h-5 w-5 shrink-0 text-zinc-500" />
          <div>
            <p className="text-sm text-zinc-300">
              Drop a PDF here or <span className="text-zinc-50 underline underline-offset-4">browse</span>
            </p>
            <p className="mt-1 text-xs text-zinc-500">Up to 4 MB · text-based PDFs (scanned images can’t be read)</p>
          </div>
        </label>
      )}
      <input
        ref={inputRef}
        id="pdf-file"
        type="file"
        accept=".pdf,application/pdf"
        className="sr-only"
        disabled={disabled}
        onChange={(e) => accept(e.target.files?.[0])}
      />
      {error && <ErrorLine className="text-xs">{error}</ErrorLine>}
    </div>
  );
}

function SourceBadge({ type }: { type: string }) {
  return (
    <span className="shrink-0 rounded-sm border border-zinc-800 px-1.5 py-px font-mono text-[10px] uppercase tracking-wider text-zinc-500">
      {type === "text" ? "txt" : type}
    </span>
  );
}

/* ───────────────────────────────────────────────────────────────── */

function IngestedDocuments({ refreshSignal }: { refreshSignal: number }) {
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<DocumentSummary | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/documents", { cache: "no-store", signal });
      // An HTML error page (e.g. a proxy 502) is not JSON: fall back to the status instead of a SyntaxError.
      const data = (await res.json().catch(() => ({}))) as { documents?: DocumentSummary[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
      setDocs(data.documents ?? []);
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof Error ? err.message : "Failed to load documents");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  // Load on mount and again after every successful ingest.
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, refreshSignal]);

  function openDelete(doc: DocumentSummary) {
    setToDelete(doc);
    setPassword("");
    setDialogError(null);
  }

  function closeDelete() {
    if (deletingId) return; // don't close mid-request
    setToDelete(null);
    setPassword("");
    setDialogError(null);
  }

  // The dialog stays open until the server accepts the admin password.
  async function confirmDelete(e: FormEvent) {
    e.preventDefault();
    const doc = toDelete;
    if (!doc || deletingId) return;
    if (!password) {
      setDialogError("Enter the admin password to delete.");
      passwordRef.current?.focus();
      return;
    }

    setDeletingId(doc.id);
    setDialogError(null);
    try {
      const res = await fetch(`/api/documents?id=${encodeURIComponent(doc.id)}`, {
        method: "DELETE",
        headers: { Authorization: password },
      });
      if (res.status === 401) {
        setDialogError("Wrong admin password. Try again.");
        setPassword("");
        requestAnimationFrame(() => passwordRef.current?.focus());
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? `Delete failed (${res.status})`);

      setToDelete(null);
      setPassword("");
      await load();
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeletingId(null);
    }
  }

  const initialLoad = loading && docs === null;
  const head = cn(CAPTION, "h-10 px-0");

  return (
    <section>
      <SectionHeading
        title="Ingested documents"
        meta={docs && docs.length > 0 ? String(docs.length).padStart(2, "0") : undefined}
        action={
          <TextAction onClick={() => void load()} disabled={loading} aria-label="Refresh documents">
            <RefreshCw className={cn(loading && "animate-spin")} /> Refresh
          </TextAction>
        }
      />
      <p className="mb-6 text-sm text-zinc-500">
        Everything the chat can search. Deleting a document also removes its chunks.
      </p>

      {error && <ErrorLine className="mb-6">{error}</ErrorLine>}

      {initialLoad ? (
        <div className="border-t border-zinc-800">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-6 border-b border-zinc-800 py-4">
              <div className="h-3 w-6 animate-pulse bg-zinc-800" />
              <div className="h-3 flex-1 animate-pulse bg-zinc-800" />
              <div className="h-3 w-12 animate-pulse bg-zinc-800" />
              <div className="hidden h-3 w-32 animate-pulse bg-zinc-800 sm:block" />
            </div>
          ))}
        </div>
      ) : docs && docs.length === 0 ? (
        <div className="border-y border-zinc-800 py-12">
          <p className={cn(CAPTION, "mb-2")}>Empty</p>
          <p className="font-serif text-xl text-zinc-200">No documents yet.</p>
          <p className="mt-1 text-sm text-zinc-500">Ingest your first document above to start asking questions.</p>
        </div>
      ) : docs ? (
        <Table>
          <TableHeader>
            <TableRow className="border-zinc-800 hover:bg-transparent">
              <TableHead className={cn(head, "w-12")}>No.</TableHead>
              <TableHead className={head}>Title</TableHead>
              <TableHead className={cn(head, "w-20")}>Chunks</TableHead>
              <TableHead className={cn(head, "hidden w-48 sm:table-cell")}>Ingested</TableHead>
              <TableHead className="w-10 px-0" />
            </TableRow>
          </TableHeader>
          <TableBody className="[&_tr:last-child]:border-b">
            {docs.map((doc, i) => {
              const deleting = deletingId === doc.id;
              return (
                <TableRow
                  key={doc.id}
                  className={cn(
                    "border-zinc-800 transition-opacity hover:bg-zinc-900/40",
                    deleting && "pointer-events-none opacity-40"
                  )}
                >
                  <TableCell className="px-0 py-4 font-mono text-xs tabular-nums text-zinc-600">
                    {String(i + 1).padStart(2, "0")}
                  </TableCell>
                  <TableCell className="max-w-0 px-0 py-4 pr-4">
                    <div className="flex items-center gap-3">
                      <span className="truncate font-serif text-base text-zinc-100" title={doc.title}>
                        {doc.title}
                      </span>
                      <SourceBadge type={doc.source_type} />
                    </div>
                  </TableCell>
                  <TableCell className="px-0 py-4 font-mono text-xs tabular-nums text-zinc-400">
                    {doc.chunk_count}
                  </TableCell>
                  <TableCell className="hidden px-0 py-4 font-mono text-xs text-zinc-500 sm:table-cell">
                    {dateFormat.format(new Date(doc.created_at))}
                  </TableCell>
                  <TableCell className="px-0 py-4 text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${doc.title}`}
                      onClick={() => openDelete(doc)}
                      disabled={deletingId !== null}
                      className="h-8 w-8 rounded-sm text-zinc-500 hover:bg-transparent hover:text-rose-400"
                    >
                      {deleting ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : null}

      <AlertDialog open={toDelete !== null} onOpenChange={(open) => !open && closeDelete()}>
        <AlertDialogContent
          className="rounded-sm border-zinc-800 bg-zinc-950 sm:rounded-sm"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            passwordRef.current?.focus();
          }}
        >
          <form onSubmit={(e) => void confirmDelete(e)} className="grid gap-6">
            <AlertDialogHeader>
              <p className={cn(CAPTION, "mb-1")}>Delete document</p>
              <AlertDialogTitle className="font-serif text-2xl font-normal tracking-tight text-zinc-50">
                Delete this document?
              </AlertDialogTitle>
              <AlertDialogDescription>
                <span className="text-zinc-200">“{toDelete?.title}”</span> and its {toDelete?.chunk_count ?? 0} chunks
                will be permanently removed. The chat will no longer be able to cite it. This can’t be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>

            <div className="space-y-2">
              <label htmlFor="admin-password" className={cn(CAPTION, "flex items-center gap-1.5 text-zinc-300")}>
                <KeyRound className="h-3 w-3" /> Admin password
              </label>
              <Input
                id="admin-password"
                ref={passwordRef}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (dialogError) setDialogError(null);
                }}
                disabled={deletingId !== null}
                placeholder="Required to delete"
                aria-invalid={dialogError !== null}
                className={cn(underlineField, dialogError && invalidField)}
              />
              <AnimatePresence>
                {dialogError && (
                  <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                    <ErrorLine>{dialogError}</ErrorLine>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <AlertDialogFooter>
              <AlertDialogCancel
                type="button"
                disabled={deletingId !== null}
                className="rounded-sm border-zinc-700 bg-transparent hover:bg-zinc-900"
              >
                Cancel
              </AlertDialogCancel>
              {/* A plain submit button, not AlertDialogAction: that one would close the dialog before the server answers. */}
              <Button
                type="submit"
                disabled={deletingId !== null}
                className="rounded-sm bg-rose-500 text-white hover:bg-rose-600"
              >
                {deletingId ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
                {deletingId ? "Deleting…" : "Delete"}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
