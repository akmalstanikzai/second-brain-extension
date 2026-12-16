import { send, type AnswerResponse, type PageRecord, type SearchHit, type SearchResponse, type Stats } from "../lib/messages";
import { queryTerms } from "../lib/extract";
import { getSettings, saveSettings } from "../lib/settings";
import { hostnameOf } from "../lib/url";
import { aiAvailability, askStream } from "./ai";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

// ---------- helpers ----------
function timeAgo(ts: number): string {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return "just now";
  const units: [number, string][] = [[60, "min"], [3600, "h"], [86400, "d"], [604800, "w"], [2629800, "mo"], [31557600, "y"]];
  let label = "min";
  let div = 60;
  for (const [d, l] of units) if (s >= d) { div = d; label = l; }
  return `${Math.floor(s / div)} ${label} ago`;
}

function faviconUrl(pageUrl: string): string {
  const u = new URL(chrome.runtime.getURL("/_favicon/"));
  u.searchParams.set("pageUrl", pageUrl);
  u.searchParams.set("size", "32");
  return u.toString();
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Highlight query words inside a passage (safe: escapes first). */
function highlight(text: string, query: string): string {
  const terms = queryTerms(query);
  let html = escapeHtml(text);
  if (terms.length) {
    const re = new RegExp(`\\b(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\w*`, "gi");
    html = html.replace(re, "<mark>$&</mark>");
  }
  return html;
}

/** Open the URL in an existing tab if one is open, otherwise a new tab. */
async function openUrl(url: string) {
  const [existing] = await chrome.tabs.query({ url: url.split("#")[0] });
  if (existing?.id) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId) await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

function renderHit(hit: SearchHit, query: string, num?: number): HTMLLIElement {
  const li = ($<HTMLTemplateElement>("#result-tpl").content.firstElementChild!.cloneNode(true)) as HTMLLIElement;
  const a = li.querySelector<HTMLAnchorElement>(".title")!;
  a.href = hit.page.url;
  a.textContent = hit.page.title;
  if (num) a.insertAdjacentHTML("afterbegin", `<span class="num">${num}</span>`);
  a.addEventListener("click", (e) => {
    e.preventDefault();
    void openUrl(hit.page.url);
  });
  li.querySelector<HTMLImageElement>(".fav")!.src = faviconUrl(hit.page.url);
  li.querySelector(".host")!.textContent = hit.page.siteName || hostnameOf(hit.page.url);
  li.querySelector(".when")!.textContent = timeAgo(hit.page.lastVisited);
  li.querySelector(".score")!.textContent = `${Math.round(Math.min(1, hit.score) * 100)}%`;
  // The indexer prepends "Title. " to a page's first passage (helps title search);
  // the title is already shown above, so drop it from the preview.
  const passage = hit.passages[0]?.text ?? "";
  const prefix = `${hit.page.title}. `;
  li.querySelector(".passage")!.innerHTML = highlight(passage.startsWith(prefix) ? passage.slice(prefix.length) : passage, query);
  return li;
}

// ---------- tabs ----------
document.querySelectorAll<HTMLButtonElement>(".tab").forEach((btn) =>
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => {
      b.classList.toggle("active", b === btn);
      b.setAttribute("aria-selected", String(b === btn));
    });
    document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === `panel-${btn.dataset.tab}`));
    if (btn.dataset.tab === "library") void loadLibrary(true);
    if (btn.dataset.tab === "settings") void loadSettings();
    if (btn.dataset.tab === "ask") void checkAi();
    $<HTMLInputElement>(`#${btn.dataset.tab}-input`)?.focus();
  }),
);

// ---------- status ----------
async function refreshStats() {
  try {
    const s = await send<Stats>({ type: "STATS" });
    $("#status").textContent = `${s.pages.toLocaleString()} pages · ${s.chunks.toLocaleString()} passages`;
    if (s.bytesUsed != null) $("#storage").textContent = `Storage used: ${(s.bytesUsed / 1048576).toFixed(1)} MB`;
  } catch (e) {
    $("#status").textContent = "engine starting…";
  }
}

// ---------- search ----------
const searchInput = $<HTMLInputElement>("#search-input");
let searchSeq = 0;
let debounce: number | undefined;

async function runSearch(query: string) {
  const seq = ++searchSeq;
  const list = $("#search-results");
  const empty = $("#search-empty");
  if (!query.trim()) {
    list.replaceChildren();
    $("#search-meta").textContent = "";
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  $("#search-meta").textContent = "Searching…";
  try {
    const res = await send<SearchResponse>({ type: "SEARCH", query, limit: 15 });
    if (seq !== searchSeq) return; // a newer query superseded this one
    list.replaceChildren(...res.hits.map((h) => renderHit(h, query)));
    $("#search-meta").textContent = res.hits.length
      ? `${res.hits.length} result${res.hits.length === 1 ? "" : "s"} · searched ${res.chunksScanned.toLocaleString()} passages in ${res.tookMs} ms`
      : res.chunksScanned === 0
        ? "Nothing indexed yet — browse some articles first."
        : "No matches.";
  } catch (e) {
    if (seq === searchSeq) $("#search-meta").textContent = `Error: ${(e as Error).message}`;
  }
}

searchInput.addEventListener("input", () => {
  clearTimeout(debounce);
  debounce = window.setTimeout(() => void runSearch(searchInput.value), 250);
});
$("#search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  clearTimeout(debounce);
  void runSearch(searchInput.value);
});
document.querySelectorAll<HTMLButtonElement>(".chip").forEach((c) =>
  c.addEventListener("click", () => {
    searchInput.value = c.dataset.q ?? "";
    void runSearch(searchInput.value);
  }),
);

// ---------- ask (RAG) ----------
let askAbort: AbortController | null = null;

async function checkAi() {
  const notice = $("#ai-notice");
  const a = await aiAvailability();
  if (a === "unavailable") {
    notice.hidden = false;
    notice.textContent =
      "Chrome's built-in AI isn't available on this device, so answers are built from the most relevant sentences in your pages (extractive mode).";
  } else if (a === "downloadable" || a === "downloading") {
    notice.hidden = false;
    notice.textContent = "The first question downloads Chrome's on-device model (one time, handled by Chrome).";
  } else {
    notice.hidden = true;
  }
  return a;
}

$("#ask-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const question = $<HTMLInputElement>("#ask-input").value.trim();
  if (!question) return;
  askAbort?.abort();
  askAbort = new AbortController();
  const { signal } = askAbort;

  const answer = $("#answer");
  const sources = $("#sources");
  answer.hidden = false;
  answer.className = "answer loading";
  answer.textContent = "Searching your history…";
  sources.replaceChildren();

  try {
    const ai = await checkAi();

    // No on-device LLM: answer extractively with the embedding model instead.
    if (ai === "unavailable") {
      const res = await send<AnswerResponse>({ type: "ANSWER", query: question });
      if (signal.aborted) return;
      sources.replaceChildren(...res.hits.map((h, i) => renderHit(h, question, i + 1)));
      answer.className = "answer";
      if (res.hits.length === 0) {
        answer.textContent = "I couldn't find anything related in your history.";
      } else if (res.sentences.length === 0) {
        answer.textContent = "No sentence answers this directly, but these pages look related:";
      } else {
        renderExtractive(answer, res, question);
      }
      return;
    }

    const res = await send<SearchResponse>({ type: "SEARCH", query: question, limit: 5 });
    if (signal.aborted) return;
    const hits = res.hits;
    sources.replaceChildren(...hits.map((h, i) => renderHit(h, question, i + 1)));
    if (hits.length === 0) {
      answer.className = "answer";
      answer.textContent = "I couldn't find anything related in your history.";
      return;
    }

    let text = "";
    answer.textContent = "Thinking…";
    for await (const delta of askStream(question, hits, (f) => (answer.textContent = `Downloading on-device model… ${Math.round(f * 100)}%`), signal)) {
      text += delta;
      // render citations [n] as links to the matching source
      answer.innerHTML = escapeHtml(text).replace(/\[(\d+)\]/g, (m, n) =>
        Number(n) >= 1 && Number(n) <= hits.length ? `<a class="cite" data-i="${Number(n) - 1}">[${n}]</a>` : m,
      );
    }
    answer.className = "answer";
    answer.querySelectorAll<HTMLAnchorElement>(".cite").forEach((c) =>
      c.addEventListener("click", () => void openUrl(hits[Number(c.dataset.i)].page.url)),
    );
  } catch (err) {
    if (signal.aborted) return;
    answer.className = "answer";
    answer.textContent = `Couldn't generate an answer: ${(err as Error).message}`;
  }
});

function renderExtractive(el: HTMLElement, res: AnswerResponse, question: string) {
  const list = document.createElement("ul");
  list.className = "extract";
  for (const s of res.sentences) {
    const li = document.createElement("li");
    li.innerHTML = `${highlight(s.text, question)} <a class="cite" title="${escapeHtml(res.hits[s.source].page.title)}">[${s.source + 1}]</a>`;
    li.querySelector(".cite")!.addEventListener("click", () => void openUrl(res.hits[s.source].page.url));
    list.append(li);
  }
  const note = document.createElement("p");
  note.className = "mode";
  note.textContent = `Key sentences from your pages · on-device extractive mode · ${res.tookMs} ms`;
  el.replaceChildren(list, note);
}

// ---------- library ----------
const PAGE_SIZE = 40;
let libOffset = 0;

async function loadLibrary(reset: boolean) {
  if (reset) {
    libOffset = 0;
    $("#library").replaceChildren();
  }
  const pages = await send<PageRecord[]>({ type: "LIST_PAGES", offset: libOffset, limit: PAGE_SIZE });
  libOffset += pages.length;
  for (const p of pages) {
    const li = document.createElement("li");
    li.innerHTML = `<img class="fav" width="16" height="16" alt="" />
      <div class="info"><a href="#"></a><small></small></div>
      <button class="icon-btn" title="Remove from index" aria-label="Remove from index">✕</button>`;
    li.querySelector<HTMLImageElement>("img")!.src = faviconUrl(p.url);
    const a = li.querySelector("a")!;
    a.textContent = p.title;
    a.title = p.url;
    a.addEventListener("click", (e) => {
      e.preventDefault();
      void openUrl(p.url);
    });
    li.querySelector("small")!.textContent = `${hostnameOf(p.url)} · ${timeAgo(p.lastVisited)} · ${p.wordCount.toLocaleString()} words`;
    li.querySelector("button")!.addEventListener("click", async () => {
      await send({ type: "DELETE_PAGE", id: p.id });
      li.remove();
      void refreshStats();
    });
    $("#library").append(li);
  }
  $("#library-more").hidden = pages.length < PAGE_SIZE;
  if (libOffset === 0) $("#library").innerHTML = `<li class="muted">Nothing indexed yet.</li>`;
}
$("#library-more").addEventListener("click", () => void loadLibrary(false));

// ---------- settings ----------
async function loadSettings() {
  const s = await getSettings();
  $<HTMLInputElement>("#set-paused").checked = s.paused;
  $<HTMLInputElement>("#set-dwell").value = String(s.dwellSeconds);
  $<HTMLInputElement>("#set-minwords").value = String(s.minWords);
  $<HTMLTextAreaElement>("#set-excluded").value = s.excludedDomains.join("\n");
  void refreshStats();
}

$("#save-settings").addEventListener("click", async () => {
  await saveSettings({
    paused: $<HTMLInputElement>("#set-paused").checked,
    dwellSeconds: Math.max(0, Number($<HTMLInputElement>("#set-dwell").value) || 0),
    minWords: Math.max(0, Number($<HTMLInputElement>("#set-minwords").value) || 0),
    excludedDomains: $<HTMLTextAreaElement>("#set-excluded")
      .value.split(/\s+/)
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean),
  });
  const saved = $("#saved");
  saved.hidden = false;
  setTimeout(() => (saved.hidden = true), 1500);
});

$("#export").addEventListener("click", async () => {
  const data = await send<unknown>({ type: "EXPORT" });
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `readback-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$("#clear").addEventListener("click", async () => {
  if (!confirm("Delete every indexed page and passage? This cannot be undone.")) return;
  await send({ type: "CLEAR_ALL" });
  void refreshStats();
  void loadLibrary(true);
});

// ---------- boot ----------
void refreshStats();
setInterval(() => void refreshStats(), 5000);
// Load the model in the background so the first search is fast.
send({ type: "WARMUP" }).then(() => void refreshStats()).catch(() => {});
