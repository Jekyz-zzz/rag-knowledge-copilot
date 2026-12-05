import { NextResponse } from "next/server";
import { retrieve, type RetrievedChunk } from "@/lib/retriever";
import { answerStream } from "@/lib/llm";
import { sanitizeHistory } from "@/lib/history";
import { supabaseServer } from "@/lib/supabase";
import { SOURCES_DELIMITER, type Source } from "@/lib/sources";

export const runtime = "nodejs";
export const maxDuration = 30;

function getQuestion(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const q = (value as Record<string, unknown>).question;
  return typeof q === "string" && q.trim() ? q.trim() : null;
}

export async function POST(req: Request) {
  try {
    const started = Date.now();

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const question = getQuestion(body);
    if (!question) {
      return NextResponse.json({ error: "question is required" }, { status: 400 });
    }
    const history = sanitizeHistory((body as Record<string, unknown>).history);
    if (history === null) {
      return NextResponse.json({ error: "history must be an array of { role, content }" }, { status: 400 });
    }

    // A follow-up like "what about his education?" has too little to search on by itself,
    // so the previous user question is included in the retrieval query.
    const previousQuestion = history.findLast((m) => m.role === "user")?.content;
    const retrievalQuery = previousQuestion ? `${previousQuestion}\n${question}` : question;
    const contexts: RetrievedChunk[] = await retrieve(retrievalQuery);

    const encoder = new TextEncoder();
    // Set by cancel() below when the client goes away (Stop button, closed tab, lost connection).
    let cancelled = false;
    const isAborted = () => cancelled || req.signal.aborted;

    const logQuery = async (answer: string) => {
      try {
        const { error } = await supabaseServer().from("queries").insert({
          question,
          answer,
          contexts: contexts.map((c) => ({ id: c.id, similarity: c.similarity })),
          latency_ms: Date.now() - started,
        });
        if (error) throw new Error(`Failed to log query: ${error.message}`);
      } catch (err) {
        console.error("DETAIL ERROR CHAT (query log):", err);
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        // enqueue() throws once the client has disconnected; treat that as an abort, not an error.
        const push = (text: string): boolean => {
          if (isAborted()) return false;
          try {
            controller.enqueue(encoder.encode(text));
            return true;
          } catch {
            cancelled = true;
            return false;
          }
        };

        // Only what actually reached the client is recorded.
        let fullAnswer = "";
        try {
          // answerStream is lazy: if the client already left during retrieval, Groq is never called.
          if (!isAborted()) {
            for await (const delta of answerStream(question, contexts, history)) {
              // Leaving the loop closes the Groq stream, so generation stops upstream too.
              if (!push(delta)) break;
              fullAnswer += delta;
            }
          }
        } catch (err) {
          // A real upstream failure (Groq, network). Errors here happen after the 200 response
          // has started, so the outer catch cannot see them: log them here.
          if (!isAborted()) {
            console.error("DETAIL ERROR CHAT (stream):", err);
            controller.error(err);
            return;
          }
        }

        if (isAborted()) {
          // Stopped by the user: still log the question and the partial answer for analytics.
          await logQuery(`[ABORTED] ${fullAnswer}`.trimEnd());
          return;
        }

        // Trailer: delimiter + the retrieved chunks, so the UI can render a Sources panel.
        const sources: Source[] = contexts.map(({ id, content, similarity }) => ({ id, content, similarity }));
        push(SOURCES_DELIMITER + JSON.stringify(sources));

        await logQuery(fullAnswer);
        try {
          controller.close();
        } catch {
          // Client disconnected right at the end: nothing left to close.
        }
      },
      cancel() {
        cancelled = true;
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  } catch (error) {
    console.error("DETAIL ERROR CHAT:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
