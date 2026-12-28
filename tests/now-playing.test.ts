import { afterEach, expect, test, vi } from "vitest";
import { fetchNowPlaying } from "../lib/now-playing.ts";
import { waveform } from "../lib/waveform.ts";

afterEach(() => vi.unstubAllGlobals());

const reply = (response: Response) => vi.stubGlobal("fetch", async () => response);

test("a song is reduced to what the page shows", async () => {
  reply(
    Response.json({
      is_playing: true,
      progress_ms: 1000,
      item: {
        id: "t1",
        name: "Song",
        duration_ms: 200_000,
        artists: [{ name: "Ana" }, { name: "Ben" }],
        album: { images: [{ url: "https://i.scdn.co/large" }, { url: "https://i.scdn.co/small" }] },
        external_urls: { spotify: "https://open.spotify.com/track/t1" },
      },
    }),
  );
  expect(await fetchNowPlaying("token")).toEqual({
    status: "active",
    playback: {
      id: "t1",
      title: "Song",
      byline: "Ana, Ben",
      image: "https://i.scdn.co/large",
      url: "https://open.spotify.com/track/t1",
      isPlaying: true,
      progressMs: 1000,
      durationMs: 200_000,
    },
  });
});

test("a podcast shows its name, and a local file works without an ID, artwork or link", async () => {
  const episode = { id: "e1", name: "Episode", duration_ms: 1, images: [{ url: "art" }], show: { name: "Show" } };
  reply(Response.json({ is_playing: false, progress_ms: 0, item: episode }));
  expect(await fetchNowPlaying("token")).toMatchObject({ playback: { byline: "Show", image: "art" } });

  const local = { id: null, uri: "spotify:local:x", name: "Demo", duration_ms: 1, artists: [], album: { images: [] } };
  reply(Response.json({ is_playing: true, progress_ms: 0, item: local }));
  expect(await fetchNowPlaying("token")).toMatchObject({ playback: { id: "spotify:local:x", title: "Demo" } });
});

test("nothing playing, ads, missing permission and rate limits are told apart", async () => {
  reply(new Response(null, { status: 204 }));
  expect(await fetchNowPlaying("token")).toEqual({ status: "idle" });
  reply(Response.json({ is_playing: true, item: null, currently_playing_type: "ad" }));
  expect(await fetchNowPlaying("token")).toEqual({ status: "idle" });
  reply(new Response(null, { status: 403 }));
  expect(await fetchNowPlaying("token")).toEqual({ status: "needs-permission" });
  reply(new Response(null, { status: 429, headers: { "retry-after": "30" } }));
  expect(await fetchNowPlaying("token")).toEqual({ status: "unavailable", retryAfterSeconds: 30 });
});

test("the waveform is always the same for the same song", () => {
  expect(waveform("t1", 88)).toEqual(waveform("t1", 88));
  expect(waveform("t1", 88)).not.toEqual(waveform("t2", 88));
  for (const height of waveform("t1", 88)) expect(height).toSatisfy((h: number) => h >= 8 && h <= 100);
});
