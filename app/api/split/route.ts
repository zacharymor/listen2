import { randomUUID } from "node:crypto";
import { getSession } from "../../../lib/auth";
import { connect, isCloudConfigured, uploadLink } from "../../../lib/google-cloud";

// Whether listen2's own GPUs are set up. Without them the page uses the demo on Hugging Face.
export async function GET() {
  if (!(await getSession())) return Response.json({ error: "Signed out" }, { status: 401 });
  return Response.json({ enabled: isCloudConfigured() });
}

// Makes room for a song, and a link the browser can send it to.
export async function POST(request: Request) {
  if (!(await getSession())) return Response.json({ error: "Signed out" }, { status: 401 });
  if (!isCloudConfigured()) return Response.json({ error: "The splitter isn't set up." }, { status: 501 });
  try {
    const cloud = await connect(request.headers.get("x-vercel-oidc-token"));
    const id = randomUUID();
    return Response.json({ id, upload: await uploadLink(cloud, id) });
  } catch (error) {
    console.error("Couldn't prepare a split", error);
    return Response.json({ error: "listen2 couldn't reach Google Cloud." }, { status: 502 });
  }
}
