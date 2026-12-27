import "server-only";
import { headers } from "next/headers";
import { getAuth } from "./auth";

export type SpotifyConnection =
  | { status: "none" }
  | { status: "connected"; accountId: string; name: string; url?: string }
  | { status: "expired"; accountId: string }
  | { status: "unavailable"; accountId: string };

export async function getSpotifyConnection(): Promise<SpotifyConnection> {
  const requestHeaders = await headers();
  const { api } = getAuth();

  const accounts = await api.listUserAccounts({ headers: requestHeaders });
  const account = accounts.find((a) => a.providerId === "spotify");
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
    };
  } catch (error) {
    console.error("Could not reach Spotify", error);
    return { status: "unavailable", accountId };
  }
}
