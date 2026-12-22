// Conversation history sent from the Chat UI to /api/chat. Safe to import on the client.

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** Longest question /api/chat accepts; the Chat input enforces it too. Questions, not documents, go here. */
export const MAX_QUESTION_CHARS = 500;
export const QUESTION_TOO_LONG_MESSAGE = "Question is too long.";

/** Only the most recent messages are sent to the model (5 exchanges). */
export const MAX_HISTORY_MESSAGES = 10;
const MAX_MESSAGE_CHARS = 4000;

// "[2]", "[1, 2]" or "【2】" / "【2†L3-L5】". Old citation numbers point at an earlier turn's sources,
// not at the CONTEXT of the current request, so they are removed from history.
const CITATION = /\s?(?:\[\d+(?:\s*,\s*\d+)*\]|【\d+[^】]*】)/g;

function isChatMessage(value: unknown): value is ChatMessage {
  if (typeof value !== "object" || value === null) return false;
  const m = value as Record<string, unknown>;
  return (m.role === "user" || m.role === "assistant") && typeof m.content === "string";
}

/**
 * Validates and normalizes untrusted history from a request body.
 * Returns null if `value` is present but not an array; malformed entries are dropped.
 */
export function sanitizeHistory(value: unknown): ChatMessage[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;

  return value
    .filter(isChatMessage)
    .map((m) => {
      const text = m.role === "assistant" ? m.content.replace(CITATION, "") : m.content;
      return { role: m.role, content: text.trim().slice(0, MAX_MESSAGE_CHARS) };
    })
    .filter((m) => m.content.length > 0)
    .slice(-MAX_HISTORY_MESSAGES);
}
