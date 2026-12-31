"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { dropAudio, findAudio, keepAudio, storedAudio } from "../lib/audio-store";
import { closeness, counts, extremes, guess, SAMPLE_RATE, similar, soundMap, windowStarts, WORTH_SUGGESTING, type Song } from "../lib/sonic";

const MAX_SECONDS = 15 * 60;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

async function sha256(data: ArrayBuffer) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// Mixes the song to mono at the rate the model expects, and cuts out the parts it listens to.
async function readSong(file: File) {
  const data = await file.arrayBuffer();
  const hash = await sha256(data);
  const audio = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(data).catch(() => {
    throw new Error("Your browser couldn't read that file.");
  });
  if (audio.duration < 3) throw new Error("That's too short to compare. Use at least 3 seconds.");
  if (audio.duration > MAX_SECONDS) throw new Error("That's longer than 15 minutes.");
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  const windows = windowStarts(audio.duration).map((start) => {
    const from = Math.floor(start * SAMPLE_RATE);
    const mono = new Float32Array(Math.min(10 * SAMPLE_RATE, audio.length - from));
    for (const channel of channels) {
      for (let i = 0; i < mono.length; i++) mono[i]! += channel[from + i]! / channels.length;
    }
    return mono;
  });
  if (windows.every((part) => part.every((sample) => Math.abs(sample) < 1e-4))) throw new Error("That file is silent.");
  return { hash, seconds: audio.duration, windows };
}

function listen(worker: Worker, windows: Float32Array[], onStep: (step: string) => void) {
  return new Promise<number[]>((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if (data.type === "loading") onStep(`getting the music model, first time only (${data.percent}%)`);
      if (data.type === "listening") onStep(`listening, part ${data.part} of ${data.parts}`);
      if (data.type === "done") resolve(data.embedding);
      if (data.type === "error") reject(new Error("The music model didn't run in this browser. Please try again."));
    };
    worker.onerror = () => reject(new Error("The music model didn't load. Please try again."));
    worker.postMessage(windows, windows.map((part) => part.buffer as ArrayBuffer));
  });
}

export function SoundLibrary({ initial }: { initial: Song[] }) {
  const [songs, setSongs] = useState(initial);
  const [selectedId, setSelectedId] = useState(initial[0]?.id);
  const [step, setStep] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [local, setLocal] = useState<Set<string>>(new Set());
  const [playing, setPlaying] = useState<{ id: string; url: string } | null>(null);
  const worker = useRef<Worker | null>(null);

  useEffect(() => {
    storedAudio().then((hashes) => setLocal(new Set(hashes)), () => undefined);
    return () => {
      worker.current?.terminate();
      worker.current = null;
    };
  }, []);
  useEffect(() => () => void (playing && URL.revokeObjectURL(playing.url)), [playing]);

  const selected = songs.find((song) => song.id === selectedId) ?? songs[0];
  const matches = useMemo(() => (selected ? similar(selected, songs).filter((match) => match.score >= WORTH_SUGGESTING).slice(0, 5) : []), [selected, songs]);
  const guesses = useMemo(() => new Map(songs.map((song) => [song.id, guess(song)])), [songs]);

  async function add(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    setProblems([]);
    for (const [i, file] of files.entries()) {
      const prefix = files.length > 1 ? `Song ${i + 1} of ${files.length}: ` : "";
      const show = (text: string) => setStep(`${prefix}${text}`);
      try {
        show("reading the file");
        const { hash, seconds, windows } = await readSong(file);
        worker.current ??= new Worker(new URL("../lib/listen.worker.ts", import.meta.url), { type: "module" });
        const embedding = await listen(worker.current, windows, show);
        show("saving");
        const title = file.name.replace(/\.[a-z0-9]+$/i, "").trim().slice(0, 200) || "Untitled";
        const response = await fetch("/api/songs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title, seconds, hash, embedding }),
        });
        if (!response.ok) throw new Error("listen2 couldn't save it. Please try again.");
        const song: Song = await response.json();
        setSongs((current) => [song, ...current.filter((other) => other.id !== song.id)]);
        setSelectedId(song.id);
        // Without room for the file, matching still works; only playback here is missing.
        await keepAudio(hash, file).then(() => setLocal((current) => new Set(current).add(hash)), () => undefined);
      } catch (error) {
        const message = error instanceof Error ? error.message : "That didn't work.";
        setProblems((current) => [...current, `${file.name}: ${message}`]);
      }
    }
    setStep(null);
  }

  async function remove(song: Song) {
    const response = await fetch(`/api/songs?${new URLSearchParams({ id: song.id })}`, { method: "DELETE" }).catch(() => null);
    if (!response?.ok) return setProblems([`${song.title}: couldn't remove it. Please try again.`]);
    if (playing?.id === song.id) setPlaying(null);
    setSongs((current) => current.filter((other) => other.id !== song.id));
    await dropAudio(song.hash).catch(() => undefined);
  }

  async function play(song: Song) {
    if (playing?.id === song.id) return setPlaying(null);
    const file = await findAudio(song.hash).catch(() => undefined);
    if (file) setPlaying({ id: song.id, url: URL.createObjectURL(file) });
  }

  const playButton = (song: Song) =>
    local.has(song.hash) && (
      <button type="button" className="button button-quiet button-small" onClick={() => play(song)} aria-label={`${playing?.id === song.id ? "Stop" : "Play"} ${song.title}`}>
        {playing?.id === song.id ? "Stop" : "Play"}
      </button>
    );

  return (
    <div className="library">
      <div className="splitter-form">
        <label className="field field-file">
          <span>Add audio files</span>
          <input type="file" accept="audio/*" multiple onChange={add} disabled={step !== null} />
        </label>
        {step && <p className="notice" aria-live="polite">{step[0]!.toUpperCase() + step.slice(1)}…</p>}
        {problems.length > 0 && (
          <div role="alert" className="notice">
            {problems.map((problem, i) => <p key={i}>{problem}</p>)}
          </div>
        )}
        <p className="fine-print">
          Your files stay in this browser. listen2 saves only their titles, lengths and sound fingerprints. The first
          song downloads a music model of about 80 MB. Songs from Spotify can&rsquo;t be used here, because its rules
          don&rsquo;t allow feeding its music to AI models.
        </p>
      </div>

      {playing && <audio key={playing.url} src={playing.url} autoPlay onEnded={() => setPlaying(null)} />}

      {selected && (
        <section className="mixer" aria-label="Matches">
          <h2>{songs.length > 1 ? `Sounds most like ${selected.title}` : selected.title}</h2>
          {matches.length === 0 && (
            <p>{songs.length > 1 ? "Nothing else here sounds much like it yet." : "Add another song to see how they compare."}</p>
          )}
          <ol className="stems">
            {matches.map(({ song, score }) => (
              <li key={song.id} className="stem">
                <button type="button" className="song-pick" onClick={() => setSelectedId(song.id)}>{song.title}</button>
                <span>{closeness(score)}</span>
                {playButton(song)}
              </li>
            ))}
          </ol>
        </section>
      )}

      {songs.length >= 3 && selected && <Insights songs={songs} selected={selected} onSelect={setSelectedId} guesses={guesses} />}

      {songs.length > 0 && (
        <section className="mixer" aria-label="Your songs">
          <h2>Your songs</h2>
          <ul className="stems">
            {songs.map((song) => {
              const { genre, mood } = guesses.get(song.id)!;
              return (
                <li key={song.id} className="stem">
                  <button type="button" className="song-pick" aria-pressed={song.id === selected?.id} onClick={() => setSelectedId(song.id)}>
                    {song.title}
                  </button>
                  <span>{clock(song.seconds)}, {genre}, {mood}</span>
                  {playButton(song)}
                  <button type="button" className="button-text" onClick={() => remove(song)} aria-label={`Remove ${song.title}`}>Remove</button>
                </li>
              );
            })}
          </ul>
          <p className="fine-print">Genre and mood are the model&rsquo;s guesses, and genre is often wrong. Matches don&rsquo;t use them.</p>
        </section>
      )}
    </div>
  );
}

function Insights({ songs, selected, onSelect, guesses }: {
  songs: Song[];
  selected: Song;
  onSelect: (id: string) => void;
  guesses: Map<string, { genre: string; mood: string }>;
}) {
  const points = useMemo(() => soundMap(songs), [songs]);
  const ends = useMemo(() => extremes(songs), [songs]);
  const [hovered, setHovered] = useState<string | null>(null);
  const shown = points.find((point) => point.song.id === (hovered ?? selected.id)) ?? points[0]!;
  const all = [...guesses.values()];
  return (
    <section className="mixer" aria-label="Your sound">
      <h2>Your sound</h2>
      {ends && (
        <p>
          <strong>{ends.typical.title}</strong> is closest to the rest of your songs. <strong>{ends.unusual.title}</strong> stands
          out the most.
        </p>
      )}
      <div className="mixes">
        <Mix title="Genres, best guess" rows={counts(all.map((item) => item.genre))} total={songs.length} />
        <Mix title="Moods, best guess" rows={counts(all.map((item) => item.mood))} total={songs.length} />
      </div>
      <figure className="map">
        <figcaption>Sound map: songs that sound alike sit closer together</figcaption>
        <div className="map-plot">
          {points.map(({ song, x, y }) => (
            <button
              key={song.id}
              type="button"
              className="map-dot"
              style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
              aria-label={song.title}
              aria-pressed={song.id === selected.id}
              onClick={() => onSelect(song.id)}
              onPointerEnter={() => setHovered(song.id)}
              onPointerLeave={() => setHovered(null)}
              onFocus={() => setHovered(song.id)}
              onBlur={() => setHovered(null)}
            />
          ))}
          <span className="map-label" data-side={shown.x > 0.5 ? "left" : "right"} style={{ left: `${shown.x * 100}%`, top: `${shown.y * 100}%` }}>
            {shown.song.title}
          </span>
        </div>
      </figure>
    </section>
  );
}

function Mix({ title, rows, total }: { title: string; rows: { name: string; count: number }[]; total: number }) {
  return (
    <div>
      <h3>{title}</h3>
      <ul className="mix">
        {rows.slice(0, 6).map(({ name, count }) => (
          <li key={name} title={`${name}: ${count} of ${total} songs`}>
            <span>{name}</span>
            <span className="mix-track"><span className="mix-bar" style={{ width: `${(count / rows[0]!.count) * 100}%` }} /></span>
            <span className="mix-count">{count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
