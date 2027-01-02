"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { parseYouTubeId } from "../lib/youtube";
import { progressText, SPACE, stemError, stemUrls, type StemName } from "../lib/stem-fission";
import { fileTitle, MAX_SPLIT_SECONDS, type Quality, type SplitState } from "../lib/split";
import { restoreVolumes } from "../lib/stem-volumes";
import { encodeWav, parseClock } from "../lib/wav";

// With listen2's own GPUs set up, whole songs are split on Google Cloud (see gpu/). Otherwise clips go to
// the public Stem Fission demo on Hugging Face, which runs on shared, free GPUs, so a busy day means a
// wait in its queue. Anonymous visitors get a small daily allowance of GPU time; when listen2 has
// its own Hugging Face key, the split goes through listen2's server and uses that key's allowance.
type Stem = { name: StemName; url: string };
type StemFile = "wav" | "flac";

const MODELS = [
  { id: "v1-Large", label: "Best quality" },
  { id: "v1-Small", label: "Faster" },
];

type Phase =
  | { kind: "idle" }
  | { kind: "working"; step: string }
  | { kind: "error"; message: string }
  | { kind: "done"; title: string };

// Matches the size of the parts that /api/youtube-audio sends.
const PART_BYTES = 3 * 1024 * 1024;

async function downloadYouTube(link: string, onProgress: (step: string) => void) {
  const parts: Uint8Array[] = [];
  let start = 0;
  let total = 0;
  let type = "audio/mp4";
  let title = "YouTube audio";
  let limited = false;
  do {
    const response = await fetch(`/api/youtube-audio?${new URLSearchParams({ url: link, start: String(start) })}`);
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error ?? "Couldn't get that video's audio.");
    }
    total = Number(response.headers.get("x-audio-total")) || 0;
    type = response.headers.get("content-type") ?? type;
    title = decodeURIComponent(response.headers.get("x-audio-title") ?? "") || title;
    const part = new Uint8Array(await response.arrayBuffer());
    if (part.length === 0) break;
    parts.push(part);
    start += part.length;
    // A short part before the end means YouTube stopped sending: use the start of the song.
    if (total && start < total && part.length < PART_BYTES) {
      limited = true;
      break;
    }
    if (total) onProgress(`Getting the audio from YouTube (${Math.round((start / total) * 100)}%)`);
  } while (total && start < total);
  return { blob: new Blob(parts as BlobPart[], { type }), title, limited };
}

async function clip(blob: Blob, startSeconds: number, seconds: number, limited: boolean) {
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    if (startSeconds >= audio.duration) {
      throw new Error(
        limited
          ? `YouTube only let listen2 have the first ${Math.floor(audio.duration)} seconds of this video, so start before that.`
          : "The start time is after the end of the song.",
      );
    }
    const from = Math.floor(startSeconds * audio.sampleRate);
    const to = Math.min(audio.length, from + Math.floor(seconds * audio.sampleRate));
    const channels = Array.from({ length: Math.min(audio.numberOfChannels, 2) }, (_, i) =>
      audio.getChannelData(i).subarray(from, to),
    );
    return {
      wav: new Blob([encodeWav(channels, audio.sampleRate)], { type: "audio/wav" }),
      seconds: Math.max(1, Math.ceil((to - from) / audio.sampleRate)),
    };
  } catch (error) {
    if (error instanceof Error && /start time|start before/.test(error.message)) throw error;
    throw new Error("Your browser couldn't read that audio. Try another file or link.");
  } finally {
    void context.close();
  }
}

// Kept in the page, so that playback and downloads still work after the demo's files expire.
async function keep(stems: Stem[], clip: Blob) {
  const files = await Promise.all(
    stems.map((stem) =>
      fetch(stem.url).then((response) => {
        if (!response.ok) throw new Error("Couldn't get the stems from Stem Fission. Please try again.");
        return response.arrayBuffer();
      }),
    ),
  );
  const restored = restoreVolumes(await clip.arrayBuffer(), files);
  if (!restored) console.warn("Couldn't work out the stems' real volumes, so they are all at full volume.");
  return stems.map((stem, i) => ({
    ...stem,
    url: URL.createObjectURL(new Blob([(restored ?? files)[i]!], { type: "audio/wav" })),
  }));
}

async function separate(wav: Blob, seconds: number, model: string, onProgress: (step: string) => void) {
  const { Client, FileData, handle_file } = await import("@gradio/client");
  onProgress("Connecting to Stem Fission");
  // Status events are off by default; they carry queue position, progress and errors.
  const app = await Client.connect(SPACE, { events: ["data", "status"] });
  // The demo takes 10 to 60 seconds; a shorter clip is padded with nothing.
  const length = Math.min(60, Math.max(10, seconds));
  const clipFile = new File([wav], "clip.wav", { type: "audio/wav" });

  const server = await fetch("/api/stems")
    .then((response) => response.json())
    .then((body) => Boolean(body?.enabled))
    .catch(() => false);

  if (server && app.config) {
    onProgress("Sending your clip to Stem Fission");
    const [uploaded] = (await app.upload([new FileData({ path: "", blob: clipFile, orig_name: "clip.wav" })], app.config.root)) ?? [];
    if (!uploaded?.path) throw new Error("Couldn't send your clip to Stem Fission.");
    const response = await fetch("/api/stems", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: uploaded.path, model, length }),
    });
    if (!response.ok || !response.body) throw new Error("listen2 couldn't reach Stem Fission.");
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "status") onProgress(event.text);
        if (event.type === "error") throw new Error(event.message);
        if (event.type === "done") return keep(event.stems, wav);
      }
    }
    throw new Error("Stem Fission stopped before it finished.");
  }

  const job = app.submit("/separate", [handle_file(clipFile), model, "high", length]);
  let last = "";
  for await (const message of job) {
    if (message.type === "status") {
      if (typeof message.message === "string" && message.message) last = message.message;
      if (message.stage === "error") throw new Error(stemError(last));
      if (message.stage === "pending" || message.stage === "generating") onProgress(progressText(message));
    }
    if (message.type === "data") {
      const stems = stemUrls(message.data);
      if (stems.length === 0) throw new Error("Stem Fission didn't send any stems back.");
      return keep(stems, wav);
    }
  }
  throw new Error(last ? `Stem Fission stopped: ${last}` : "Stem Fission stopped before it finished.");
}

const QUALITIES: { id: Quality; label: string }[] = [
  { id: "highest", label: "Best quality" },
  { id: "medium", label: "Faster" },
];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function ask<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error ?? "listen2 couldn't reach the splitter.");
  return body as T;
}

// Splits on listen2's own GPUs: sends the song to a private bucket, starts the GPUs, and asks how far they are.
async function separateOnOwnGpus(wav: Blob, title: string, quality: Quality, onProgress: (step: string) => void) {
  onProgress("Sending your song");
  const { id, upload } = await ask<{ id: string; upload: { url: string; headers: Record<string, string> } }>("/api/split", {
    method: "POST",
  });
  const sent = await fetch(upload.url, { method: "PUT", headers: upload.headers, body: wav });
  if (!sent.ok) throw new Error("Couldn't send your song. Please try again.");

  onProgress("Starting the GPUs");
  const { run } = await ask<{ run: string }>(`/api/split/${id}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ quality }),
  });
  let misses = 0;
  while (true) {
    await wait(4000);
    let status: SplitState & { stems?: Stem[] };
    try {
      status = await ask(`/api/split/${id}?${new URLSearchParams({ run, title })}`);
      misses = 0;
    } catch (error) {
      // The GPUs carry on, so one failed check doesn't end the split.
      if (++misses === 5) throw error;
      continue;
    }
    if (status.state === "failed") throw new Error(status.error);
    if (status.state === "working") onProgress(status.text);
    if (status.state === "done") return status.stems ?? [];
  }
}

export function StemSplitter() {
  const [link, setLink] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [start, setStart] = useState("0:00");
  const [length, setLength] = useState(30);
  const [model, setModel] = useState(MODELS[0]!.id);
  const [ownGpus, setOwnGpus] = useState(false);
  const [whole, setWhole] = useState(true);
  const [quality, setQuality] = useState<Quality>("highest");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [stems, setStems] = useState<Stem[]>([]);

  // Frees the stems' memory when they are replaced or the page closes.
  useEffect(() => () => stems.forEach((stem) => stem.url.startsWith("blob:") && URL.revokeObjectURL(stem.url)), [stems]);

  useEffect(() => {
    void ask<{ enabled: boolean }>("/api/split")
      .then((body) => setOwnGpus(body.enabled))
      .catch(() => undefined);
  }, []);

  async function run(event: FormEvent) {
    event.preventDefault();
    const wholeSong = ownGpus && whole;
    const startSeconds = wholeSong ? 0 : parseClock(start);
    if (startSeconds === null) return setPhase({ kind: "error", message: "Type the start time like 1:05." });
    if (!file && !parseYouTubeId(link)) {
      return setPhase({ kind: "error", message: "Pick an audio file, or paste a YouTube video link." });
    }
    const step = (text: string) => setPhase({ kind: "working", step: text });
    setStems([]);
    try {
      step(file ? "Reading your file" : "Getting the audio from YouTube");
      const source = file ? { blob: file as Blob, title: file.name, limited: false } : await downloadYouTube(link, step);
      step(wholeSong ? "Reading the song" : "Cutting your clip");
      // One second more than allowed, so that a song that is too long is refused and not cut short.
      const { wav, seconds } = await clip(source.blob, startSeconds, wholeSong ? MAX_SPLIT_SECONDS + 1 : length, source.limited);
      if (wholeSong && seconds > MAX_SPLIT_SECONDS) {
        throw new Error(`Songs can be up to ${MAX_SPLIT_SECONDS / 60} minutes long. Turn off "Whole song" to split a part of it.`);
      }
      setStems(
        ownGpus ? await separateOnOwnGpus(wav, source.title, quality, step) : await separate(wav, seconds, model, step),
      );
      setPhase({ kind: "done", title: source.title });
    } catch (error) {
      setPhase({ kind: "error", message: error instanceof Error ? error.message : "That didn't work. Please try again." });
    }
  }

  const busy = phase.kind === "working";
  return (
    <div className="splitter">
      <form onSubmit={run} className="splitter-form">
        <label className="field field-file">
          <span>Audio file</span>
          <input
            type="file"
            accept="audio/*"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            disabled={busy}
          />
        </label>
        <label className="field">
          <span>Or a YouTube link</span>
          <input
            type="url"
            inputMode="url"
            placeholder="https://www.youtube.com/watch?v=…"
            value={link}
            onChange={(event) => {
              setLink(event.target.value);
              setFile(null);
            }}
            disabled={busy}
          />
        </label>
        {ownGpus && (
          <label className="choice">
            <input type="checkbox" checked={whole} onChange={(event) => setWhole(event.target.checked)} disabled={busy} />
            Whole song
          </label>
        )}
        <div className="splitter-options">
          {!(ownGpus && whole) && (
            <>
              <label className="field field-small">
                <span>Start at</span>
                <input value={start} onChange={(event) => setStart(event.target.value)} disabled={busy} />
              </label>
              <label className="field field-small">
                <span>Length: {length} seconds</span>
                <input
                  type="range"
                  min={10}
                  max={60}
                  step={5}
                  value={length}
                  onChange={(event) => setLength(Number(event.target.value))}
                  disabled={busy}
                />
              </label>
            </>
          )}
          <fieldset className="field field-small" disabled={busy}>
            <legend>{ownGpus ? "Quality" : "Model"}</legend>
            <div className="row">
              {(ownGpus ? QUALITIES : MODELS).map((option) => (
                <label key={option.id} className="choice">
                  <input
                    type="radio"
                    name="model"
                    value={option.id}
                    checked={(ownGpus ? quality : model) === option.id}
                    onChange={() => (ownGpus ? setQuality(option.id as Quality) : setModel(option.id))}
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="row">
          <button type="submit" className="button button-solid" disabled={busy}>
            {busy ? "Splitting…" : "Split into stems"}
          </button>
        </div>
        {phase.kind === "working" && <p className="notice" aria-live="polite">{phase.step}…</p>}
        {phase.kind === "error" && <p role="alert" className="notice">{phase.message}</p>}
      </form>

      {phase.kind === "done" && stems.length > 0 && <Mixer title={phase.title} stems={stems} file={ownGpus ? "flac" : "wav"} />}
    </div>
  );
}

function Mixer({ title, stems, file }: { title: string; stems: Stem[]; file: StemFile }) {
  const players = useRef<Partial<Record<StemName, HTMLAudioElement | null>>>({});
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState<Partial<Record<StemName, boolean>>>({});
  const [solo, setSolo] = useState<StemName | null>(null);

  const all = () => stems.map((stem) => players.current[stem.name]).filter((audio): audio is HTMLAudioElement => !!audio);

  useEffect(() => {
    for (const stem of stems) {
      const audio = players.current[stem.name];
      if (audio) audio.muted = solo ? solo !== stem.name : !!muted[stem.name];
    }
  }, [muted, solo, stems]);

  async function toggle() {
    const audios = all();
    if (playing) {
      audios.forEach((audio) => audio.pause());
      setPlaying(false);
      return;
    }
    const at = audios[0]?.currentTime ?? 0;
    audios.forEach((audio) => (audio.currentTime = at));
    await Promise.all(audios.map((audio) => audio.play().catch(() => undefined)));
    setPlaying(true);
  }

  function seek(value: number) {
    all().forEach((audio) => (audio.currentTime = value));
    setTime(value);
  }

  const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  const base = fileTitle(title);

  return (
    <section className="mixer" aria-label="Stems">
      <h2>{title}</h2>
      <div className="mixer-transport">
        <button type="button" className="button button-solid" onClick={toggle}>
          {playing ? "Pause" : "Play all"}
        </button>
        <input
          type="range"
          aria-label="Position"
          min={0}
          max={duration || 0}
          step={0.1}
          value={time}
          onChange={(event) => seek(Number(event.target.value))}
        />
        <span className="times-inline">
          {clock(time)} / {clock(duration)}
        </span>
      </div>
      <ul className="stems">
        {stems.map((stem, i) => (
          <li key={stem.name} className="stem" data-silent={solo ? solo !== stem.name : !!muted[stem.name]}>
            <span className="stem-name">{stem.name}</span>
            <button
              type="button"
              className="button button-quiet button-small"
              aria-pressed={!!muted[stem.name]}
              onClick={() => setMuted((current) => ({ ...current, [stem.name]: !current[stem.name] }))}
            >
              Mute
            </button>
            <button
              type="button"
              className="button button-quiet button-small"
              aria-pressed={solo === stem.name}
              onClick={() => setSolo((current) => (current === stem.name ? null : stem.name))}
            >
              Solo
            </button>
            <a className="button-text" href={stem.url} download={`${base} - ${stem.name}.${file}`}>
              Download
            </a>
            <audio
              ref={(audio) => {
                players.current[stem.name] = audio;
              }}
              src={stem.url}
              preload="auto"
              onLoadedMetadata={(event) => i === 0 && setDuration(event.currentTarget.duration)}
              onTimeUpdate={(event) => i === 0 && setTime(event.currentTarget.currentTime)}
              onEnded={() => i === 0 && setPlaying(false)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
