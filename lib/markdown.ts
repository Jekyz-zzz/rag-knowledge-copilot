// Shared by the client (Chat, Quiz) and the server (/api/chat): no server-only imports.

// Code spans and fenced blocks (including one still open mid-stream) are never rewritten.
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g;

/**
 * remark-math only understands $$...$$ here (single-dollar math is off so "$5" stays a price), but gpt-oss
 * often writes LaTeX as \(...\) and \[...\]. Convert those so Chat and Quiz render them with KaTeX:
 * \(...\) becomes inline $$...$$, \[...\] becomes a display block.
 */
export function normalizeMath(markdown: string): string {
  return markdown
    .split(CODE)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex: string) => `\n$$\n${tex.trim()}\n$$\n`)
            .replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex: string) => `$$${tex.trim()}$$`)
    )
    .join("");
}

// Matches "[n]" (not an existing link) and the "【n】" / "【n†L3-L5】" form gpt-oss sometimes emits.
// Also "[1, 2]" / "[1,2,3]": each number becomes its own pill.
const CITATION = /\[(\d+(?:\s*,\s*\d+)+)\](?!\()|\[(\d+)\](?!\()|【(\d+)(?:†[^】]*)?】/g;

// Turns citations into "[n](#cite-n)" links so the Markdown renderer hands them to CiteLink.
// Code spans, fenced blocks (including one still open mid-stream) and $$math$$ are left untouched,
// so an index like $$x_{[1]}$$ stays LaTeX. Single $ is plain text (prices), so "[1]" after "$5" still links.
export function linkCitations(markdown: string): string {
  return markdown
    // gpt-oss uses narrow no-break spaces (U+202F) in dates/numbers; Inter renders them almost invisibly.
    .replace(/ /g, " ")
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`|\$\$[\s\S]*?(?:\$\$|$))/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(CITATION, (_m, list: string | undefined, a: string | undefined, b: string | undefined) => {
            const nums = list ? list.split(",").map((x) => x.trim()) : [(a ?? b) as string];
            return nums.map((n) => `[${n}](#cite-${n})`).join("");
          })
    )
    .join("")
    // "[1][1]" / "[1] [1]" (same number, only spaces between) is one pill; text in between keeps them apart.
    .replace(/(\[(\d+)\]\(#cite-\2\))(?:[ \t]*\1)+/g, "$1");
}

// Source numbers the answer cites ("[1]", "[1, 2]", "【1】"), found with the same rules as the pills.
export function citedNumbers(answer: string, total: number): Set<number> {
  const out = new Set<number>();
  for (const m of linkCitations(normalizeMath(answer)).matchAll(/\]\(#cite-(\d+)\)/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= total) out.add(n);
  }
  return out;
}
