<p align="center"><img src="public/icons/icon128.png" width="72" alt="" /></p>

<h1 align="center">Second Brain</h1>

<p align="center"><b>Semantic search over everything you've read, running 100% in your browser.</b><br/>
No servers · No API keys · No tracking · Works offline</p>

---

You read hundreds of articles, docs and threads, and then can't find *that one page* again because you only remember what it was **about**, not its title. Second Brain quietly indexes the pages you actually read and lets you search them by meaning:

> *"that post about why Postgres uses MVCC instead of locks"* → finds it, even though those words never appear in its title.

It can also **answer questions about your reading history** with cited sources, using Chrome's built-in on-device LLM (Gemini Nano).

## Features

- **Semantic search.** It's a full retrieval pipeline that runs locally: Readability extraction, paragraph-aware chunking, MiniLM sentence embeddings, then exact cosine top-k search.
- **Ask your history, on any hardware.** The extension picks the best answer mode for the device:
  - **Generative (RAG):** when Chrome's built-in Prompt API (Gemini Nano) is available, retrieved passages are passed to it and it streams an answer with clickable `[1]` `[2]` citations.
  - **Extractive:** on devices that can't run Gemini Nano (under 16 GB RAM, no dedicated GPU), the same embedding model scores every sentence of the retrieved passages against the question. It then picks the best ones with Maximal Marginal Relevance (relevant but not redundant), and adds the preceding sentence when one depends on it ("This is why…"). An answer takes about 300 ms and needs no extra model.
- **Indexes what you actually read.** A page is captured only after it has been visible and focused for N seconds (8 by default), so passing tabs and app screens aren't indexed.
- **Private by design:**
  - Incognito tabs, pages with password or credit-card fields, and a configurable domain blocklist are never indexed.
  - The model and runtime are bundled with the extension, so it makes zero network requests.
  - You can delete any page or site, export everything to JSON, or wipe the whole index.
- **Smart re-indexing.** URLs are normalized (tracking params removed) and content-hashed, so revisiting a page updates its visit stats without re-embedding it.
- **Single-page app aware.** The dwell timer resets on client-side navigations.

## Architecture

```
 ┌───────────────┐  PAGE_CAPTURED   ┌──────────────────┐  INDEX_PAGE / SEARCH  ┌──────────────────────────────┐
 │ content.ts    │ ───────────────▶ │ background.ts    │ ────────────────────▶ │ offscreen document ("brain") │
 │ dwell timer   │                  │ (service worker) │                       │  • Transformers.js + ONNX    │
 │ Readability   │                  │ privacy filters  │ ◀──────────────────── │    Runtime (WASM)            │
 └───────────────┘                  │ message router   │                       │  • MiniLM-L6 int8 embeddings │
                                    └──────────────────┘                       │  • in-memory vector index    │
 ┌───────────────┐   SEARCH / STATS          ▲                                 │  • IndexedDB persistence     │
 │ side panel    │ ──────────────────────────┘                                 └──────────────────────────────┘
 │ search · ask  │──▶ Chrome Prompt API (Gemini Nano, on-device) for RAG answers
 └───────────────┘
```

**Why an offscreen document?** MV3 service workers are killed after about 30 s of inactivity and don't support the dynamic `import()` that ONNX Runtime needs. A single offscreen document keeps the model and the vectors warm in memory, while the service worker stays a thin router.

**Why brute-force search instead of an approximate (ANN) index?** All vectors live in one contiguous `Float32Array` and are L2-normalized, so similarity is a tight dot-product loop with a size-k min-heap. At personal-history scale (tens of thousands of passages) an exact scan takes milliseconds. An ANN index would add memory, complexity and recall loss for no visible gain.

**Ranking.** Page score = best passage cosine + a small bonus for several matching passages + a small bonus for literal keyword overlap (embeddings struggle with rare names and acronyms) + a small recency bonus.

## Performance

Measured on a laptop CPU (Chromium 156, WASM backend, 1 thread):

| Metric | Result |
|---|---|
| End-to-end query in the extension (embed the query + rank) | **10–25 ms** |
| Raw vector scan, 100k passages × 384 dims (`npm test` benchmark) | **~115 ms** |
| Indexing a 3,200-word article (30 passages, runs in the background) | ~4.3 s |
| Model size (int8 quantized all-MiniLM-L6-v2) | 22 MB, bundled |
| Storage per indexed page (typical article) | ~10 KB |

Example from the end-to-end test. The queries share almost no words with the article titles:

| Query | Top result | Score |
|---|---|---|
| "why readers don't block writers in a database" | How PostgreSQL Handles Concurrent Transactions | 0.71 |
| "letting dough rise overnight in the fridge" | A Beginner's Guide to Baking Sourdough Bread | 0.63 |
| "compile-time memory safety without pauses" | Why Rust Doesn't Need a Garbage Collector | 0.54 |
| "online banking password" (only a login page matches, and it was never indexed) | *no results* | — |

Extractive **Ask** on a machine without Gemini Nano:

> **Q:** why don't readers block writers in postgres?
> **A:** Readers that started earlier keep seeing the old version, while new readers see the new one. This is why readers never block writers and writers never block readers. **[1]** · *322 ms*

<p align="center"><img src="docs/screenshot-search.png" width="320" alt="Search results in the side panel" />&nbsp;&nbsp;<img src="docs/screenshot-library.png" width="320" alt="Library of indexed pages" /></p>

## Getting started

```bash
npm install
npm run fetch-model   # one-time: downloads all-MiniLM-L6-v2 (int8) into models/
npm run build         # outputs dist/
```

Then open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select `dist/`.
Open the side panel with the toolbar icon or **Alt+Shift+B**.

```bash
npm run dev        # rebuild on change
npm test           # unit tests (chunking, URL normalization, vector index + benchmark)
npm run typecheck
npm run package    # zip dist/ for the Chrome Web Store
```

**Requirements:** Chrome 138 or newer. Everything works on any hardware. Generated answers in the **Ask** tab additionally use Chrome's built-in AI (Gemini Nano) where the device supports it, and extractive answers are used everywhere else.

## Tech stack

TypeScript · Chrome Extension Manifest V3 (service worker, offscreen document, side panel) · Transformers.js / ONNX Runtime Web (WASM) · IndexedDB · Chrome Prompt API · Mozilla Readability · esbuild

## Roadmap

- [ ] Int8 vector quantization (4× smaller index in memory)
- [ ] WebGPU embedding backend with WASM fallback (indexing is the slowest step today)
- [ ] Hybrid BM25 + vector retrieval with reciprocal-rank fusion
- [ ] Import existing browser history and bookmarks
- [ ] Topic clustering of your reading ("what have I been learning about?")

## License

MIT
