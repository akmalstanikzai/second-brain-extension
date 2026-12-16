// Extractive question answering: the fallback "Ask" mode for devices without
// Chrome's built-in LLM. Instead of generating text, it picks the few sentences
// from the retrieved passages that best answer the question, using the same
// embedding model as search. Pure functions — no browser APIs — so it's testable.

/** Splits a passage into sentences, dropping fragments too short or long to be useful. */
export function splitSentences(text: string, minChars = 30, maxChars = 400): string[] {
  return text
    .replace(/\s+/g, " ")
    // split after . ! ? (optionally followed by a closing quote/bracket) when the
    // next sentence starts with an uppercase letter, digit or quote
    .split(/(?<=[.!?]["')\]]?)\s+(?=["'(\[]?[A-Z0-9])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= minChars && s.length <= maxChars && /[a-z]/i.test(s));
}

export interface Candidate {
  text: string;
  source: number; // index of the page (search hit) the sentence came from
  vector: Float32Array; // L2-normalized
  prev?: string; // the sentence before it in the passage, for context
}

// Sentences opening like this lean on the one before ("This is why…").
const ANAPHORIC = /^(this|that|these|those|it|its|they|their|so|thus|therefore|hence|as a result|which)\b/i;

export interface Picked {
  text: string;
  source: number;
  score: number;
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function keywordOverlap(text: string, terms: string[]): number {
  if (terms.length === 0) return 0;
  const t = text.toLowerCase();
  return terms.filter((w) => t.includes(w)).length / terms.length;
}

const STOPWORDS = new Set(
  "the and for are but not you all any can had her was one our out has his how its may new now old see two who did get him let say she too use what when where which why with about from have into that this they them then than there these those will would could should does your".split(
    " ",
  ),
);

export function queryTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\W+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

/**
 * Maximal Marginal Relevance: greedily picks sentences that are relevant to the
 * query but not redundant with sentences already picked.
 *   score(s) = λ·relevance(s) − (1−λ)·max similarity(s, picked)
 */
export function selectSentences(
  query: Float32Array,
  terms: string[],
  candidates: Candidate[],
  opts: { max?: number; lambda?: number; minRelevance?: number } = {},
): Picked[] {
  const { max = 3, lambda = 0.75, minRelevance = 0.3 } = opts;
  const relevance = candidates.map((c) => dot(query, c.vector) + 0.1 * keywordOverlap(c.text, terms));
  const best = Math.max(...relevance, 0);
  // relative cutoff keeps the answer focused when one sentence is a clear winner
  const floor = Math.max(minRelevance, best * 0.7);

  const picked: number[] = [];
  const pool = candidates.map((_, i) => i).filter((i) => relevance[i] >= floor);
  while (picked.length < max && pool.length > 0) {
    let bestIdx = -1;
    let bestScore = -Infinity;
    for (const i of pool) {
      const redundancy = picked.length ? Math.max(...picked.map((j) => dot(candidates[i].vector, candidates[j].vector))) : 0;
      if (redundancy > 0.9) continue; // near-duplicate (e.g. from chunk overlap)
      const mmr = lambda * relevance[i] - (1 - lambda) * redundancy;
      if (mmr > bestScore) {
        bestScore = mmr;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    picked.push(bestIdx);
    pool.splice(pool.indexOf(bestIdx), 1);
  }

  const pickedTexts = new Set(picked.map((i) => candidates[i].text));
  return picked.map((i) => {
    const c = candidates[i];
    // add the preceding sentence when this one can't stand on its own
    const text = c.prev && ANAPHORIC.test(c.text) && !pickedTexts.has(c.prev) ? `${c.prev} ${c.text}` : c.text;
    return { text, source: c.source, score: relevance[i] };
  });
}
