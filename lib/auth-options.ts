import type { BetterAuthOptions } from "better-auth";

// Shared by the site, the migration script and the tests.
export function authOptions(database: BetterAuthOptions["database"]) {
  return {
    appName: "listen2",
    database,
    baseURL: process.env.BETTER_AUTH_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    socialProviders: {
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID ?? "",
        clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
        prompt: "select_account",
      },
      spotify: {
        clientId: process.env.SPOTIFY_CLIENT_ID ?? "",
        clientSecret: process.env.SPOTIFY_CLIENT_SECRET ?? "",
        // Spotify is something you connect to an account, not a way to create one.
        disableSignUp: true,
        // The default scope asks for an email address that Spotify no longer returns.
        // Add scopes here when a feature needs them, for example "user-top-read".
        disableDefaultScope: true,
        scope: [],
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
