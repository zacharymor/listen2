import { getSession } from "../../../lib/auth";
import { addSong, removeSong } from "../../../lib/songs";
import { parseSong } from "../../../lib/sonic";

const signedOut = () => Response.json({ error: "Signed out" }, { status: 401 });

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return signedOut();
  const song = parseSong(await request.json().catch(() => null));
  if (!song) return Response.json({ error: "Bad request" }, { status: 400 });
  return Response.json(await addSong(session.user.id, song));
}

export async function DELETE(request: Request) {
  const session = await getSession();
  if (!session) return signedOut();
  await removeSong(session.user.id, new URL(request.url).searchParams.get("id") ?? "");
  return new Response(null, { status: 204 });
}
