import type { BetterAuthOptions } from "better-auth";
import { parseJamLink } from "./jam.ts";
import { PLAYBACK_SCOPE, PLAYER_SCOPES } from "./now-playing.ts";

// Values pasted into Vercel can carry a stray line break, which Google rejects.
const env = (name: string) => process.env[name]?.trim() ?? "";

// Only Spotify links are stored, whatever a browser sends.
const jamLinkInput = {
  "~standard": {
    version: 1 as const,
    vendor: "listen2",
    validate(value: unknown) {
      const link = typeof value === "string" ? parseJamLink(value) : null;
      if (value !== null && !link) return { issues: [{ message: "Not a Jam invite link" }] };
      return { value: link };
    },
  },
};

// Shared by the site, the migration script and the tests.
export function authOptions(database: BetterAuthOptions["database"]) {
  return {
    appName: "listen2",
    database,
    baseURL: process.env.BETTER_AUTH_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    socialProviders: {
      google: {
        clientId: env("GOOGLE_CLIENT_ID"),
        clientSecret: env("GOOGLE_CLIENT_SECRET"),
        prompt: "select_account",
      },
      spotify: {
        clientId: env("SPOTIFY_CLIENT_ID"),
        clientSecret: env("SPOTIFY_CLIENT_SECRET"),
        // Spotify is something you connect to an account, not a way to create one.
        disableSignUp: true,
        // Accounts connected before a scope was added here have to connect again to grant it.
        disableDefaultScope: true,
        // Spotify's player asks for the last two, although it no longer returns an email address.
        scope: [PLAYBACK_SCOPE, ...PLAYER_SCOPES, "user-read-email", "user-read-private"],
      },
    },
    user: {
      additionalFields: {
        // The invite link behind the Jam QR code. Stored so that it shows on all of a person's devices.
        jamLink: { type: "string", required: false, validator: { input: jamLinkInput } },
      },
    },
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        // A signed-in user may connect a Spotify account under any email.
        trustedProviders: ["spotify"],
        allowDifferentEmails: true,
        // Without this, a Spotify login with a matching, unverified email
        // could be attached to somebody else's account.
        disableImplicitLinking: true,
      },
    },
    session: {
      // Lets people disconnect Spotify without signing in again first.
      freshAge: 0,
    },
    onAPIError: { errorURL: "/" },
  } satisfies BetterAuthOptions;
}
