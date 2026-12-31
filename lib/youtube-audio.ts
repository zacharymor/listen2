import "server-only";
import vm from "node:vm";
import { Constants, Innertube, Platform, UniversalCache, type Types } from "youtubei.js";

// YouTube scrambles stream addresses with code from its own player script. youtubei.js finds
// that code; this runs it in a separate context with a time limit.
Platform.shim.eval = async (data, env) => {
  const args = [env.n ?? "", env.sp ?? "", env.sig ?? ""].map((value) => JSON.stringify(String(value)));
  const code = `${data.output}\nprocess(${args.join(", ")});`;
  return vm.runInNewContext(code, { URL, URLSearchParams }, { timeout: 5_000 });
};

export const MAX_SECONDS = 15 * 60;
export const MAX_BYTES = 25 * 1024 * 1024;

// Clients tried in order. Some need no proof-of-origin token for audio.
const CLIENTS: Types.InnerTubeClient[] = ["ANDROID_VR", "IOS", "TV", "WEB_EMBEDDED", "MWEB"];

export type AudioSource = {
  url: string;
  mimeType: string;
  size: number;
  title: string;
  seconds: number;
  // True when YouTube only allows the first part of the file.
  limited: boolean;
};

// What YouTube serves without a proof-of-origin token, a little over a minute of audio.
const FIRST_BYTES = 1024 * 1024;

let innertube: Promise<Innertube> | undefined;
const getInnertube = () =>
  (innertube ??= withTimeout(
    Innertube.create({ cache: new UniversalCache(false), retrieve_player: true }),
    15_000,
    "YouTube session",
  ).catch((error) => {
    innertube = undefined;
    throw error;
  }));

// Stream addresses last a few hours. Kept briefly so that the parts of one download reuse them.
const found = new Map<string, { source: AudioSource; at: number }>();
const KEEP_MS = 10 * 60_000;

export class AudioError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

export async function findAudio(videoId: string): Promise<AudioSource> {
  const cached = found.get(videoId);
  if (cached && Date.now() - cached.at < KEEP_MS) return cached.source;

  const yt = await getInnertube();
  const reasons: string[] = [];
  let limited: AudioSource | undefined;
  for (const client of CLIENTS) {
    try {
      const began = Date.now();
      const info = await withTimeout(yt.getBasicInfo(videoId, { client }), 10_000, "video info");
      const status = info.playability_status?.status;
      if (status && status !== "OK") {
        reasons.push(`${client}: ${status} ${info.playability_status?.reason ?? ""}`.trim());
        continue;
      }
      const seconds = info.basic_info.duration ?? 0;
      if (seconds > MAX_SECONDS) throw new AudioError("That video is longer than 15 minutes.", 400);
      const format = info.chooseFormat({ type: "audio", quality: "best", format: "mp4" });
      const size = Number(format.content_length ?? 0);
      if (size > MAX_BYTES) throw new AudioError("That video's audio is too large for the demo.", 400);
      const url = `${await format.decipher(yt.session.player)}&cpn=${info.cpn}`;
      const mimeType = format.mime_type?.split(";")[0] ?? "audio/mp4";
      const title = info.basic_info.title ?? "YouTube audio";
      // Without a proof-of-origin token, YouTube gives some clients only the first megabyte or so,
      // so each client is tried past that point before use.
      const probeAt = size > FIRST_BYTES + 1024 ? FIRST_BYTES : 0;
      const probe = await fetchPart(url, probeAt, probeAt + 1023, AbortSignal.timeout(8_000));
      await probe.arrayBuffer().catch(() => undefined);
      console.info("YouTube", client, "stream", probe.status, `${Date.now() - began} ms`);
      if (!probe.ok) {
        reasons.push(`${client}: stream ${probe.status}`);
        limited ??= { url, mimeType, size: Math.min(size, FIRST_BYTES), title, seconds, limited: true };
        continue;
      }
      const source: AudioSource = { url, mimeType, size, title, seconds, limited: false };
      found.set(videoId, { source, at: Date.now() });
      if (reasons.length) console.info("YouTube audio found with", client, "after", reasons);
      return source;
    } catch (error) {
      if (error instanceof AudioError) throw error;
      reasons.push(`${client}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (limited) {
    // Better than nothing: the start of the song, which covers the demo's first minute.
    console.warn("YouTube audio limited to its start", videoId, reasons);
    found.set(videoId, { source: limited, at: Date.now() });
    return limited;
  }
  console.error("YouTube audio not found", videoId, reasons);
  throw new AudioError("YouTube wouldn't give listen2 the audio for that video.");
}

// YouTube's own range parameter, as youtubei.js uses, rather than a Range header.
export function fetchPart(url: string, start: number, end: number, signal?: AbortSignal) {
  return fetch(`${url}&range=${start}-${end}`, { headers: Constants.STREAM_HEADERS, signal });
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} took over ${ms} ms`)), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export function forget(videoId: string) {
  found.delete(videoId);
}
