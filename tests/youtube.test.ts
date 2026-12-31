import { expect, test } from "vitest";
import { parseYouTubeId } from "../lib/youtube.ts";

test("a video ID is found in the usual kinds of YouTube link", () => {
  for (const text of [
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
    "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://music.youtube.com/watch?v=dQw4w9WgXcQ&si=abc",
    "https://youtu.be/dQw4w9WgXcQ?si=abc",
    "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    "https://www.youtube.com/embed/dQw4w9WgXcQ",
    "Check this out https://youtu.be/dQw4w9WgXcQ ",
  ]) {
    expect(parseYouTubeId(text), text).toBe("dQw4w9WgXcQ");
  }
});

test("other links are refused", () => {
  for (const text of [
    "",
    "dQw4w9WgXcQ",
    "https://www.youtube.com/",
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/@channel",
    "https://youtube.com.example.com/watch?v=dQw4w9WgXcQ",
    "https://example.com/watch?v=dQw4w9WgXcQ",
    "https://user:pw@youtube.com/watch?v=dQw4w9WgXcQ",
  ]) {
    expect(parseYouTubeId(text), text).toBeNull();
  }
});
