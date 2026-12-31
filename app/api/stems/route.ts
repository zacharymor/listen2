import { Client, FileData } from "@gradio/client";
import { MODELS, progressText, SPACE, stemError, stemUrls } from "../../../lib/stem-fission";

// Splits a clip with Stem Fission using listen2's own Hugging Face key, which has more GPU time
// than anonymous visitors. The browser uploads the clip to the demo first, so only its path comes
// here, because Vercel limits the size of a request.
export const maxDuration = 300;

const token = () => {
  const value = process.env.HF_TOKEN?.trim();
  return value?.startsWith("hf_") ? (value as `hf_${string}`) : undefined;
};

export function GET() {
  return Response.json({ enabled: Boolean(token()) });
}

export async function POST(request: Request) {
  const hfToken = token();
  if (!hfToken) return Response.json({ error: "No Hugging Face key is set up." }, { status: 501 });

  const body = await request.json().catch(() => null);
  const path = typeof body?.path === "string" ? body.path : "";
  const model = MODELS.find((name) => name === body?.model);
  const length = Number(body?.length);
  if (!path || path.length > 500 || path.includes("..") || !model || !(length >= 10 && length <= 60)) {
    return Response.json({ error: "Bad request." }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: object) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      try {
        const app = await Client.connect(SPACE, { token: hfToken, events: ["data", "status"] });
        const job = app.submit("/separate", [new FileData({ path, orig_name: "clip.wav" }), model, "high", length]);
        let last = "";
        for await (const message of job) {
          if (message.type === "status") {
            if (typeof message.message === "string" && message.message) last = message.message;
            if (message.stage === "error") throw new Error(stemError(last));
            if (message.stage === "pending" || message.stage === "generating") {
              send({ type: "status", text: progressText(message) });
            }
          }
          if (message.type === "data") {
            const stems = stemUrls(message.data);
            if (stems.length === 0) throw new Error("Stem Fission didn't send any stems back.");
            send({ type: "done", stems });
            controller.close();
            return;
          }
        }
        throw new Error(last ? `Stem Fission stopped: ${last}` : "Stem Fission stopped before it finished.");
      } catch (error) {
        console.error("Stem Fission failed", error);
        send({ type: "error", message: error instanceof Error ? error.message : "Stem Fission failed." });
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
}
