// On-device sentence embeddings with Transformers.js + ONNX Runtime (WASM).
// The model (all-MiniLM-L6-v2, int8-quantized, ~23 MB) and the ONNX runtime
// are bundled inside the extension, so nothing is ever downloaded at runtime
// and no code is loaded from a CDN (a Chrome Web Store requirement).
import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";

export const MODEL_ID = "Xenova/all-MiniLM-L6-v2";
export const EMBEDDING_DIM = 384;
const BATCH_SIZE = 16;

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = chrome.runtime.getURL("models/");
env.useBrowserCache = false;
// Transformers.js would otherwise turn the WASM loader into a blob: URL, which
// the extension CSP (script-src 'self') rightly refuses to execute.
env.useWasmCache = false;
const wasm = env.backends.onnx.wasm!;
wasm.wasmPaths = {
  mjs: chrome.runtime.getURL("wasm/ort-wasm-simd-threaded.asyncify.mjs"),
  wasm: chrome.runtime.getURL("wasm/ort-wasm-simd-threaded.asyncify.wasm"),
};
// Multi-threading needs cross-origin isolation, which offscreen documents lack.
wasm.numThreads = 1;

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;

export function loadModel(): Promise<FeatureExtractionPipeline> {
  extractorPromise ??= pipeline("feature-extraction", MODEL_ID, {
    dtype: "q8",
    device: "wasm",
  }).catch((err) => {
    extractorPromise = null; // allow a retry
    throw err;
  }) as Promise<FeatureExtractionPipeline>;
  return extractorPromise;
}

export function isModelLoaded(): boolean {
  return extractorPromise !== null;
}

/** Embeds texts into L2-normalized 384-dim vectors. */
export async function embed(texts: string[]): Promise<Float32Array[]> {
  const extractor = await loadModel();
  const out: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE);
    const tensor = await extractor(batch, { pooling: "mean", normalize: true });
    const data = tensor.data as Float32Array;
    for (let j = 0; j < batch.length; j++) {
      // copy so each vector owns its buffer (stored separately in IndexedDB)
      out.push(data.slice(j * EMBEDDING_DIM, (j + 1) * EMBEDDING_DIM));
    }
    tensor.dispose?.();
  }
  return out;
}
