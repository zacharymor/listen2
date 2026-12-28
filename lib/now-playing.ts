export const PLAYBACK_SCOPE = "user-read-currently-playing";
// What it takes to play music in the browser.
export const PLAYER_SCOPES = ["streaming", "user-modify-playback-state"];

export type Playback = {
  id: string;
  title: string;
  // The artists, or the show's name for a podcast episode.
  byline: string;
  image?: string;
  url?: string;
  isPlaying: boolean;
  progressMs: number;
  durationMs: number;
};

export type NowPlayingState =
  | { status: "active"; playback: Playback }
  | { status: "idle" }
  | { status: "needs-permission" }
  | { status: "unavailable"; retryAfterSeconds?: number };

export async function fetchNowPlaying(accessToken: string): Promise<NowPlayingState> {
  const response = await fetch(
    "https://api.spotify.com/v1/me/player/currently-playing?additional_types=track,episode",
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (response.status === 204) return { status: "idle" };
  if (response.status === 401 || response.status === 403) return { status: "needs-permission" };
  if (!response.ok) {
    const retryAfterSeconds = Number(response.headers.get("retry-after")) || undefined;
    return { status: "unavailable", retryAfterSeconds };
  }

  const { item, is_playing, progress_ms } = await response.json();
  // Spotify sends no item during ads and in private sessions.
  if (!item) return { status: "idle" };
  const artists: { name: string }[] = item.artists ?? [];
  const images: { url: string }[] = item.album?.images ?? item.images ?? item.show?.images ?? [];
  return {
    status: "active",
    playback: {
      // Local files have no ID.
      id: item.id ?? item.uri,
      title: item.name,
      byline: item.show?.name ?? artists.map((artist) => artist.name).join(", "),
      image: images[0]?.url,
      url: item.external_urls?.spotify,
      isPlaying: is_playing,
      progressMs: progress_ms ?? 0,
      durationMs: item.duration_ms,
    },
  };
}
