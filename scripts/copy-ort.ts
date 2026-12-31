// Copies the runtime for the in-browser music model into public/, so listen2 serves it itself.
import { cpSync, mkdirSync } from "node:fs";

mkdirSync("public/ort", { recursive: true });
for (const name of ["ort-wasm-simd-threaded.asyncify", "ort-wasm-simd-threaded"]) {
  for (const type of ["mjs", "wasm"]) {
    cpSync(`node_modules/onnxruntime-web/dist/${name}.${type}`, `public/ort/${name}.${type}`);
  }
}
