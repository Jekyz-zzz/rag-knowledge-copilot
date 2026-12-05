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
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        // Errors here happen after the 200 response has started, so the outer
        // catch cannot see them: log them here.
        let fullAnswer = "";
        try {
          for await (const delta of answerStream(question, contexts, history)) {
            fullAnswer += delta;
            controller.enqueue(encoder.encode(delta));
          }
        } catch (err) {
          console.error("DETAIL ERROR CHAT (stream):", err);
          controller.error(err);
          return;
        }

        // Trailer: delimiter + the retrieved chunks, so the UI can render a Sources panel.
        const sources: Source[] = contexts.map(({ id, content, similarity }) => ({ id, content, similarity }));
        controller.enqueue(encoder.encode(SOURCES_DELIMITER + JSON.stringify(sources)));

        try {
          const { error } = await supabaseServer().from("queries").insert({
            question,
            answer: fullAnswer,
            contexts: contexts.map((c) => ({ id: c.id, similarity: c.similarity })),
            latency_ms: Date.now() - started,
          });
          if (error) throw new Error(`Failed to log query: ${error.message}`);
        } catch (err) {
          console.error("DETAIL ERROR CHAT (query log):", err);
        }

        controller.close();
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
