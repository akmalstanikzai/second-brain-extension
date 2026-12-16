// Downloads the int8-quantized all-MiniLM-L6-v2 model once, at build time, so
// the shipped extension works fully offline and never contacts a model hub.
import { mkdir, writeFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const MODEL = "Xenova/all-MiniLM-L6-v2";
const REVISION = "main";
const FILES = ["config.json", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json", "onnx/model_quantized.onnx"];

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(root, "models", MODEL);

for (const file of FILES) {
  const dest = path.join(outDir, file);
  try {
    if ((await stat(dest)).size > 0) {
      console.log(`✓ ${file} (cached)`);
      continue;
    }
  } catch {}
  const url = `https://huggingface.co/${MODEL}/resolve/${REVISION}/${file}`;
  process.stdout.write(`↓ ${file} … `);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, buf);
  console.log(`${(buf.length / 1048576).toFixed(1)} MB`);
}
console.log(`model ready in models/${MODEL}`);
