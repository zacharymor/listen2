import { AutoProcessor, ClapAudioModelWithProjection, env } from "@huggingface/transformers";
import { normalize, SIZE } from "./sonic";

// Runs the CLAP music model in the browser, off the main thread, so that songs are never uploaded.
const MODEL_ID = "Xenova/larger_clap_music_and_speech";
const REVISION = "e9fd5ac1dbf3280936a7fc3ec8a020453ff184db";

// Served by listen2 (see scripts/copy-ort.ts) rather than a public CDN.
env.backends.onnx.wasm!.wasmPaths = `${self.location.origin}/ort/`;

let ready: ReturnType<typeof load> | undefined;
async function load() {
  const [processor, model] = await Promise.all([
    AutoProcessor.from_pretrained(MODEL_ID, { revision: REVISION }),
    ClapAudioModelWithProjection.from_pretrained(MODEL_ID, {
      revision: REVISION,
      dtype: "q8",
      device: "wasm",
      progress_callback: (event) => {
        if (event.status === "progress" && event.file.endsWith(".onnx")) {
          self.postMessage({ type: "loading", percent: Math.round(event.progress) });
        }
      },
    }),
  ]);
  return { processor, model };
}

self.onmessage = async ({ data: windows }: MessageEvent<Float32Array[]>) => {
  try {
    const { processor, model } = await (ready ??= load());
    const sum = new Array<number>(SIZE).fill(0);
    for (const [i, audio] of windows.entries()) {
      self.postMessage({ type: "listening", part: i + 1, parts: windows.length });
      const { audio_embeds } = await model(await processor(audio));
      normalize(Array.from(audio_embeds.data as Float32Array)).forEach((value, k) => (sum[k]! += value));
    }
    self.postMessage({ type: "done", embedding: normalize(sum) });
  } catch (error) {
    ready = undefined;
    console.error("Listening failed", error);
    self.postMessage({ type: "error" });
  }
};
