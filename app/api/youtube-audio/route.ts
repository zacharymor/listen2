import { getSession } from "../../../lib/auth";
import { AudioError, fetchPart, findAudio, forget, MAX_BYTES } from "../../../lib/youtube-audio";
import { parseYouTubeId } from "../../../lib/youtube";

export const maxDuration = 120;

// Vercel limits a function's response, so the browser asks for the audio in parts.
const PART_BYTES = 3 * 1024 * 1024;
// Fetched in pieces, so that what YouTube allows can be kept when it stops partway.
const PIECE_BYTES = 512 * 1024;

const fail = (message: string, status: number) => Response.json({ error: message }, { status });

export async function GET(request: Request) {
  if (!(await getSession())) return fail("Signed out", 401);
  const params = new URL(request.url).searchParams;
  const videoId = parseYouTubeId(params.get("url") ?? "");
  if (!videoId) return fail("That doesn't look like a YouTube video link.", 400);
  const start = Number(params.get("start") ?? 0);
  if (!Number.isSafeInteger(start) || start < 0 || start >= MAX_BYTES) return fail("Bad range.", 400);

  try {
    let source = await findAudio(videoId);
    const end = Math.min(start + PART_BYTES, source.size || start + PART_BYTES) - 1;
    let first = await fetchPart(source.url, start, Math.min(end, start + PIECE_BYTES - 1));
    if (first.status === 403 || first.status === 410) {
      // The stored address ran out: look it up again once.
      forget(videoId);
      source = await findAudio(videoId);
      first = await fetchPart(source.url, start, Math.min(end, start + PIECE_BYTES - 1));
    }
    if (!first.ok || !first.body) {
      console.error("YouTube stream refused", videoId, start, first.status);
      return fail("YouTube wouldn't give listen2 the audio for that video.", 502);
    }
    const url = source.url;
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          let response: Response = first;
          let at = start;
          while (true) {
            const bytes = new Uint8Array(await response.arrayBuffer());
            controller.enqueue(bytes);
            at += bytes.length;
            if (bytes.length === 0 || at > end) break;
            response = await fetchPart(url, at, Math.min(end, at + PIECE_BYTES - 1));
            if (!response.ok) {
              // Without a proof-of-origin token, YouTube stops after about the first megabyte,
              // a little over a minute of audio. listen2 uses what it was given and stops there.
              console.warn("YouTube stopped the audio", videoId, at, response.status);
              void response.body?.cancel().catch(() => undefined);
              break;
            }
          }
          controller.close();
        } catch (error) {
          console.error("YouTube stream broke", videoId, error);
          controller.error(error);
        }
      },
    });
    return new Response(body, {
      headers: {
        "content-type": source.mimeType,
        "cache-control": "no-store",
        "x-audio-total": String(source.size),
        "x-audio-title": encodeURIComponent(source.title),
        "x-audio-seconds": String(source.seconds),
      },
    });
  } catch (error) {
    if (error instanceof AudioError) return fail(error.message, error.status);
    console.error("YouTube audio failed", videoId, error);
    return fail("Something went wrong getting that video's audio.", 500);
  }
}
