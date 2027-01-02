import { expect, test } from "vitest";
import { stemError, stemUrls } from "../lib/stem-fission.ts";

test("stems are read from component updates or plain files", () => {
  const update = (url: string) => ({ __type__: "update", visible: true, value: { url } });
  expect(stemUrls([update("v"), update("d"), { url: "b" }, update("o"), { __type__: "update", value: null }])).toEqual([
    { name: "vocals", url: "v" },
    { name: "drums", url: "d" },
    { name: "bass", url: "b" },
    { name: "other", url: "o" },
  ]);
  expect(stemUrls(null)).toEqual([]);
});

test("a used-up GPU allowance gets a plain message", () => {
  expect(stemError("You have exceeded your ZeroGPU runs limit.")).toMatch(/allowance has run out/);
  expect(stemError("")).toMatch(/couldn't split/);
});
