export interface Chunk {
  content: string;
  index: number;
}

// Paragraph-based chunker: packs paragraphs up to maxChars and carries the
// last `overlap` characters of each chunk into the next one.
export function chunkText(text: string, maxChars = 1200, overlap = 200): Chunk[] {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    // A single paragraph longer than maxChars is hard-split so no chunk is unbounded.
    .flatMap((p) => {
      if (p.length <= maxChars) return [p];
      const parts: string[] = [];
      for (let i = 0; i < p.length; i += maxChars) parts.push(p.slice(i, i + maxChars));
      return parts;
    });

  const chunks: Chunk[] = [];
  let current = "";

  const push = (content: string) => {
    const trimmed = content.trim();
    if (trimmed.length > 0) chunks.push({ content: trimmed, index: chunks.length });
  };

  for (const para of paragraphs) {
    const candidate = current ? `${current}\n\n${para}` : para;
    if (candidate.length <= maxChars || !current) {
      current = candidate;
      continue;
    }
    push(current);
    const tail = overlap > 0 ? current.slice(-overlap) : "";
    current = tail ? `${tail}\n\n${para}` : para;
  }
  push(current);

  return chunks;
}
