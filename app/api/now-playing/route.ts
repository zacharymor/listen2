import { getSession } from "../../../lib/auth";
import { getNowPlaying } from "../../../lib/spotify";

export async function GET() {
  if (!(await getSession())) return Response.json({ error: "Signed out" }, { status: 401 });
  return Response.json(await getNowPlaying(), { headers: { "Cache-Control": "private, no-store" } });
}
