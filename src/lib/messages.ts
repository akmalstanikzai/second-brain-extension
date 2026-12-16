// Typed message protocol shared by every part of the extension.
//
//   content script ──PAGE_CAPTURED──▶ background ──INDEX_PAGE──▶ offscreen (model + DB)
//   side panel     ──SEARCH/STATS…──▶ background ──forward────▶ offscreen
//
// The background service worker is the only router: it owns the offscreen
// document's lifecycle and applies privacy settings before anything is indexed.

export interface CapturedPage {
  url: string;
  title: string;
  siteName: string | null;
  excerpt: string | null;
  text: string;
  lang: string | null;
}

export interface PageRecord {
  id: string; // normalized URL
  url: string;
  title: string;
  siteName: string | null;
  excerpt: string | null;
  hash: string; // content hash, used to skip re-indexing unchanged pages
  wordCount: number;
  chunkCount: number;
  firstSeen: number;
  lastVisited: number;
  visitCount: number;
}

export interface ChunkRecord {
  id: string; // `${pageId}#${index}`
  pageId: string;
  index: number;
  text: string;
  vector: Float32Array; // L2-normalized embedding
}

export interface SearchHit {
  page: PageRecord;
  score: number; // cosine similarity of best chunk, with small recency/keyword boosts
  passages: { text: string; score: number }[];
}

export interface SearchResponse {
  hits: SearchHit[];
  tookMs: number;
  chunksScanned: number;
}

/** Extractive answer: the sentences from the hits that best answer the question. */
export interface AnswerResponse {
  hits: SearchHit[];
  sentences: { text: string; source: number; score: number }[]; // source = index into hits
  tookMs: number;
}

export interface Stats {
  pages: number;
  chunks: number;
  modelReady: boolean;
  bytesUsed: number | null;
}

export type IndexResult =
  | { status: "indexed"; chunks: number; ms: number }
  | { status: "unchanged" }
  | { status: "skipped"; reason: string };

export type Request =
  | { type: "PAGE_CAPTURED"; page: CapturedPage }
  | { type: "SEARCH"; query: string; limit?: number }
  | { type: "ANSWER"; query: string }
  | { type: "STATS" }
  | { type: "LIST_PAGES"; offset: number; limit: number }
  | { type: "DELETE_PAGE"; id: string }
  | { type: "DELETE_SITE"; hostname: string }
  | { type: "CLEAR_ALL" }
  | { type: "EXPORT" }
  | { type: "WARMUP" };

/** Messages the background forwards to the offscreen document. */
export type OffscreenRequest =
  | { target: "offscreen"; type: "INDEX_PAGE"; page: CapturedPage }
  | ({ target: "offscreen" } & Exclude<Request, { type: "PAGE_CAPTURED" }>);

export type Response<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

export async function send<T>(msg: Request): Promise<T> {
  const res = (await chrome.runtime.sendMessage(msg)) as Response<T> | undefined;
  if (!res) throw new Error("No response from background");
  if (!res.ok) throw new Error(res.error);
  return res.data;
}
