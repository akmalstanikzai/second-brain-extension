// Unit tests for the pure logic (no browser needed): `npm test`
import { test } from "node:test";
import assert from "node:assert/strict";
import { chunkText, MAX_CHUNKS_PER_PAGE, MAX_WORDS, hashText, countWords } from "../src/lib/chunk.ts";
import { VectorIndex } from "../src/lib/vector-index.ts";
import { normalizeUrl, hostMatches, hostnameOf } from "../src/lib/url.ts";

import { splitSentences, selectSentences, queryTerms } from "../src/lib/extract.ts";

const words = (n: number, w = "word") => Array.from({ length: n }, (_, i) => `${w}${i}`).join(" ");

test("chunkText keeps chunks under the model's word budget", () => {
  const text = [words(100, "a"), words(120, "b"), words(500, "c"), words(40, "d")].join("\n\n");
  const chunks = chunkText(text);
  assert.ok(chunks.length >= 5);
  for (const c of chunks) assert.ok(countWords(c) <= MAX_WORDS, `chunk too long: ${countWords(c)}`);
  // every source word survives chunking
  const all = new Set(chunks.join(" ").split(" "));
  for (const w of text.split(/\s+/)) assert.ok(all.has(w), `lost word ${w}`);
});

test("chunkText overlaps consecutive chunks", () => {
  const chunks = chunkText(words(400));
  const tail = chunks[0].split(" ").slice(-10).join(" ");
  assert.ok(chunks[1].startsWith(tail.split(" ")[0]) || chunks[1].includes(tail));
});

test("chunkText caps chunks per page and drops fragments", () => {
  assert.equal(chunkText(words(20_000)).length, MAX_CHUNKS_PER_PAGE);
  assert.deepEqual(chunkText("too short"), []);
});

test("hashText is stable and sensitive to changes", () => {
  assert.equal(hashText("hello"), hashText("hello"));
  assert.notEqual(hashText("hello"), hashText("hellp"));
});

test("normalizeUrl strips tracking params, hashes and trailing slashes", () => {
  assert.equal(
    normalizeUrl("https://ex.com/post/?utm_source=x&b=2&a=1&fbclid=z#section"),
    "https://ex.com/post?a=1&b=2",
  );
  assert.equal(normalizeUrl("https://ex.com/"), "https://ex.com/");
});

test("hostMatches covers subdomains but not lookalikes", () => {
  assert.ok(hostMatches("mail.google.com", "google.com"));
  assert.ok(hostMatches("google.com", "*.google.com"));
  assert.ok(!hostMatches("notgoogle.com", "google.com"));
  assert.equal(hostnameOf("https://www.example.org/x"), "example.org");
});

function unit(v: number[]): Float32Array {
  const n = Math.hypot(...v);
  return Float32Array.from(v, (x) => x / n);
}

test("VectorIndex returns exact top-k by cosine similarity", () => {
  const idx = new VectorIndex(3, 2); // tiny capacity forces growth
  idx.add({ id: "a#0", pageId: "a", text: "x" }, unit([1, 0, 0]));
  idx.add({ id: "b#0", pageId: "b", text: "y" }, unit([0, 1, 0]));
  idx.add({ id: "c#0", pageId: "c", text: "z" }, unit([1, 1, 0]));
  idx.add({ id: "d#0", pageId: "d", text: "w" }, unit([0, 0, 1]));
  const res = idx.search(unit([1, 0.1, 0]), 2);
  assert.deepEqual(res.map((r) => r.chunk.id), ["a#0", "c#0"]);
  assert.ok(res[0].score > res[1].score);
});

test("VectorIndex removePages keeps remaining rows consistent", () => {
  const idx = new VectorIndex(2);
  idx.add({ id: "a#0", pageId: "a", text: "" }, unit([1, 0]));
  idx.add({ id: "b#0", pageId: "b", text: "" }, unit([0, 1]));
  idx.add({ id: "a#1", pageId: "a", text: "" }, unit([1, 1]));
  idx.removePages(new Set(["a"]));
  assert.equal(idx.size, 1);
  const [top] = idx.search(unit([0, 1]), 1);
  assert.equal(top.chunk.id, "b#0");
  assert.ok(Math.abs(top.score - 1) < 1e-6);
});

test("VectorIndex search over 100k vectors is fast", () => {
  const dim = 384;
  const n = 100_000;
  const idx = new VectorIndex(dim, n);
  const v = new Float32Array(dim);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < dim; j++) v[j] = Math.sin(i * 31 + j);
    idx.add({ id: `p${i}#0`, pageId: `p${i}`, text: "" }, v);
  }
  const q = new Float32Array(dim).fill(1 / Math.sqrt(dim));
  const t0 = performance.now();
  idx.search(q, 50);
  const ms = performance.now() - t0;
  console.log(`  100k × 384-dim brute-force search: ${ms.toFixed(1)} ms`);
  assert.ok(ms < 500);
});

test("splitSentences splits on sentence boundaries and drops fragments", () => {
  const s = splitSentences(
    'PostgreSQL uses MVCC to avoid read locks. Readers never block writers! Is vacuum needed? Yes. "Quoted sentences work too," she said. Version 2.5 shipped in 2024 with a new planner.',
  );
  assert.ok(s.includes("PostgreSQL uses MVCC to avoid read locks."));
  assert.ok(s.includes('"Quoted sentences work too," she said.'));
  assert.ok(s.includes("Version 2.5 shipped in 2024 with a new planner."), "decimal point is not a boundary");
  assert.ok(!s.includes("Yes."), "too-short fragment dropped");
});

test("selectSentences picks relevant, non-redundant sentences", () => {
  const q = unit([1, 0, 0]);
  const cands = [
    { text: "very relevant answer sentence", source: 0, vector: unit([1, 0.05, 0]) },
    { text: "near duplicate of the relevant one", source: 1, vector: unit([1, 0.06, 0]) },
    { text: "relevant from a different angle", source: 1, vector: unit([0.8, 0, 0.6]) },
    { text: "completely unrelated sentence", source: 2, vector: unit([0, 0, 1]) },
  ];
  const picked = selectSentences(q, [], cands, { max: 3 });
  const texts = picked.map((p) => p.text);
  assert.equal(texts[0], "very relevant answer sentence");
  assert.ok(!texts.includes("near duplicate of the relevant one"), "MMR removes near-duplicates");
  assert.ok(texts.includes("relevant from a different angle"));
  assert.ok(!texts.includes("completely unrelated sentence"), "below relevance floor");
});

test("queryTerms drops stopwords and short words", () => {
  assert.deepEqual(queryTerms("What did I read about the Rust borrow checker?"), ["read", "rust", "borrow", "checker"]);
});

test("selectSentences adds the previous sentence to context-dependent ones", () => {
  const q = unit([1, 0]);
  const [p] = selectSentences(q, [], [
    { text: "This is why readers never block writers.", source: 0, vector: unit([1, 0]), prev: "Old row versions stay visible to earlier transactions." },
  ]);
  assert.equal(p.text, "Old row versions stay visible to earlier transactions. This is why readers never block writers.");
});
