import { expect, test } from "vitest";
import { parseJamLink } from "../lib/jam.ts";

test("a Jam invite is found on its own or inside a shared message", () => {
  expect(parseJamLink("https://spotify.link/AbC123")).toBe("https://spotify.link/AbC123");
  expect(parseJamLink("Join my Jam!\nhttps://spotify.link/AbC123 ")).toBe("https://spotify.link/AbC123");
  expect(parseJamLink("https://open.spotify.com/socialsession/x1?si=y")).toBe(
    "https://open.spotify.com/socialsession/x1?si=y",
  );
});

test("other links are refused", () => {
  for (const text of [
    "",
    "my jam",
    "javascript:alert(1)",
    "https://spotify.link/",
    "https://spotify.link.example.com/AbC",
    "https://example.com/https://spotify.link/AbC",
    "https://open.spotify.com/",
    "https://open.spotify.com/track/t1",
    "https://open.spotify.com/intl-de/playlist/p1",
  ]) {
    expect(parseJamLink(text), text).toBeNull();
  }
});
