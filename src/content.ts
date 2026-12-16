// Runs on every http(s) page. Waits until the user has actually spent time
// reading (tab visible for `dwellSeconds`), extracts the main article text
// with Mozilla Readability, and hands it to the background worker.
import { isProbablyReaderable, Readability } from "@mozilla/readability";
import type { CapturedPage, Request } from "./lib/messages";
import { getSettings } from "./lib/settings";

const MAX_CHARS = 60_000; // ~10k words — enough for long-form, bounded for cost

let trackedUrl = location.href;
let captured = false;
let visibleMs = 0;
let lastTick = Date.now();

function looksSensitive(): boolean {
  // Never index pages that ask for credentials or payment details.
  return !!document.querySelector(
    'input[type="password"], input[autocomplete^="cc-"], input[name*="card" i][name*="number" i]',
  );
}

function extract(): CapturedPage | null {
  if (looksSensitive()) return null;
  if (!isProbablyReaderable(document, { minContentLength: 400, minScore: 20 })) return null;

  const article = new Readability(document.cloneNode(true) as Document, {
    charThreshold: 400,
  }).parse();
  if (!article?.textContent) return null;

  // Readability's textContent loses paragraph breaks; rebuild them from its HTML
  // so the chunker can split on paragraph boundaries.
  const holder = document.createElement("div");
  holder.innerHTML = article.content ?? "";
  holder.querySelectorAll("p, h1, h2, h3, h4, li, pre, blockquote, tr").forEach((el) => {
    el.append("\n\n");
  });
  const text = (holder.textContent ?? article.textContent)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_CHARS);

  return {
    url: location.href,
    title: (article.title || document.title || location.hostname).trim(),
    siteName: article.siteName ?? null,
    excerpt: article.excerpt ?? null,
    text,
    lang: article.lang ?? document.documentElement.lang ?? null,
  };
}

async function tick() {
  const now = Date.now();
  if (document.visibilityState === "visible" && document.hasFocus()) visibleMs += now - lastTick;
  lastTick = now;

  // Single-page apps change URL without reloading: restart the dwell timer.
  if (trackedUrl !== location.href) {
    trackedUrl = location.href;
    visibleMs = 0;
    captured = false;
  }
  if (captured) return;

  const { dwellSeconds, paused } = await getSettings();
  if (paused || visibleMs < dwellSeconds * 1000) return;

  captured = true; // attempt once per URL
  const page = extract();
  if (!page) return;
  const msg: Request = { type: "PAGE_CAPTURED", page };
  chrome.runtime.sendMessage(msg).catch(() => {
    /* extension reloaded or worker asleep — harmless */
  });
}

if (window.top === window) {
  const timer = setInterval(() => {
    // After the extension is reloaded, orphaned content scripts lose access to
    // chrome.* APIs — stop quietly instead of throwing every second.
    if (!chrome.runtime?.id) return clearInterval(timer);
    tick().catch(() => clearInterval(timer));
  }, 1000);
}
