import { afterEach, expect, test, vi } from "vitest";
import { moveHere, playSong, readPlayerState, searchSongs } from "../lib/spotify-player.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const song = { uri: "spotify:track:t1", albumUri: "spotify:album:a1", title: "Song", byline: "Ana" };

function answer(...responses: Response[]) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => responses.shift()!);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const playerState = (changes: object = {}) =>
  ({
    paused: false,
    position: 1000,
    duration: 200_000,
    disallows: { skipping_prev: true },
    track_window: {
      current_track: {
        id: "t1",
        uri: "spotify:track:t1",
        type: "track",
        name: "Song",
        artists: [{ name: "Ana" }, { name: "Ben" }],
        album: { name: "Album", images: [{ url: "small", height: 64 }, { url: "large", height: 640 }] },
      },
    },
    ...changes,
  }) as unknown as Spotify.PlaybackState;

test("the player's state is reduced to what the page shows", () => {
  expect(readPlayerState(playerState())).toEqual({
    playback: {
      id: "t1",
      title: "Song",
      byline: "Ana, Ben",
      image: "large",
      url: "https://open.spotify.com/track/t1",
      isPlaying: true,
      progressMs: 1000,
      durationMs: 200_000,
    },
    canSkipBack: false,
    canSkipForward: true,
  });
});

test("music playing somewhere else is not this browser's", () => {
  expect(readPlayerState(null)).toBeNull();
});

test("a song plays on this device within its album", async () => {
  const fetch = answer(new Response(null, { status: 204 }));
  await playSong("token", "d1", song);
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe("https://api.spotify.com/v1/me/player/play?device_id=d1");
  expect(JSON.parse(String(init?.body))).toEqual({
    context_uri: "spotify:album:a1",
    offset: { uri: "spotify:track:t1" },
  });
});

test("a device Spotify does not know yet is tried once more", async () => {
  vi.useFakeTimers();
  const fetch = answer(new Response(null, { status: 404 }), new Response(null, { status: 204 }));
  const done = moveHere("token", "d1");
  await vi.advanceTimersByTimeAsync(1000);
  await done;
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("a refusal is reported with its status", async () => {
  answer(new Response(null, { status: 403 }));
  await expect(moveHere("token", "d1")).rejects.toMatchObject({ status: 403 });
});

test("search leaves out songs that cannot be played", async () => {
  const track = {
    uri: "spotify:track:t1",
    name: "Song",
    artists: [{ name: "Ana" }],
    album: { uri: "spotify:album:a1", images: [{ url: "large" }, { url: "small" }] },
    external_urls: { spotify: "https://open.spotify.com/track/t1" },
  };
  const fetch = answer(Response.json({ tracks: { items: [track, { ...track, is_playable: false }] } }));
  expect(await searchSongs("token", "a & b")).toEqual([
    { ...song, image: "small", url: "https://open.spotify.com/track/t1" },
  ]);
  expect(fetch.mock.calls[0][0]).toContain("q=a+%26+b");
});
