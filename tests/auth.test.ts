import { memoryAdapter } from "better-auth/adapters/memory";
import { betterAuth } from "better-auth";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const BASE = "http://127.0.0.1:3000";
type Row = Record<string, unknown>;
type GoogleUser = { sub: string; email: string };

let db: Record<string, Row[]>;
let auth: { handler: (request: Request) => Promise<Response> };
let google: GoogleUser;
let spotify: { id: string; status: number; email?: string };
let spotifyScope: string;

const jwt = (payload: object) =>
  ["{}", JSON.stringify(payload), "x"].map((part) => Buffer.from(part).toString("base64url")).join(".");

beforeEach(async () => {
  vi.stubEnv("BETTER_AUTH_URL", BASE);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-that-is-long-enough-1234567890");
  vi.stubEnv("OWNER_EMAIL", " Ana@example.com\n");
  for (const name of ["GOOGLE", "SPOTIFY"]) {
    vi.stubEnv(`${name}_CLIENT_ID`, `\n${name}-id`);
    vi.stubEnv(`${name}_CLIENT_SECRET`, `${name}-secret\n`);
  }
  google = { sub: "g1", email: "ana@example.com" };
  spotify = { id: "s1", status: 200 };
  spotifyScope = "user-read-currently-playing";
  // Stand-ins for Google and Spotify. Everything else is the real login code.
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      const id_token = jwt({ ...google, name: "Ana Lee", email_verified: true });
      return Response.json({ access_token: "google-access", id_token, expires_in: 3600 });
    }
    if (url.startsWith("https://accounts.spotify.com/api/token")) {
      return Response.json({ access_token: "spotify-access", refresh_token: "spotify-refresh", expires_in: 3600, scope: spotifyScope });
    }
    if (url === "https://api.spotify.com/v1/me") {
      const { status, ...profile } = spotify;
      return Response.json({ ...profile, display_name: "Ana", images: [] }, { status });
    }
    throw new Error(`Unexpected request to ${url}`);
  });
  const { authOptions } = await import("../lib/auth-options.ts");
  db = { user: [], session: [], account: [], verification: [] };
  auth = betterAuth(authOptions(memoryAdapter(db)));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

class Browser {
  cookies = new Map<string, string>();

  async request(path: string, body?: object) {
    const response = await auth.handler(
      new Request(BASE + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin: BASE,
          "content-type": "application/json",
          cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        },
        body: body && JSON.stringify(body),
      }),
    );
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/)!;
      this.cookies.set(name, value);
    }
    return response;
  }

  // Starts a login, then returns from the provider as if the person approved it.
  async approve(path: string, provider: string) {
    const start = await this.request(path, {
      provider,
      callbackURL: "/dashboard",
      errorCallbackURL: "/failed",
    });
    const url = new URL((await start.json()).url);
    expect(url.searchParams.get("redirect_uri")).toBe(`${BASE}/api/auth/callback/${provider}`);
    const state = url.searchParams.get("state");
    const end = await this.request(`/api/auth/callback/${provider}?code=ok&state=${state}`);
    return end.headers.get("location");
  }

  signIn = (provider = "google") => this.approve("/api/auth/sign-in/social", provider);
  connectSpotify = () => this.approve("/api/auth/link-social", "spotify");
}

const spotifyAccounts = () => db.account.filter((a) => a.providerId === "spotify");

test("Google creates an account, then Spotify connects to it", async () => {
  const ana = new Browser();
  expect(await ana.signIn()).toBe("/dashboard");
  expect(await ana.connectSpotify()).toBe("/dashboard");

  expect(db.user).toHaveLength(1);
  expect(spotifyAccounts()).toMatchObject([{ accountId: "s1", userId: db.user[0].id }]);
});

test("line breaks around pasted credentials are ignored", async () => {
  const response = await new Browser().request("/api/auth/sign-in/social", { provider: "google" });
  const url = new URL((await response.json()).url);
  expect(url.searchParams.get("client_id")).toBe("GOOGLE-id");
});

test("Spotify tokens are not stored in plain text", async () => {
  const ana = new Browser();
  await ana.signIn();
  await ana.connectSpotify();
  expect(spotifyAccounts()[0].refreshToken).toBeTruthy();
  expect(JSON.stringify(spotifyAccounts())).not.toMatch(/spotify-(access|refresh)/);
});

test("connecting Spotify needs a signed-in user", async () => {
  const response = await new Browser().request("/api/auth/link-social", { provider: "spotify" });
  expect(response.status).toBe(401);
});

test("a Spotify login cannot create an account or take over one with the same email", async () => {
  await new Browser().signIn();
  spotify = { id: "attacker", status: 200, email: "ana@example.com" };
  expect(await new Browser().signIn("spotify")).toMatch(/^\/failed\?error=/);
  spotify = { id: "stranger", status: 200, email: "new@example.com" };
  expect(await new Browser().signIn("spotify")).toMatch(/^\/failed\?error=/);
  expect(db.user).toHaveLength(1);
  expect(spotifyAccounts()).toHaveLength(0);
});

test("one Spotify account cannot be connected to two people", async () => {
  const ana = new Browser();
  await ana.signIn();
  await ana.connectSpotify();
  google = { sub: "g2", email: "ben@example.com" };
  vi.stubEnv("OWNER_EMAIL", "ben@example.com");
  const ben = new Browser();
  await ben.signIn();
  expect(await ben.connectSpotify()).toContain("error=account_already_linked_to_different_user");
});

test("a Spotify account that is not on the test list gets a clear error", async () => {
  const ana = new Browser();
  await ana.signIn();
  spotify.status = 403;
  expect(await ana.connectSpotify()).toContain("error=unable_to_get_user_info");
  expect(spotifyAccounts()).toHaveLength(0);
});

test("Spotify can be disconnected without losing the account", async () => {
  const ana = new Browser();
  await ana.signIn();
  await ana.connectSpotify();
  // Even when the sign-in happened days ago.
  db.session[0].createdAt = new Date(Date.now() - 3 * 86_400_000);
  const accountId = spotifyAccounts()[0].id;
  const response = await ana.request("/api/auth/unlink-account", { accountId });
  expect(response.status).toBe(200);
  expect(spotifyAccounts()).toHaveLength(0);
  expect(db.user).toHaveLength(1);
});

test("connecting Spotify asks for permission to read the current song", async () => {
  const ana = new Browser();
  await ana.signIn();
  const response = await ana.request("/api/auth/link-social", { provider: "spotify" });
  const url = new URL((await response.json()).url);
  expect(url.searchParams.get("scope")).toBe("user-read-currently-playing");
});

test("an account connected before the permission existed gains it by connecting again", async () => {
  const ana = new Browser();
  await ana.signIn();
  spotifyScope = "";
  await ana.connectSpotify();
  expect(spotifyAccounts()[0].scope).toBeFalsy();
  spotifyScope = "user-read-currently-playing";
  await ana.connectSpotify();
  expect(spotifyAccounts()).toHaveLength(1);
  expect(spotifyAccounts()[0].scope).toBe("user-read-currently-playing");
});

test("a Jam link is saved to the account, and can be replaced only by another one or removed", async () => {
  const ana = new Browser();
  expect((await ana.request("/api/auth/update-user", { jamLink: "https://spotify.link/a" })).status).toBe(401);
  await ana.signIn();
  const save = async (jamLink: unknown) => (await ana.request("/api/auth/update-user", { jamLink })).status;
  const saved = async () => (await (await ana.request("/api/auth/get-session")).json()).user.jamLink;

  expect(await save("https://spotify.link/a")).toBe(200);
  expect(await saved()).toBe("https://spotify.link/a");
  expect(await save("https://example.com/a")).toBe(400);
  expect(await save(5)).toBe(400);
  expect(await saved()).toBe("https://spotify.link/a");
  expect(await save(null)).toBe(200);
  expect(await saved()).toBeNull();
});

test("another Google account cannot sign in, and nothing about it is stored", async () => {
  google = { sub: "g2", email: "ben@example.com" };
  expect(await new Browser().signIn()).toMatch(/^\/failed\?error=unable_to_create_user/);
  expect(db.user).toHaveLength(0);
  expect(db.account).toHaveLength(0);
  expect(db.session).toHaveLength(0);
});

test("an account made before listen2 was private cannot sign in again", async () => {
  google = { sub: "g2", email: "ben@example.com" };
  vi.stubEnv("OWNER_EMAIL", "ben@example.com");
  await new Browser().signIn();
  vi.stubEnv("OWNER_EMAIL", "ana@example.com");
  db.session = [];
  const ben = new Browser();
  expect(await ben.signIn()).toMatch(/^\/failed\?error=/);
  expect(db.session).toHaveLength(0);
});

test("nobody can sign in when the owner is not set", async () => {
  vi.stubEnv("OWNER_EMAIL", "");
  expect(await new Browser().signIn()).toMatch(/^\/failed\?error=/);
  expect(db.user).toHaveLength(0);
});
