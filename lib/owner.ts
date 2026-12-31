// listen2 is private for now: only the Google account in OWNER_EMAIL can use it. The address stays
// in the environment because this repository is public. Without it, nobody gets in.
export function isOwner(email: string | null | undefined) {
  const owner = process.env.OWNER_EMAIL?.trim().toLowerCase();
  return Boolean(owner) && email?.trim().toLowerCase() === owner;
}

// Everything anyone can reach: the page with the login button, and the login itself.
const OPEN_PATHS = new Set([
  "/",
  "/icon.svg",
  "/api/auth/sign-in/social",
  "/api/auth/callback/google",
  "/api/auth/callback/spotify",
  "/api/auth/sign-out",
  "/api/auth/error",
]);

export const isOpenPath = (pathname: string) => OPEN_PATHS.has(pathname);
