"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { parseYouTubeId } from "../lib/youtube";
import { encodeWav, parseClock } from "../lib/wav";

// The public Stem Fission demo on Hugging Face. It runs on shared, free GPUs, so a busy day means
// a wait in its queue, and each visitor gets a daily allowance of GPU time.
const SPACE = process.env.NEXT_PUBLIC_STEM_SPACE ?? "hugging-apps/stem-fission";
const STEMS = ["vocals", "drums", "bass", "other"] as const;
type StemName = (typeof STEMS)[number];
type Stem = { name: StemName; url: string };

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

async function separate(wav: Blob, seconds: number, model: string, onProgress: (step: string) => void) {
  const { Client, handle_file } = await import("@gradio/client");
  onProgress("Connecting to Stem Fission");
  // Status events are off by default; they carry queue position, progress and errors.
  const app = await Client.connect(SPACE, { events: ["data", "status"] });
  // The demo takes 10 to 60 seconds; a shorter clip is padded with nothing.
  const length = Math.min(60, Math.max(10, seconds));
  const job = app.submit("/separate", [handle_file(new File([wav], "clip.wav", { type: "audio/wav" })), model, "high", length]);
  let last = "";
  for await (const message of job) {
    if (message.type === "status") {
      if (typeof message.message === "string" && message.message) last = message.message;
      if (message.stage === "error") {
        const text = typeof message.message === "string" ? message.message : "";
        throw new Error(
          /quota/i.test(text)
            ? "Hugging Face's free GPU allowance for your network has run out for now. Try again later."
            : text || "Stem Fission couldn't split that clip.",
        );
      }
      if (message.stage === "pending" && message.position) {
        onProgress(`Waiting in Stem Fission's queue (number ${message.position + 1})`);
      } else if (message.stage === "pending" || message.stage === "generating") {
        const progress = message.progress_data?.[0];
        const percent =
          progress?.index != null && progress.length ? ` (${Math.round((progress.index / progress.length) * 100)}%)` : "";
        onProgress(`Splitting the song${percent}`);
      }
    }
    if (message.type === "data") {
      // The demo returns each stem as a component update, with the file under "value".
      type StemFile = { url?: string } | null;
      const files = message.data as (StemFile | { value?: StemFile })[];
      const stems: Stem[] = [];
      for (const [i, name] of STEMS.entries()) {
        const item = files[i];
        const url = (item && "value" in item ? item.value : (item as StemFile))?.url;
        if (!url) continue;
        // Kept in the page, so that playback and downloads still work after the demo's files expire.
        const local = await fetch(url)
          .then((response) => (response.ok ? response.blob() : Promise.reject()))
          .then((blob) => URL.createObjectURL(blob))
          .catch(() => url);
        stems.push({ name, url: local });
      }
      if (stems.length === 0) throw new Error("Stem Fission didn't send any stems back.");
      return stems;
    }
  }
  throw new Error(last ? `Stem Fission stopped: ${last}` : "Stem Fission stopped before it finished.");
}

export function StemSplitter() {
  const [link, setLink] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [start, setStart] = useState("0:00");
  const [length, setLength] = useState(30);
  const [model, setModel] = useState(MODELS[0]!.id);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [stems, setStems] = useState<Stem[]>([]);

  // Frees the stems' memory when they are replaced or the page closes.
  useEffect(() => () => stems.forEach((stem) => stem.url.startsWith("blob:") && URL.revokeObjectURL(stem.url)), [stems]);

  async function run(event: FormEvent) {
    event.preventDefault();
    const startSeconds = parseClock(start);
    if (startSeconds === null) return setPhase({ kind: "error", message: "Type the start time like 1:05." });
    if (!file && !parseYouTubeId(link)) {
      return setPhase({ kind: "error", message: "Paste a YouTube video link, or pick an audio file." });
    }
    const step = (text: string) => setPhase({ kind: "working", step: text });
    setStems([]);
    try {
      step(file ? "Reading your file" : "Getting the audio from YouTube");
      const source = file ? { blob: file as Blob, title: file.name, limited: false } : await downloadYouTube(link, step);
      step("Cutting your clip");
      const { wav, seconds } = await clip(source.blob, startSeconds, length, source.limited);
      setStems(await separate(wav, seconds, model, step));
      setPhase({ kind: "done", title: source.title });
    } catch (error) {
      setPhase({ kind: "error", message: error instanceof Error ? error.message : "That didn't work. Please try again." });
    }
  }

  const busy = phase.kind === "working";
  return (
    <div className="splitter">
      <form onSubmit={run} className="splitter-form">
        <label className="field">
          <span>YouTube link</span>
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
        <label className="field field-file">
          <span>Or an audio file</span>
          <input
            type="file"
            accept="audio/*"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            disabled={busy}
          />
        </label>
        <div className="splitter-options">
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
          <fieldset className="field field-small" disabled={busy}>
            <legend>Model</legend>
            <div className="row">
              {MODELS.map((option) => (
                <label key={option.id} className="choice">
                  <input
                    type="radio"
                    name="model"
                    value={option.id}
                    checked={model === option.id}
                    onChange={() => setModel(option.id)}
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

      {phase.kind === "done" && stems.length > 0 && <Mixer title={phase.title} stems={stems} />}
    </div>
  );
}

function Mixer({ title, stems }: { title: string; stems: Stem[] }) {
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
  const base = title.replace(/\.[a-z0-9]+$/i, "").replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "song";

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
            <a className="button-text" href={stem.url} download={`${base} - ${stem.name}.wav`}>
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
