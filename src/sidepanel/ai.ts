// "Ask your history" — retrieval-augmented generation with Chrome's built-in
// Prompt API (Gemini Nano, on-device). Retrieval comes from our own vector
// search; the model only sees the top passages, each tagged with a source id
// so the answer can cite [1], [2]…
import type { SearchHit } from "../lib/messages";

// Minimal typings for the Prompt API (shipped in Chrome 138+ for extensions).
type Availability = "unavailable" | "downloadable" | "downloading" | "available";
interface LMSession {
  promptStreaming(input: string, opts?: { signal?: AbortSignal }): ReadableStream<string>;
  destroy(): void;
}
interface LMStatic {
  availability(opts?: object): Promise<Availability>;
  create(opts?: object): Promise<LMSession>;
}
declare global {
  // eslint-disable-next-line no-var
  var LanguageModel: LMStatic | undefined;
}

const LANG_OPTS = {
  expectedInputs: [{ type: "text", languages: ["en"] }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
};

export async function aiAvailability(): Promise<Availability> {
  if (!globalThis.LanguageModel) return "unavailable";
  try {
    return await globalThis.LanguageModel.availability(LANG_OPTS);
  } catch {
    return "unavailable";
  }
}

const SYSTEM_PROMPT = `You answer questions using ONLY the numbered sources from the user's own browsing history.
Rules:
- Cite sources inline like [1] or [2][3] right after the claim they support.
- If the sources don't contain the answer, say so plainly and suggest what to search for instead.
- Be concise: at most 2 short paragraphs or a short bulleted list.`;

const MAX_CONTEXT_CHARS = 6000; // Gemini Nano has a small context window

export function buildContext(hits: SearchHit[]): string {
  let out = "";
  hits.forEach((h, i) => {
    const block = `[${i + 1}] ${h.page.title} (${new URL(h.page.url).hostname})\n${h.passages
      .slice(0, 2)
      .map((p) => p.text)
      .join("\n…\n")}\n\n`;
    if (out.length + block.length <= MAX_CONTEXT_CHARS) out += block;
  });
  return out;
}

export async function* askStream(
  question: string,
  hits: SearchHit[],
  onDownload: (fraction: number) => void,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const LM = globalThis.LanguageModel;
  if (!LM) throw new Error("Chrome's built-in AI (Prompt API) isn't available in this browser.");

  const session = await LM.create({
    ...LANG_OPTS,
    initialPrompts: [{ role: "system", content: SYSTEM_PROMPT }],
    signal,
    monitor(m: EventTarget) {
      m.addEventListener("downloadprogress", (e) => onDownload((e as ProgressEvent).loaded));
    },
  });
  try {
    const prompt = `Sources:\n${buildContext(hits)}\nQuestion: ${question}`;
    const reader = session.promptStreaming(prompt, { signal }).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      yield value; // chunks are deltas in current Chrome
    }
  } finally {
    session.destroy();
  }
}
