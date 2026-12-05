"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CircleAlert,
  CircleCheck,
  FileText,
  FileUp,
  Globe,
  Inbox,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Trash2,
  Type,
  X,
} from "lucide-react";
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
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { DocumentSummary } from "@/app/api/documents/route";

const card = "border-zinc-800 bg-zinc-900/50 shadow-none";
const field =
  "border-zinc-800 bg-zinc-950/60 transition-colors placeholder:text-zinc-600 focus-visible:border-indigo-500/60 focus-visible:ring-4 focus-visible:ring-indigo-500/15";
const accentButton = "bg-indigo-500 text-white shadow-lg shadow-indigo-500/20 hover:bg-indigo-400";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

type Mode = "text" | "pdf" | "url";
const MODES: { value: Mode; label: string; icon: typeof Type }[] = [
  { value: "text", label: "Text", icon: Type },
  { value: "pdf", label: "PDF", icon: FileText },
  { value: "url", label: "URL", icon: Globe },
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
      setStatus({ kind: "error", message: err instanceof Error ? err.message : "Something went wrong" });
    } finally {
      if (phaseTimer.current) clearTimeout(phaseTimer.current);
      setPhase(null);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: "easeOut" }}
      className="mx-auto max-w-3xl space-y-6"
    >
      <Card className={card}>
        <form onSubmit={ingest}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <FileUp className="h-4 w-4 text-indigo-400" /> Ingest a document
            </CardTitle>
            <CardDescription>
              Add pasted text, a PDF, or a web page. It is split into overlapping chunks, embedded with Gemini, and
              stored in pgvector.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <Tabs
              value={mode}
              onValueChange={(v) => {
                if (isMode(v)) {
                  setMode(v);
                  setStatus(null);
                }
              }}
            >
              <TabsList className="mb-5 grid h-10 w-full grid-cols-3 border border-zinc-800 bg-zinc-950/60 p-1">
                {MODES.map(({ value, label, icon: Icon }) => (
                  <TabsTrigger
                    key={value}
                    value={value}
                    disabled={loading}
                    className="gap-1.5 text-zinc-400 data-[state=active]:bg-zinc-800 data-[state=active]:text-zinc-50"
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>

              {/* ── Text ── */}
              <TabsContent value="text" className="mt-0 space-y-4">
                <Field label="Title" htmlFor="text-title">
                  <Input
                    id="text-title"
                    value={textTitle}
                    onChange={(e) => setTextTitle(e.target.value)}
                    placeholder="e.g. Jane Doe – CV"
                    disabled={loading}
                    className={field}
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
                    className={cn("resize-y font-mono text-xs leading-5", field)}
                  />
                </Field>
              </TabsContent>

              {/* ── PDF ── */}
              <TabsContent value="pdf" className="mt-0 space-y-4">
                <Field label="Title" htmlFor="pdf-title" aside="Optional, defaults to the file name">
                  <Input
                    id="pdf-title"
                    value={pdfTitle}
                    onChange={(e) => setPdfTitle(e.target.value)}
                    placeholder={file ? file.name.replace(/\.pdf$/i, "") : "e.g. Annual report 2025"}
                    disabled={loading}
                    className={field}
                  />
                </Field>
                <Field label="PDF file" htmlFor="pdf-file">
                  <PdfDropzone file={file} onFile={setFile} disabled={loading} />
                </Field>
              </TabsContent>

              {/* ── URL ── */}
              <TabsContent value="url" className="mt-0 space-y-4">
                <Field label="Title" htmlFor="url-title" aside="Optional, defaults to the page title">
                  <Input
                    id="url-title"
                    value={urlTitle}
                    onChange={(e) => setUrlTitle(e.target.value)}
                    placeholder="e.g. RAG overview"
                    disabled={loading}
                    className={field}
                  />
                </Field>
                <Field label="Page URL" htmlFor="url-input">
                  <div className="relative">
                    <Globe className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                    <Input
                      id="url-input"
                      type="url"
                      inputMode="url"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://example.com/article"
                      disabled={loading}
                      aria-invalid={urlInvalid}
                      className={cn("pl-9", field, urlInvalid && "border-red-500/60 focus-visible:border-red-500/60")}
                    />
                  </div>
                  <p className={cn("text-xs", urlInvalid ? "text-red-400" : "text-zinc-500")}>
                    {urlInvalid
                      ? "Enter a full http:// or https:// URL."
                      : "Public HTML pages, plain text or PDF links. The main content is kept; scripts, styles and navigation are removed."}
                  </p>
                </Field>
              </TabsContent>
            </Tabs>
          </CardContent>

          <CardFooter className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <Button type="submit" disabled={loading || !ready} className={cn("min-w-[9rem]", accentButton)}>
              {loading ? <LoaderCircle className="animate-spin" /> : <FileUp />}
              {phase ?? "Ingest"}
            </Button>

            <AnimatePresence mode="wait">
              {status && (
                <motion.p
                  key={status.message}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className={cn(
                    "flex items-center gap-2 text-sm",
                    status.kind === "ok" ? "text-emerald-400" : "text-red-400"
                  )}
                >
                  {status.kind === "ok" ? (
                    <CircleCheck className="h-4 w-4 shrink-0" />
                  ) : (
                    <CircleAlert className="h-4 w-4 shrink-0" />
                  )}
                  {status.message}
                </motion.p>
              )}
            </AnimatePresence>
          </CardFooter>
        </form>
      </Card>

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
        <label htmlFor={htmlFor} className="text-sm font-medium text-zinc-300">
          {label}
        </label>
        {aside && <span className="text-xs text-zinc-500">{aside}</span>}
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
        <div className="flex items-center gap-3 rounded-lg border border-zinc-800 bg-zinc-950/60 px-4 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-red-500/20 bg-red-500/10">
            <FileText className="h-4 w-4 text-red-300" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-zinc-200">{file.name}</p>
            <p className="text-xs text-zinc-500">{formatSize(file.size)}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={clear}
            disabled={disabled}
            aria-label="Remove file"
            className="h-8 w-8 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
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
            "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 py-10 text-center transition-colors",
            dragging
              ? "border-indigo-400/70 bg-indigo-500/10"
              : "border-zinc-700 bg-zinc-950/40 hover:border-zinc-600 hover:bg-zinc-900/60",
            disabled && "pointer-events-none opacity-50"
          )}
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900">
            <FileUp className="h-5 w-5 text-indigo-400" />
          </div>
          <p className="text-sm text-zinc-300">
            Drop a PDF here or <span className="font-medium text-indigo-400 underline-offset-4 hover:underline">browse</span>
          </p>
          <p className="text-xs text-zinc-500">Up to 4 MB · text-based PDFs (scanned images can’t be read)</p>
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
      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-xs text-red-400">
          <CircleAlert className="h-3.5 w-3.5" /> {error}
        </p>
      )}
    </div>
  );
}

function SourceBadge({ type }: { type: string }) {
  const styles: Record<string, string> = {
    pdf: "border-red-500/25 bg-red-500/10 text-red-300",
    url: "border-sky-500/25 bg-sky-500/10 text-sky-300",
    text: "border-zinc-700 bg-zinc-800/80 text-zinc-400",
  };
  return (
    <span
      className={cn(
        "shrink-0 rounded border px-1.5 py-px font-mono text-[10px] font-medium uppercase tracking-wider",
        styles[type] ?? styles.text
      )}
    >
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
      const data = (await res.json()) as { documents?: DocumentSummary[]; error?: string };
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

  return (
    <Card className={card}>
      <CardHeader className="flex flex-row items-start justify-between space-y-0">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2 text-base">
            <FileText className="h-4 w-4 text-indigo-400" /> Ingested Documents
            {docs && docs.length > 0 && (
              <span className="rounded-full border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] font-medium tabular-nums text-zinc-300">
                {docs.length}
              </span>
            )}
          </CardTitle>
          <CardDescription>Everything the chat can search. Deleting a document also removes its chunks.</CardDescription>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => void load()}
          disabled={loading}
          aria-label="Refresh documents"
          className="text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
        >
          <RefreshCw className={cn(loading && "animate-spin")} />
        </Button>
      </CardHeader>

      <CardContent>
        {error && (
          <p className="mb-4 flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="break-words">{error}</span>
          </p>
        )}

        {initialLoad ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-4 rounded-lg border border-zinc-800/60 px-4 py-3">
                <div className="h-4 w-4 animate-pulse rounded bg-zinc-800" />
                <div className="h-3 flex-1 animate-pulse rounded bg-zinc-800" />
                <div className="h-3 w-16 animate-pulse rounded bg-zinc-800" />
                <div className="h-3 w-28 animate-pulse rounded bg-zinc-800" />
              </div>
            ))}
          </div>
        ) : docs && docs.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-zinc-800 px-6 py-12 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900">
              <Inbox className="h-5 w-5 text-zinc-500" />
            </div>
            <p className="text-sm font-medium text-zinc-300">No documents yet</p>
            <p className="mt-1 text-sm text-zinc-500">Ingest your first document above to start asking questions.</p>
          </div>
        ) : docs ? (
          <div className="overflow-hidden rounded-lg border border-zinc-800">
            <Table>
              <TableHeader>
                <TableRow className="border-zinc-800 bg-zinc-900/80 hover:bg-zinc-900/80">
                  <TableHead className="text-zinc-400">Title</TableHead>
                  <TableHead className="w-20 text-right text-zinc-400">Chunks</TableHead>
                  <TableHead className="hidden w-44 text-zinc-400 sm:table-cell">Ingested</TableHead>
                  <TableHead className="w-14" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {docs.map((doc) => {
                  const deleting = deletingId === doc.id;
                  return (
                    <TableRow
                      key={doc.id}
                      className={cn(
                        "border-zinc-800/70 transition-opacity hover:bg-zinc-800/30",
                        deleting && "pointer-events-none opacity-40"
                      )}
                    >
                      <TableCell className="max-w-0">
                        <div className="flex items-center gap-2.5">
                          {doc.source_type === "url" ? (
                            <Globe className="h-4 w-4 shrink-0 text-zinc-500" />
                          ) : (
                            <FileText className="h-4 w-4 shrink-0 text-zinc-500" />
                          )}
                          <span className="truncate font-medium text-zinc-200" title={doc.title}>
                            {doc.title}
                          </span>
                          <SourceBadge type={doc.source_type} />
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-zinc-400">{doc.chunk_count}</TableCell>
                      <TableCell className="hidden text-zinc-500 sm:table-cell">
                        {dateFormat.format(new Date(doc.created_at))}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${doc.title}`}
                          onClick={() => openDelete(doc)}
                          disabled={deletingId !== null}
                          className="h-8 w-8 text-red-400/80 hover:bg-red-500/10 hover:text-red-400"
                        >
                          {deleting ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        ) : null}
      </CardContent>

      <AlertDialog open={toDelete !== null} onOpenChange={(open) => !open && closeDelete()}>
        <AlertDialogContent
          className="border-zinc-800 bg-zinc-900"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            passwordRef.current?.focus();
          }}
        >
          <form onSubmit={(e) => void confirmDelete(e)} className="grid gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this document?</AlertDialogTitle>
              <AlertDialogDescription>
                <span className="font-medium text-zinc-200">“{toDelete?.title}”</span> and its{" "}
                {toDelete?.chunk_count ?? 0} chunks will be permanently removed. The chat will no longer be able to
                cite it. This can’t be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>

            <div className="space-y-2">
              <label htmlFor="admin-password" className="flex items-center gap-1.5 text-sm font-medium text-zinc-300">
                <KeyRound className="h-3.5 w-3.5 text-zinc-500" /> Admin password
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
                className={cn(field, dialogError && "border-red-500/60 focus-visible:border-red-500/60 focus-visible:ring-red-500/15")}
              />
              <AnimatePresence>
                {dialogError && (
                  <motion.p
                    role="alert"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="flex items-start gap-2 rounded-md border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-300"
                  >
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    {dialogError}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>

            <AlertDialogFooter>
              <AlertDialogCancel
                type="button"
                disabled={deletingId !== null}
                className="border-zinc-700 bg-transparent hover:bg-zinc-800"
              >
                Cancel
              </AlertDialogCancel>
              {/* A plain submit button, not AlertDialogAction: that one would close the dialog before the server answers. */}
              <Button type="submit" disabled={deletingId !== null} className="bg-red-500 text-white hover:bg-red-600">
                {deletingId ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
                {deletingId ? "Deleting…" : "Delete"}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
