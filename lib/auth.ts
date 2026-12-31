import "server-only";
import { betterAuth } from "better-auth";
import { headers } from "next/headers";
import { Pool } from "pg";
import { authOptions } from "./auth-options";
import { isOwner } from "./owner";

const REQUIRED = [
  "BETTER_AUTH_URL",
  "BETTER_AUTH_SECRET",
  "DATABASE_URL",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
];

export const isLoginConfigured = () => REQUIRED.every((name) => process.env[name]);
export const isSpotifyConfigured = () =>
  Boolean(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);

let pool: Pool | undefined;
export const getPool = () => (pool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5 }));

const createAuth = () => betterAuth(authOptions(getPool()));

let instance: ReturnType<typeof createAuth> | undefined;

// Created on first use so the site can build before the credentials exist.
export const getAuth = () => (instance ??= createAuth());

// The owner's session, or null. Anyone else counts as signed out, even with an older session.
export async function getSession() {
  // Read first so pages that check the session are never prerendered.
  const requestHeaders = await headers();
  if (!isLoginConfigured()) return null;
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  return isOwner(session?.user.email) ? session : null;
}
