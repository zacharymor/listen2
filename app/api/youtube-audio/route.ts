import { AudioError, findAudio, forget, MAX_BYTES } from "../../../lib/youtube-audio";
import { parseYouTubeId } from "../../../lib/youtube";

export const maxDuration = 60;

// Vercel limits a function's response, so the browser asks for the audio in parts.
const PART_BYTES = 3 * 1024 * 1024;

const fail = (message: string, status: number) => Response.json({ error: message }, { status });

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const videoId = parseYouTubeId(params.get("url") ?? "");
  if (!videoId) return fail("That doesn't look like a YouTube video link.", 400);
  const start = Number(params.get("start") ?? 0);
  if (!Number.isSafeInteger(start) || start < 0 || start >= MAX_BYTES) return fail("Bad range.", 400);

  try {
    let source = await findAudio(videoId);
    const end = source.size ? Math.min(start + PART_BYTES, source.size) - 1 : start + PART_BYTES - 1;
    let response = await fetch(source.url, { headers: { range: `bytes=${start}-${end}` } });
    if (response.status === 403 || response.status === 410) {
      // The stored address ran out: look it up again once.
      forget(videoId);
      source = await findAudio(videoId);
      response = await fetch(source.url, { headers: { range: `bytes=${start}-${end}` } });
    }
    if (!response.ok || !response.body) {
      console.error("YouTube stream refused", videoId, response.status);
      return fail("YouTube wouldn't give listen2 the audio for that video.", 502);
    }
    const total = source.size || Number(response.headers.get("content-range")?.split("/")[1]) || 0;
    return new Response(response.body, {
      headers: {
        "content-type": source.mimeType,
        "cache-control": "no-store",
        "x-audio-total": String(total),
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
