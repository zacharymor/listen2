const HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"];
const ID = /^[A-Za-z0-9_-]{11}$/;

// Finds the video ID in a pasted YouTube link, because phones often share it with text around it.
export function parseYouTubeId(text: string): string | null {
  for (const match of text.match(/https?:\/\/\S+/gi) ?? []) {
    if (match.length > 500 || !URL.canParse(match)) continue;
    const url = new URL(match);
    if (!HOSTS.includes(url.hostname) || url.port || url.username || url.password) continue;
    const parts = url.pathname.split("/").filter(Boolean);
    let id: string | null | undefined;
    if (url.hostname === "youtu.be") id = parts[0];
    else if (url.pathname === "/watch") id = url.searchParams.get("v");
    else if (["shorts", "embed", "live", "v"].includes(parts[0] ?? "")) id = parts[1];
    if (id && ID.test(id)) return id;
  }
  return null;
}
