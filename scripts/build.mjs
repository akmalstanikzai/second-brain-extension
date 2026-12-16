// Bundles the extension into dist/ with esbuild.
//   node scripts/build.mjs           one-off production build
//   node scripts/build.mjs --watch   rebuild on change
import { build, context } from "esbuild";
import { cp, mkdir, rm, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, "dist");
const watch = process.argv.includes("--watch");

const ORT_FILES = ["ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm"];

async function copyStatic() {
  await cp(path.join(root, "public"), dist, { recursive: true });
  await cp(path.join(root, "src/sidepanel/sidepanel.html"), path.join(dist, "sidepanel.html"));
  await cp(path.join(root, "src/sidepanel/sidepanel.css"), path.join(dist, "sidepanel.css"));
  await cp(path.join(root, "src/offscreen/offscreen.html"), path.join(dist, "offscreen.html"));
  // ONNX Runtime's WASM binary + loader are served from the extension itself.
  await mkdir(path.join(dist, "wasm"), { recursive: true });
  for (const f of ORT_FILES) {
    await cp(path.join(root, "node_modules/onnxruntime-web/dist", f), path.join(dist, "wasm", f));
  }
  try {
    await access(path.join(root, "models"));
    await cp(path.join(root, "models"), path.join(dist, "models"), { recursive: true });
  } catch {
    console.warn("⚠  models/ not found — run `npm run fetch-model` first");
  }
}

const common = {
  bundle: true,
  target: "chrome138",
  platform: "browser",
  sourcemap: watch ? "inline" : false,
  minify: !watch,
  legalComments: "none",
  logLevel: "info",
};

const configs = [
  // Content scripts can't be ES modules → IIFE.
  { ...common, entryPoints: { content: "src/content.ts" }, format: "iife", outdir: dist },
  {
    ...common,
    entryPoints: {
      background: "src/background.ts",
      offscreen: "src/offscreen/offscreen.ts",
      sidepanel: "src/sidepanel/sidepanel.ts",
    },
    format: "esm",
    outdir: dist,
    // onnxruntime-web is loaded from wasm/ at runtime, not inlined
    external: ["*.wasm"],
  },
];

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await copyStatic();

if (watch) {
  for (const c of configs) await (await context(c)).watch();
  console.log("watching for changes…");
} else {
  await Promise.all(configs.map((c) => build(c)));
  console.log("✓ built to dist/");
}
