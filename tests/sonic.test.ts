import { expect, test } from "vitest";
import { counts, extremes, guess, parseSong, similar, SIZE, soundMap, windowStarts, type Song } from "../lib/sonic.ts";
import reference from "../lib/sonic-reference.json" with { type: "json" };

// Songs that lean towards one of the model's own genre fingerprints, and away from the others.
function song(id: string, genre: string, wobble = 0): Song {
  const label = reference.genre.find((item) => item.name === genre)!;
  const mix = (text: string) => new Int16Array(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer);
  const [mean, vector] = [mix(reference.mean), mix(label.vector)];
  const all = reference.genre.map((item) => mix(item.vector));
  const usual = (i: number) => all.reduce((sum, item) => sum + item[i]!, 0) / all.length;
  const embedding = Array.from({ length: SIZE }, (_, i) => (mean[i]! + vector[i]! - usual(i)) / 32767 + wobble * Math.sin(i * 7.3));
  return { id, title: id, seconds: 200, hash: "0".repeat(64), embedding };
}
const songs = [song("jazz1", "jazz"), song("metal1", "metal"), song("jazz2", "jazz", 0.01), song("metal2", "metal", 0.01), song("jazz3", "jazz", 0.015)];

test("the closest match is the song that sounds most alike, never the song itself", () => {
  const matches = similar(songs[0]!, songs);
  expect(matches).toHaveLength(4);
  expect(matches.slice(0, 2).map((match) => match.song.id)).toEqual(["jazz2", "jazz3"]);
  expect(similar(songs[1]!, songs)[0]!.song.id).toBe("metal2");
});

test("genres are guessed and counted", () => {
  expect(guess(songs[0]!).genre).toBe("jazz");
  expect(counts(songs.map((item) => guess(item).genre))).toEqual([{ name: "jazz", count: 3 }, { name: "metal", count: 2 }]);
});

test("the sound map keeps similar songs together and stays in bounds", () => {
  const points = new Map(soundMap(songs).map((point) => [point.song.id, point]));
  const gap = (a: string, b: string) => Math.abs(points.get(a)!.x - points.get(b)!.x);
  expect(gap("jazz1", "jazz2")).toBeLessThan(gap("jazz1", "metal1"));
  for (const { x, y } of points.values()) for (const value of [x, y]) expect(value >= 0 && value <= 1).toBe(true);
  // Identical songs must not break it.
  for (const { x, y } of soundMap([songs[0]!, songs[0]!, songs[0]!])) expect([x, y].every(Number.isFinite)).toBe(true);
});

test("the most unusual song is the odd one out", () => {
  expect(extremes([songs[0]!, songs[2]!, songs[4]!, songs[1]!])!.unusual.id).toBe("metal1");
  expect(extremes(songs.slice(0, 2))).toBeNull();
});

test("listening windows stay inside the song", () => {
  expect(windowStarts(6)).toEqual([0]);
  for (const seconds of [10.5, 31, 240]) {
    const starts = windowStarts(seconds);
    expect(starts.length).toBeLessThanOrEqual(5);
    expect(starts[0]).toBeGreaterThan(0);
    expect(starts.at(-1)! + 10).toBeLessThan(seconds);
  }
});

test("only complete, sane songs are stored", () => {
  const good = { title: " A ", seconds: 5, hash: "a".repeat(64), embedding: new Array(SIZE).fill(2) };
  const parsed = parseSong(good)!;
  expect(parsed.title).toBe("A");
  expect(Math.hypot(...parsed.embedding)).toBeCloseTo(1);
  for (const bad of [null, {}, { ...good, title: "" }, { ...good, seconds: -1 }, { ...good, hash: "x" }, { ...good, embedding: [1] },
    { ...good, embedding: new Array(SIZE).fill(0) }, { ...good, embedding: new Array(SIZE).fill("1") }]) {
    expect(parseSong(bad)).toBeNull();
  }
});
