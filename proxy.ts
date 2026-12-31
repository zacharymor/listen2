import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "./lib/auth";
import { isOpenPath } from "./lib/owner";

// Keeps everyone but the owner out of every page and endpoint, including ones added later.
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isOpenPath(pathname) || (await getSession())) return NextResponse.next();
  if (pathname.startsWith("/api/")) {
    return Response.json({ error: "listen2 is private right now." }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/", request.url));
}

// Only the site's own scripts, styles and fonts skip the check.
export const config = { matcher: ["/((?!_next/static/).*)"] };
