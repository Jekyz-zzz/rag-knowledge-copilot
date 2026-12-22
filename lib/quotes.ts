// Maps the verbatim quotes from extractQuotes() (lib/llm.ts) onto character ranges of the source chunk,
// for <mark> highlights in the Sources panel. Pure string work, safe on client and server.

/** Quotes shorter than this (after normalization) are too generic to highlight. */
export const MIN_QUOTE_CHARS = 15;

const DOUBLE_QUOTES = /[“”„‟″«»]/;
const SINGLE_QUOTES = /[‘’‚‛′`]/;

interface Normalized {
  text: string;
  /** For each char of `text`: its [start, end) in the original string. */
  spans: [number, number][];
}

// Whitespace runs become one space, letters lowercase, curly quotes straight. Every normalized char
// remembers where it came from, so a match can be mapped back to the original offsets.
function normalize(input: string): Normalized {
  let text = "";
  const spans: [number, number][] = [];
  let i = 0;
  for (const ch of input) {
    const start = i;
    i += ch.length;
    if (/\s/.test(ch)) {
      if (text.endsWith(" ")) {
        spans[spans.length - 1][1] = i;
      } else {
        text += " ";
        spans.push([start, i]);
      }
      continue;
    }
    const mapped = DOUBLE_QUOTES.test(ch) ? '"' : SINGLE_QUOTES.test(ch) ? "'" : ch.toLowerCase();
    for (const c of mapped) {
      text += c;
      spans.push([start, i]);
    }
  }
  return { text, spans };
}

// The model sometimes wraps a quote in quotation marks or elides with "..."; each piece is matched alone.
function quotePieces(quote: string): string[] {
  return quote
    .split(/\s*(?:\.\.\.|…)\s*/)
    .map((p) => normalize(p).text.trim().replace(/^["']+|["']+$/g, "").trim())
    .filter((p) => p.length >= MIN_QUOTE_CHARS);
}

/** Sorted, non-overlapping [start, end) ranges of `content` that the quotes match. Unmatched quotes are dropped. */
export function matchQuotes(content: string, quotes: string[]): [number, number][] {
  const { text, spans } = normalize(content);
  const ranges: [number, number][] = [];
  for (const quote of quotes) {
    for (const piece of quotePieces(quote)) {
      const at = text.indexOf(piece);
      if (at === -1) continue;
      ranges.push([spans[at][0], spans[at + piece.length - 1][1]]);
    }
  }
  return mergeRanges(ranges);
}

function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [start, end] of sorted) {
    const last = out[out.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

/** Keeps only well-formed ranges inside `length`, sorted and merged. For marks read back from storage. */
export function validMarks(marks: unknown, length: number): [number, number][] | undefined {
  if (!Array.isArray(marks)) return undefined;
  const ok = marks.filter(
    (m): m is [number, number] =>
      Array.isArray(m) &&
      m.length === 2 &&
      Number.isInteger(m[0]) &&
      Number.isInteger(m[1]) &&
      m[0] >= 0 &&
      m[0] < m[1] &&
      m[1] <= length
  );
  return mergeRanges(ok);
}
