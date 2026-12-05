"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CircleAlert, CircleCheck, FileText, FileUp, Inbox, KeyRound, LoaderCircle, RefreshCw, Trash2 } from "lucide-react";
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

export default function Upload() {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [status, setStatus] = useState<{ kind: "ok" | "error"; message: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  async function ingest(e: FormEvent) {
    e.preventDefault();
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
      setTitle("");
      setText("");
      setRefreshSignal((n) => n + 1);
    } catch (err) {
      setStatus({ kind: "error", message: err instanceof Error ? err.message : "Something went wrong" });
    } finally {
      setLoading(false);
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
              Paste text. It is split into overlapping chunks, embedded with Gemini, and stored in pgvector.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="doc-title" className="text-sm font-medium text-zinc-300">
                Title
              </label>
              <Input
                id="doc-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Jane Doe – CV"
                className={field}
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-baseline justify-between">
                <label htmlFor="doc-text" className="text-sm font-medium text-zinc-300">
                  Content
                </label>
                <span className="text-xs tabular-nums text-zinc-500">{text.length.toLocaleString()} chars</span>
              </div>
              <Textarea
                id="doc-text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Paste document text here…"
                rows={12}
                className={cn("resize-y font-mono text-xs leading-5", field)}
              />
            </div>
          </CardContent>

          <CardFooter className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <Button type="submit" disabled={loading || !title.trim() || !text.trim()} className={accentButton}>
              {loading ? <LoaderCircle className="animate-spin" /> : <FileUp />}
              {loading ? "Ingesting…" : "Ingest"}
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
                          <FileText className="h-4 w-4 shrink-0 text-zinc-500" />
                          <span className="truncate font-medium text-zinc-200" title={doc.title}>
                            {doc.title}
                          </span>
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
