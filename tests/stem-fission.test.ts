import { expect, test } from "vitest";
import { stemError, stemInputs, stemUrls } from "../lib/stem-fission.ts";

test("stems are read from the demo's list of files", () => {
  const files = ["v", "d", "b", "o"].map((url) => ({ url }));
  expect(stemUrls([{ tracks: [] }, files, "Took 9 s", {}])).toEqual([
    { name: "vocals", url: "v" },
    { name: "drums", url: "d" },
    { name: "bass", url: "b" },
    { name: "other", url: "o" },
  ]);
});

test("anything but four files isn't guessed at", () => {
  expect(stemUrls(null)).toEqual([]);
  expect(stemUrls([{ url: "v" }, { url: "d" }])).toEqual([]);
  expect(stemUrls([{}, [{ url: "v" }, { url: "o" }]])).toEqual([]);
});

test("the model choice sets the demo's quality", () => {
  expect(stemInputs("clip", "v1-Large")[2]).toBe("Best");
  expect(stemInputs("clip", "v1-Small")[2]).toBe("Fast");
});

test("a used-up GPU allowance gets a plain message", () => {
  expect(stemError("You have exceeded your ZeroGPU runs limit.")).toMatch(/allowance has run out/);
  expect(stemError("")).toMatch(/couldn't split/);
});
