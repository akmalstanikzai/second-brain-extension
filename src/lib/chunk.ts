// Splits article text into overlapping, paragraph-aligned chunks.
// MiniLM's context is 256 word-pieces (~180 English words), so chunks are
// kept under that to avoid silent truncation by the tokenizer.

export const MAX_WORDS = 160;
const OVERLAP_WORDS = 30;
export const MAX_CHUNKS_PER_PAGE = 48;

export function chunkText(text: string, maxWords = MAX_WORDS, overlap = OVERLAP_WORDS): string[] {
  const paragraphs = text
    .split(/\n\s*\n|\r\n\s*\r\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 0);

  const chunks: string[] = [];
  let current: string[] = [];

  const flush = () => {
    if (current.length === 0) return;
    chunks.push(current.join(" "));
    // carry the tail forward so ideas spanning a boundary stay searchable
    current = overlap > 0 ? current.slice(-overlap) : [];
  };

  for (const para of paragraphs) {
    const words = para.split(" ");
    // a single huge paragraph: hard-split it
    if (words.length > maxWords) {
      for (const w of words) {
        current.push(w);
        if (current.length >= maxWords) flush();
      }
      continue;
    }
    if (current.length + words.length > maxWords) flush();
    current.push(...words);
  }
  // avoid emitting a final chunk that is only the overlap of the previous one
  if (current.length > overlap || chunks.length === 0) chunks.push(current.join(" "));

  return chunks.filter((c) => c.split(" ").length >= 8).slice(0, MAX_CHUNKS_PER_PAGE);
}

/** Fast non-cryptographic hash (FNV-1a) for change detection. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

export function countWords(text: string): number {
  const m = text.match(/\S+/g);
  return m ? m.length : 0;
}
