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
