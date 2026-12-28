import "server-only";
import { headers } from "next/headers";
import { getAuth } from "./auth";
import { fetchNowPlaying, PLAYBACK_SCOPE, PLAYER_SCOPES, type NowPlayingState } from "./now-playing";

export type SpotifyConnection =
  | { status: "none" }
  | { status: "connected"; accountId: string; name: string; url?: string; canPlay: boolean }
  | { status: "expired"; accountId: string }
  | { status: "unavailable"; accountId: string };

async function findSpotifyAccount(requestHeaders: Headers) {
  const accounts = await getAuth().api.listUserAccounts({ headers: requestHeaders });
  const spotify = accounts.filter((a) => a.providerId === "spotify");
  // Someone who reconnects with a different Spotify account has two. Use the one with full access.
  return (
    spotify.find((a) => a.scopes.includes(PLAYBACK_SCOPE) && canPlay(a.scopes)) ??
    spotify.find((a) => a.scopes.includes(PLAYBACK_SCOPE)) ??
    spotify[0]
  );
}

const canPlay = (scopes: string[]) => PLAYER_SCOPES.every((scope) => scopes.includes(scope));

export async function getNowPlaying(): Promise<NowPlayingState> {
  const requestHeaders = await headers();
  const account = await findSpotifyAccount(requestHeaders);
  if (!account?.scopes.includes(PLAYBACK_SCOPE)) return { status: "needs-permission" };
  try {
    const { accessToken } = await getAuth().api.getAccessToken({
      headers: requestHeaders,
      body: { accountId: account.id },
    });
    return await fetchNowPlaying(accessToken);
  } catch (error) {
    console.error("Could not read the current song from Spotify", error);
    return { status: "unavailable" };
  }
}

export async function getSpotifyConnection(): Promise<SpotifyConnection> {
  const requestHeaders = await headers();
  const { api } = getAuth();

  const account = await findSpotifyAccount(requestHeaders);
  if (!account) return { status: "none" };
  const accountId = account.id;

  let accessToken: string | undefined;
  try {
    // Refreshes the token first if it has expired.
    ({ accessToken } = await api.getAccessToken({
      headers: requestHeaders,
      body: { accountId },
    }));
  } catch (error) {
    console.error("Could not get a Spotify access token", error);
    return { status: "expired", accountId };
  }

  try {
    const response = await fetch("https://api.spotify.com/v1/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 401 || response.status === 403) {
      return { status: "expired", accountId };
    }
    if (!response.ok) return { status: "unavailable", accountId };
    const profile = await response.json();
    return {
      status: "connected",
      accountId,
      name: profile.display_name || profile.id,
      url: profile.external_urls?.spotify,
      canPlay: canPlay(account.scopes),
    };
  } catch (error) {
    console.error("Could not reach Spotify", error);
    return { status: "unavailable", accountId };
  }
}
