// Service worker: the router. Applies privacy rules to captured pages, keeps
// one offscreen document alive for the ML engine, and forwards requests to it.
import type { OffscreenRequest, Request, Response } from "./lib/messages";
import { getSettings } from "./lib/settings";
import { hostMatches, hostnameOf } from "./lib/url";
import { countWords } from "./lib/chunk";

const OFFSCREEN_PATH = "offscreen.html";
let creating: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  const url = chrome.runtime.getURL(OFFSCREEN_PATH);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  if (contexts.length > 0) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification: "Runs the on-device embedding model and vector index for semantic search.",
    })
    .finally(() => {
      creating = null;
    });
  await creating;
}

async function toOffscreen<T>(msg: OffscreenRequest): Promise<T> {
  await ensureOffscreen();
  const res = (await chrome.runtime.sendMessage(msg)) as Response<T> | undefined;
  if (!res) throw new Error("Engine did not respond");
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

async function setBadge(text: string, color = "#6d5dfc") {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
  if (text) setTimeout(() => chrome.action.setBadgeText({ text: "" }), 2500);
}

async function handle(msg: Request, sender: chrome.runtime.MessageSender): Promise<unknown> {
  if (msg.type === "PAGE_CAPTURED") {
    if (sender.tab?.incognito) return { status: "skipped", reason: "incognito" };
    const settings = await getSettings();
    const host = hostnameOf(msg.page.url);
    if (settings.paused) return { status: "skipped", reason: "paused" };
    if (settings.excludedDomains.some((d) => hostMatches(host, d))) return { status: "skipped", reason: "excluded domain" };
    if (countWords(msg.page.text) < settings.minWords) return { status: "skipped", reason: "too short" };

    const result = await toOffscreen<{ status: string }>({ target: "offscreen", type: "INDEX_PAGE", page: msg.page });
    if (result.status === "indexed") void setBadge("+");
    return result;
  }
  return toOffscreen({ target: "offscreen", ...msg });
}

chrome.runtime.onMessage.addListener((msg: Request & { target?: string }, sender, sendResponse) => {
  if (msg?.target === "offscreen") return false; // addressed to the engine, not us
  handle(msg, sender).then(
    (data) => sendResponse({ ok: true, data } satisfies Response),
    (err: unknown) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies Response),
  );
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
});
