// Wire format shared by /api/chat (server) and components/Chat.tsx (client):
//   <answer text, streamed>  +  SOURCES_DELIMITER  +  JSON.stringify(Source[])
// Keep this file free of server-only imports: the client bundle imports it.

export const SOURCES_DELIMITER = "\n\n__SOURCES__\n\n";

export interface Source {
  id: string;
  content: string;
  similarity: number;
  /** Title of the source document. Missing in chats saved before it existed. */
  title?: string;
  /**
   * Character ranges [start, end) of `content` quoted as evidence for the answer.
   * undefined: not cited (or no quotes were looked up, e.g. older chats); []: cited, but no quote matched.
   */
  marks?: [number, number][];
}

function isSource(value: unknown): value is Source {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === "string" && typeof v.content === "string" && typeof v.similarity === "number";
}

export interface ParsedChatStream {
  answer: string;
  /** null until the delimiter and a complete JSON payload have arrived. */
  sources: Source[] | null;
}

/**
 * Splits the raw stream received so far into the answer and the sources.
 * Safe to call on partial input: while streaming, a trailing partial delimiter
 * (e.g. "\n\n__SOU") is hidden so it never flashes in the UI.
 */
export function parseChatStream(raw: string): ParsedChatStream {
  const at = raw.indexOf(SOURCES_DELIMITER);
  if (at === -1) {
    for (let len = Math.min(SOURCES_DELIMITER.length - 1, raw.length); len > 0; len--) {
      if (raw.endsWith(SOURCES_DELIMITER.slice(0, len))) {
        return { answer: raw.slice(0, -len), sources: null };
      }
    }
    return { answer: raw, sources: null };
  }

  const answer = raw.slice(0, at);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(at + SOURCES_DELIMITER.length));
  } catch {
    return { answer, sources: null }; // JSON still arriving
  }
  return { answer, sources: Array.isArray(parsed) ? parsed.filter(isSource) : [] };
}
