"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { NowPlayingState, Playback } from "../lib/now-playing";
import { waveform } from "../lib/waveform";
import { ConnectSpotifyButton } from "./buttons";

const POLL_MS = 5000;
const BARS = 88;

export function NowPlaying({ initial }: { initial: NowPlayingState }) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;

    function schedule(state: NowPlayingState) {
      let delay = POLL_MS;
      if (state.status === "active" && state.playback.isPlaying) {
        // Check right after the song ends, so the next one shows up promptly.
        const remaining = state.playback.durationMs - state.playback.progressMs;
        delay = Math.min(delay, Math.max(remaining, 500) + 500);
      }
      if (state.status === "unavailable" && state.retryAfterSeconds) {
        delay = Math.max(delay, state.retryAfterSeconds * 1000);
      }
      timer = setTimeout(poll, delay);
    }

    async function poll() {
      const current = (request = new AbortController());
      let next: NowPlayingState = { status: "unavailable" };
      try {
        const response = await fetch("/api/now-playing", { signal: current.signal });
        if (response.status === 401) return router.refresh();
        if (response.ok) next = await response.json();
      } catch {
        // Offline or timed out: keep the last song on screen and try again.
      }
      if (current.signal.aborted) return;
      setStale(next.status === "unavailable");
      if (next.status !== "unavailable") setState(next);
      if (next.status !== "needs-permission") schedule(next);
    }

    function stop() {
      clearTimeout(timer);
      request?.abort();
    }

    function onVisibilityChange() {
      stop();
      if (!document.hidden) poll();
    }

    if (initial.status !== "needs-permission") schedule(initial);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [initial, router]);

  if (state.status === "needs-permission") {
    return (
      <>
        <h1>See what you&rsquo;re playing</h1>
        <p className="lead">
          listen2 needs one more permission from Spotify to show your current song.
        </p>
        <ConnectSpotifyButton label="Allow on Spotify" />
      </>
    );
  }

  return (
    <>
      {state.status === "active" && <Player playback={state.playback} />}
      {state.status === "idle" && (
        <>
          <h1>Nothing playing</h1>
          <p className="lead">Play something on Spotify and it will show up here.</p>
        </>
      )}
      {state.status === "unavailable" && <h1>Looking for your song</h1>}
      {(stale || state.status === "unavailable") && (
        <p role="status" className="notice">Spotify isn&rsquo;t responding. Trying again.</p>
      )}
    </>
  );
}

function Player({ playback }: { playback: Playback }) {
  const { id, title, byline, image, url, isPlaying, durationMs } = playback;
  const progressMs = useProgress(playback);
  const heights = useMemo(() => waveform(id, BARS), [id]);
  const played = durationMs > 0 ? (progressMs / durationMs) * BARS : 0;

  return (
    <section className="player" aria-label="Current song">
      <div className="song">
        {image && <img className="artwork" src={image} alt="" />}
        <div className="song-text">
          <p>{isPlaying ? "Now playing" : "Paused"}</p>
          <h1>{title}</h1>
          <p className="lead">{byline}</p>
          <div className="source">
            {url && (
              <a className="button button-solid" href={url} target="_blank" rel="noreferrer">
                Listen on Spotify
              </a>
            )}
            <img className="spotify-logo" src="/spotify-logo.svg" alt="Spotify" />
          </div>
        </div>
      </div>
      <div>
        <div
          className="waveform"
          data-playing={isPlaying}
          role="progressbar"
          aria-label="Progress through the song"
          aria-valuemin={0}
          aria-valuemax={Math.round(durationMs / 1000)}
          aria-valuenow={Math.round(progressMs / 1000)}
          aria-valuetext={`${clock(progressMs)} of ${clock(durationMs)}`}
        >
          {heights.map((height, i) => (
            <span
              key={i}
              data-played={i < played}
              style={{ height: `${height}%`, "--beat": `${600 + ((i * 137) % 500)}ms` } as CSSProperties}
            />
          ))}
        </div>
        <div className="times">
          <span>{clock(progressMs)}</span>
          <span>{clock(durationMs)}</span>
        </div>
      </div>
    </section>
  );
}

// Moves the position forward between checks with Spotify.
function useProgress(playback: Playback) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    if (!playback.isPlaying) return;
    const start = performance.now();
    const timer = setInterval(() => setElapsed(performance.now() - start), 250);
    return () => clearInterval(timer);
  }, [playback]);
  return Math.min(playback.progressMs + elapsed, playback.durationMs);
}

function clock(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
