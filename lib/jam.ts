const JAM_HOSTS = ["spotify.link", "spotify.app.link", "open.spotify.com"];
// Pages on open.spotify.com that are easily copied by mistake.
const NOT_A_JAM = /^\/(intl-[^/]+\/)?(embed|track|album|artist|playlist|episode|show|user|search|collection)?(\/|$)/;

// Finds the invite link in pasted text, because phones often share it with a message around it.
export function parseJamLink(text: string): string | null {
  for (const match of text.match(/https?:\/\/\S+/gi) ?? []) {
    if (match.length > 500 || !URL.canParse(match)) continue;
    const url = new URL(match);
    if (!JAM_HOSTS.includes(url.hostname) || url.port || url.username || url.password) continue;
    if (url.pathname === "/" || (url.hostname === "open.spotify.com" && NOT_A_JAM.test(url.pathname))) continue;
    url.protocol = "https:";
    return url.href;
  }
  return null;
}
