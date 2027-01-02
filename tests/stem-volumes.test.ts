import { expect, test } from "vitest";
import { restoreVolumes } from "../lib/stem-volumes.ts";
import { decodeWav, encodeWav } from "../lib/wav.ts";

const RATE = 8000;
const sound = (wave: (t: number) => number) => Float32Array.from({ length: RATE }, (_, i) => wave(i / RATE));
const tone = (hz: number, volume: number) => sound((t) => volume * Math.sin(2 * Math.PI * hz * t));
const peak = (samples: ArrayLike<number>) => Array.from(samples).reduce((top, value) => Math.max(top, Math.abs(value)), 0);
const wav = (samples: Float32Array) => encodeWav([samples, samples], RATE);
// What the demo does when it saves a stem.
function boost(samples: Float32Array) {
  const top = peak(samples) || 1;
  return samples.map((value) => value / top);
}
const mix = (parts: Float32Array[]) => parts[0]!.map((_, i) => parts.reduce((sum, part) => sum + part[i]!, 0));
const volume = (file: ArrayBuffer) => peak(decodeWav(file)!.samples) / 32768;

test("stems get back the volumes they had before the demo boosted them", () => {
  const parts = [tone(300, 0.01), tone(700, 0.4), tone(90, 0.2), tone(1100, 0.3)];
  const restored = restoreVolumes(wav(mix(parts)), parts.map((part) => wav(boost(part))))!;
  expect(restored.map(volume).map((value) => Number(value.toFixed(2)))).toEqual([0.01, 0.4, 0.2, 0.3]);
});

test("faint leftovers of another instrument are turned back down", () => {
  const guitar = tone(440, 0.5);
  const leftovers = sound((t) => 0.004 * Math.sin(2 * Math.PI * 440 * t) + 0.002 * Math.sin(2 * Math.PI * 1300 * t));
  const restored = restoreVolumes(wav(mix([leftovers, guitar])), [leftovers, guitar].map((part) => wav(boost(part))))!;
  expect(volume(restored[0]!)).toBeLessThan(0.01);
  expect(volume(restored[1]!)).toBeCloseTo(0.5, 1);
});

test("a silent stem stays silent", () => {
  const drums = tone(200, 0.5);
  const restored = restoreVolumes(wav(drums), [wav(sound(() => 0)), wav(boost(drums))])!;
  expect(volume(restored[0]!)).toBe(0);
  expect(volume(restored[1]!)).toBeCloseTo(0.5, 2);
});

test("stems that don't add up to the clip, or aren't plain WAV files, are left alone", () => {
  expect(restoreVolumes(wav(tone(300, 0.5)), [wav(tone(900, 1))])).toBeNull();
  expect(restoreVolumes(wav(tone(300, 0.5)), [new ArrayBuffer(100)])).toBeNull();
});
