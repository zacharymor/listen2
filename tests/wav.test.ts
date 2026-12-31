import { expect, test } from "vitest";
import { encodeWav, parseClock } from "../lib/wav.ts";

test("WAV files have a header and interleaved 16-bit samples", () => {
  const wav = new DataView(encodeWav([new Float32Array([0, 1]), new Float32Array([-1, 0.5])], 44100));
  const text = (offset: number) => String.fromCharCode(...new Uint8Array(wav.buffer, offset, 4));
  expect(text(0)).toBe("RIFF");
  expect(text(8)).toBe("WAVE");
  expect(wav.getUint16(22, true)).toBe(2);
  expect(wav.getUint32(24, true)).toBe(44100);
  expect(wav.getUint32(40, true)).toBe(8);
  expect([44, 46, 48, 50].map((offset) => wav.getInt16(offset, true))).toEqual([0, -32768, 32767, 16383]);
});

test("start times can be typed as seconds or minutes and seconds", () => {
  expect(parseClock("83")).toBe(83);
  expect(parseClock("1:23")).toBe(83);
  expect(parseClock(" 0:05 ")).toBe(5);
  expect(parseClock("1:02:03")).toBe(3723);
  expect(parseClock("")).toBeNull();
  expect(parseClock("1:2x")).toBeNull();
  expect(parseClock("-5")).toBeNull();
});
