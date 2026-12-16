// The "brain": a hidden offscreen document that keeps the embedding model and
// the in-memory vector index warm. MV3 service workers can't host ONNX/WASM
// reliably (no dynamic import, killed after 30s idle), so all ML work lives here.
import { chunkText, countWords, hashText } from "../lib/chunk";
import { queryTerms, selectSentences, splitSentences } from "../lib/extract";
import * as db from "../lib/db";
import { EMBEDDING_DIM, embed, isModelLoaded, loadModel } from "../lib/embedder";
import type {
  AnswerResponse,
  CapturedPage,
  ChunkRecord,
  IndexResult,
  OffscreenRequest,
  PageRecord,
  Response,
  SearchHit,
  SearchResponse,
  Stats,
} from "../lib/messages";
import { hostMatches, hostnameOf, normalizeUrl } from "../lib/url";
import { VectorIndex } from "../lib/vector-index";

const index = new VectorIndex(EMBEDDING_DIM);
let pageCache = new Map<string, PageRecord>();
let loaded: Promise<void> | null = null;

/** Loads every stored vector into memory once per offscreen-document lifetime. */
function ensureLoaded(): Promise<void> {
  loaded ??= (async () => {
    const t0 = performance.now();
    const [pages, chunks] = await Promise.all([db.allPages(), db.allChunks()]);
    pageCache = new Map(pages.map((p) => [p.id, p]));
    for (const c of chunks) index.add({ id: c.id, pageId: c.pageId, text: c.text }, c.vector);
    console.info(`[second-brain] loaded ${chunks.length} chunks / ${pages.length} pages in ${Math.round(performance.now() - t0)} ms`);
  })();
  return loaded;
}

// Serialize writes so two pages finishing at once can't interleave.
let writeQueue: Promise<unknown> = Promise.resolve();
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.catch(() => undefined);
  return run;
}

async function indexPage(page: CapturedPage): Promise<IndexResult> {
  await ensureLoaded();
  const id = normalizeUrl(page.url);
  const hash = hashText(page.text);
  const now = Date.now();
  const existing = pageCache.get(id);

  if (existing && existing.hash === hash) {
    const updated = { ...existing, lastVisited: now, visitCount: existing.visitCount + 1, title: page.title };
    await db.putPage(updated);
    pageCache.set(id, updated);
    return { status: "unchanged" };
  }

  const t0 = performance.now();
  // Prepend the title to the first chunk so title-only queries still match.
  const pieces = chunkText(page.text);
  if (pieces.length === 0) return { status: "skipped", reason: "no usable text" };
  pieces[0] = `${page.title}. ${pieces[0]}`;
  const vectors = await embed(pieces);

  const record: PageRecord = {
    id,
    url: page.url,
    title: page.title,
    siteName: page.siteName,
    excerpt: page.excerpt,
    hash,
    wordCount: countWords(page.text),
    chunkCount: pieces.length,
    firstSeen: existing?.firstSeen ?? now,
    lastVisited: now,
    visitCount: (existing?.visitCount ?? 0) + 1,
  };
  const chunks: ChunkRecord[] = pieces.map((text, i) => ({
    id: `${id}#${i}`,
    pageId: id,
    index: i,
    text,
    vector: vectors[i],
  }));

  await db.replacePage(record, chunks);
  index.removePages(new Set([id]));
  for (const c of chunks) index.add({ id: c.id, pageId: id, text: c.text }, c.vector);
  pageCache.set(id, record);

  return { status: "indexed", chunks: chunks.length, ms: Math.round(performance.now() - t0) };
}

const DAY = 86_400_000;
const MIN_SCORE = 0.2; // below this, MiniLM matches are essentially unrelated

async function search(query: string, limit = 12, queryVector?: Float32Array): Promise<SearchResponse> {
  await ensureLoaded();
  const t0 = performance.now();
  const q = query.trim();
  if (!q || index.size === 0) return { hits: [], tookMs: 0, chunksScanned: index.size };

  const qv = queryVector ?? (await embed([q]))[0];
  const candidates = index.search(qv, Math.min(200, Math.max(60, limit * 8)));
  const terms = q.toLowerCase().split(/\W+/).filter((t) => t.length > 2);

  // Group chunk hits into pages. Page score = best chunk, plus small boosts for
  // (a) several matching passages, (b) literal keyword overlap — embeddings are
  // weak on rare names and acronyms — and (c) recency.
  const byPage = new Map<string, SearchHit>();
  for (const { chunk, score } of candidates) {
    const page = pageCache.get(chunk.pageId);
    if (!page) continue;
    let hit = byPage.get(page.id);
    if (!hit) {
      hit = { page, score: 0, passages: [] };
      byPage.set(page.id, hit);
    }
    hit.passages.push({ text: chunk.text, score });
  }

  const now = Date.now();
  for (const hit of byPage.values()) {
    hit.passages.sort((a, b) => b.score - a.score);
    const best = hit.passages[0].score;
    const extra = hit.passages.slice(1, 4).reduce((s, p) => s + Math.max(0, p.score - 0.2) * 0.1, 0);
    const haystack = (hit.page.title + " " + hit.passages[0].text).toLowerCase();
    const keyword = terms.length ? (terms.filter((t) => haystack.includes(t)).length / terms.length) * 0.06 : 0;
    const recency = 0.03 * Math.exp(-(now - hit.page.lastVisited) / (30 * DAY));
    hit.score = best + extra + keyword + recency;
    hit.passages = hit.passages.slice(0, 3);
  }

  // Drop noise: absolute floor, plus anything far below the best match.
  const ranked = [...byPage.values()].sort((a, b) => b.score - a.score);
  const cutoff = Math.max(MIN_SCORE, (ranked[0]?.score ?? 0) * 0.5);
  const hits = ranked.filter((h) => h.score >= cutoff).slice(0, limit);
  return { hits, tookMs: Math.round(performance.now() - t0), chunksScanned: index.size };
}

const MAX_ANSWER_SOURCES = 4;
const MAX_CANDIDATE_SENTENCES = 48; // bounds embedding cost (~a few ms each)

/** Extractive QA: retrieve pages, then pick the sentences that best answer the question. */
async function answer(query: string): Promise<AnswerResponse> {
  const t0 = performance.now();
  const q = query.trim();
  if (!q) return { hits: [], sentences: [], tookMs: 0 };
  const [qv] = await embed([q]);
  const { hits } = await search(q, MAX_ANSWER_SOURCES, qv);

  const seen = new Set<string>();
  const found: { text: string; source: number; prev?: string }[] = [];
  hits.forEach((hit, source) => {
    for (const passage of hit.passages.slice(0, 2)) {
      // the indexer prepends "Title. " to a page's first chunk — strip it here
      const prefix = `${hit.page.title}. `;
      const body = passage.text.startsWith(prefix) ? passage.text.slice(prefix.length) : passage.text;
      const sentences = splitSentences(body);
      sentences.forEach((s, i) => {
        const key = s.toLowerCase();
        if (seen.has(key) || found.length >= MAX_CANDIDATE_SENTENCES) return;
        seen.add(key);
        found.push({ text: s, source, prev: sentences[i - 1] });
      });
    }
  });

  const vectors = found.length ? await embed(found.map((f) => f.text)) : [];
  const candidates = found.map((f, i) => ({ ...f, vector: vectors[i] }));
  const sentences = selectSentences(qv, queryTerms(q), candidates);
  return { hits, sentences, tookMs: Math.round(performance.now() - t0) };
}

async function deletePages(ids: string[]) {
  await ensureLoaded();
  await db.deletePages(ids);
  index.removePages(new Set(ids));
  for (const id of ids) pageCache.delete(id);
  return { deleted: ids.length };
}

async function handle(msg: OffscreenRequest): Promise<unknown> {
  switch (msg.type) {
    case "INDEX_PAGE":
      return serialized(() => indexPage(msg.page));
    case "SEARCH":
      return search(msg.query, msg.limit);
    case "ANSWER":
      return answer(msg.query);
    case "STATS": {
      await ensureLoaded();
      const est = await navigator.storage?.estimate?.().catch(() => null);
      const stats: Stats = {
        pages: pageCache.size,
        chunks: index.size,
        modelReady: isModelLoaded(),
        bytesUsed: est?.usage ?? null,
      };
      return stats;
    }
    case "LIST_PAGES":
      return db.listPages(msg.offset, msg.limit);
    case "DELETE_PAGE":
      return serialized(() => deletePages([msg.id]));
    case "DELETE_SITE":
      return serialized(async () => {
        await ensureLoaded();
        const ids = [...pageCache.values()].filter((p) => hostMatches(hostnameOf(p.url), msg.hostname)).map((p) => p.id);
        return deletePages(ids);
      });
    case "CLEAR_ALL":
      return serialized(async () => {
        await db.clearAll();
        index.clear();
        pageCache.clear();
        return { cleared: true };
      });
    case "EXPORT": {
      await ensureLoaded();
      const chunks = await db.allChunks();
      return {
        exportedAt: new Date().toISOString(),
        model: "Xenova/all-MiniLM-L6-v2",
        pages: [...pageCache.values()].map((p) => ({
          ...p,
          chunks: chunks.filter((c) => c.pageId === p.id).sort((a, b) => a.index - b.index).map((c) => c.text),
        })),
      };
    }
    case "WARMUP":
      await Promise.all([ensureLoaded(), loadModel()]);
      return { ready: true };
  }
}

chrome.runtime.onMessage.addListener((msg: OffscreenRequest, _sender, sendResponse) => {
  if (msg?.target !== "offscreen") return false;
  handle(msg).then(
    (data) => sendResponse({ ok: true, data } satisfies Response),
    (err: unknown) => {
      console.error("[second-brain]", err);
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies Response);
    },
  );
  return true; // keep the channel open for the async response
});
