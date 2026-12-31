"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { NowPlayingState, Playback } from "../lib/now-playing";
import type { LocalPlayback } from "../lib/spotify-player";
import { waveform } from "../lib/waveform";
import { ConnectSpotifyButton } from "./buttons";
import { SongSearch } from "./song-search";
import { useSpotifyPlayer } from "./use-spotify-player";

const POLL_MS = 5000;
const BARS = 88;

export function NowPlaying({
  initial,
  accountId,
  canPlay,
}: {
  initial: NowPlayingState;
  accountId: string;
  canPlay: boolean;
}) {
  const player = useSpotifyPlayer(accountId, canPlay);
  const { state, stale } = useCurrentSong(initial, player.local !== null);

  if (state.status === "needs-permission") {
    return (
      <>
        <h1>Play your music here</h1>
        <p className="lead">
          listen2 needs your permission on Spotify to show your current song and play music.
        </p>
        <ConnectSpotifyButton label="Allow on Spotify" />
      </>
    );
  }

  const ready = player.status === "ready";
  return (
    <>
      {player.local ? (
        <Player playback={player.local.playback} label="Playing on listen2">
          <Controls {...player} {...player.local} />
        </Player>
      ) : (
        <>
          {state.status === "active" && (
            <Player playback={state.playback} label="Now playing">
              {ready && (
                <button type="button" className="button button-solid" onClick={player.moveHere}>Play here</button>
              )}
            </Player>
          )}
          {state.status === "idle" && (
            <>
              <h1>Nothing playing</h1>
              <p className="lead">
                {ready ? "Find a song to play it here." : "Play something on Spotify and it will show up here."}
              </p>
            </>
          )}
          {state.status === "unavailable" && <h1>Looking for your song</h1>}
          {(stale || state.status === "unavailable") && (
            <p role="status" className="notice">Spotify isn&rsquo;t responding. Trying again.</p>
          )}
        </>
      )}
      {player.problem && <p role="alert" className="notice">{player.problem}</p>}
      <PlayerStatus status={player.status} />
      {(ready || player.status === "connecting") && (
        <SongSearch getToken={player.getToken} onPlay={player.play} canPlay={ready} />
      )}
      {player.status === "connecting" && <p role="status">Getting the player ready&hellip;</p>}
    </>
  );
}

function PlayerStatus({ status }: { status: ReturnType<typeof useSpotifyPlayer>["status"] }) {
  switch (status) {
    case "off":
    case "needs-permission":
      return (
        <div className="notice allow">
          <p>To play music here, listen2 needs your permission on Spotify.</p>
          <ConnectSpotifyButton label="Allow on Spotify" />
        </div>
      );
    case "needs-premium":
      return <p className="notice">Playing music here needs Spotify Premium.</p>;
    case "unsupported":
      return <p className="notice">This browser can&rsquo;t play Spotify. Try Chrome, Safari, Firefox or Edge.</p>;
    case "failed":
      return <p className="notice">The Spotify player didn&rsquo;t load. Refresh to try again, and turn off any ad blocker for this page.</p>;
    default:
      return null;
  }
}

function Controls({
  playback,
  canSkipBack,
  canSkipForward,
  toggle,
  next,
  previous,
}: LocalPlayback & Pick<ReturnType<typeof useSpotifyPlayer>, "toggle" | "next" | "previous">) {
  return (
    <div className="controls">
      <button type="button" onClick={previous} disabled={!canSkipBack} aria-label="Previous song">
        <Icon path="M5 5h3v14H5zM20 5v14L9 12z" />
      </button>
      <button type="button" className="toggle" onClick={toggle} aria-label={playback.isPlaying ? "Pause" : "Play"}>
        <Icon path={playback.isPlaying ? "M6 5h4v14H6zM14 5h4v14h-4z" : "M7 4v16l13-8z"} />
      </button>
      <button type="button" onClick={next} disabled={!canSkipForward} aria-label="Next song">
        <Icon path="M16 5h3v14h-3zM4 5v14l11-7z" />
      </button>
    </div>
  );
}

const Icon = ({ path }: { path: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={path} /></svg>
);

// Follows what Spotify is playing on any device, except while `paused`.
function useCurrentSong(initial: NowPlayingState, paused: boolean) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [stale, setStale] = useState(false);
  const outdated = useRef(false);

  useEffect(() => {
    if (paused) {
      outdated.current = true;
      return;
    }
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

    if (outdated.current) {
      outdated.current = false;
      poll();
    } else if (initial.status !== "needs-permission") {
      schedule(initial);
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [initial, paused, router]);

  return { state, stale };
}

function Player({ playback, label, children }: { playback: Playback; label: string; children: ReactNode }) {
  const { id, title, byline, image, url, isPlaying, durationMs } = playback;
  const progressMs = useProgress(playback);
  const heights = useMemo(() => waveform(id, BARS), [id]);
  const played = durationMs > 0 ? (progressMs / durationMs) * BARS : 0;

  return (
    <section className="player" aria-label="Current song">
      <div className="song">
        {image && <img className="artwork" src={image} alt="" />}
        <div className="song-text">
          <p>{isPlaying ? label : "Paused"}</p>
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
      {children}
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
