/// <reference types="spotify-web-playback-sdk" />
import type { Playback } from "./now-playing.ts";

export type Song = {
  uri: string;
  albumUri: string;
  title: string;
  byline: string;
  image?: string;
  url?: string;
};

export type LocalPlayback = { playback: Playback; canSkipBack: boolean; canSkipForward: boolean };

export class SpotifyError extends Error {
  status: number;
  constructor(status: number) {
    super(`Spotify answered ${status}`);
    this.status = status;
  }
}

let sdk: Promise<typeof Spotify> | undefined;

export function loadSpotifySdk() {
  return (sdk ??= new Promise((resolve, reject) => {
    window.onSpotifyWebPlaybackSDKReady = () => resolve(window.Spotify);
    const script = document.createElement("script");
    script.src = "https://sdk.scdn.co/spotify-player.js";
    script.async = true;
    script.onerror = () => {
      script.remove();
      sdk = undefined;
      reject(new Error("The Spotify player script did not load"));
    };
    document.body.append(script);
  }));
}

// Null when this browser is not the one playing.
export function readPlayerState(state: Spotify.PlaybackState | null): LocalPlayback | null {
  const track = state?.track_window.current_track;
  if (!state || !track) return null;
  const images = [...track.album.images].sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
  return {
    playback: {
      id: track.id ?? track.uri,
      title: track.name,
      byline: track.artists.map((artist) => artist.name).join(", ") || track.album.name,
      image: images[0]?.url,
      url: track.id ? `https://open.spotify.com/${track.type}/${track.id}` : undefined,
      isPlaying: !state.paused,
      progressMs: state.position,
      durationMs: state.duration,
    },
    canSkipBack: !state.disallows.skipping_prev,
    canSkipForward: !state.disallows.skipping_next,
  };
}

async function call(token: string, path: string, init?: RequestInit) {
  const response = await fetch(`https://api.spotify.com/v1${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new SpotifyError(response.status);
  return response;
}

async function command(token: string, path: string, body: object) {
  const send = () => call(token, path, { method: "PUT", body: JSON.stringify(body) });
  try {
    await send();
  } catch (error) {
    // A browser that has just connected can take a moment to become known to Spotify.
    if (!(error instanceof SpotifyError && error.status === 404)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await send();
  }
}

// Moves whatever is playing on another device to this one.
export const moveHere = (token: string, deviceId: string) =>
  command(token, "/me/player", { device_ids: [deviceId], play: true });

// Plays the song within its album, so that there is something to skip to.
export const playSong = (token: string, deviceId: string, song: Song) =>
  command(token, `/me/player/play?device_id=${encodeURIComponent(deviceId)}`, {
    context_uri: song.albumUri,
    offset: { uri: song.uri },
  });

type ApiTrack = {
  uri: string;
  name: string;
  is_playable?: boolean;
  artists: { name: string }[];
  album: { uri: string; images: { url: string }[] };
  external_urls?: { spotify?: string };
};

export async function searchSongs(token: string, query: string): Promise<Song[]> {
  const params = new URLSearchParams({ q: query, type: "track", limit: "8" });
  const { tracks } = await (await call(token, `/search?${params}`)).json();
  return (tracks.items as ApiTrack[])
    .filter((track) => track.is_playable !== false)
    .map((track) => ({
      uri: track.uri,
      albumUri: track.album.uri,
      title: track.name,
      byline: track.artists.map((artist) => artist.name).join(", "),
      image: track.album.images.at(-1)?.url,
      url: track.external_urls?.spotify,
    }));
}
