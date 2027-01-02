import { getSession } from "../../../../lib/auth";
import { connect, downloadLink, hasEnded, isCloudConfigured, listFiles, readJson, startSplit } from "../../../../lib/google-cloud";
import { fileTitle, isRunName, isSplitId, QUALITIES, SEPARATED, splitState } from "../../../../lib/split";
import { STEMS } from "../../../../lib/stem-fission";

type Context = { params: Promise<{ id: string }> };
const fail = (error: string, status: number) => Response.json({ error }, { status });

// Starts the GPUs on a song that has been uploaded.
export async function POST(request: Request, { params }: Context) {
  if (!(await getSession())) return fail("Signed out", 401);
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const quality = QUALITIES.find((name) => name === body?.quality);
  if (!isCloudConfigured() || !isSplitId(id) || !quality) return fail("Bad request.", 400);
  try {
    const cloud = await connect(request.headers.get("x-vercel-oidc-token"));
    if (!(await listFiles(cloud, id)).includes("song.wav")) return fail("The song didn't arrive. Please try again.", 400);
    const run = await startSplit(cloud, id, quality);
    return run === null ? fail("This song is already being split.", 409) : Response.json({ run });
  } catch (error) {
    console.error("Couldn't start a split", error);
    return fail("listen2 couldn't start the GPUs.", 502);
  }
}

// How far a split is, and the stems once it's done.
export async function GET(request: Request, { params }: Context) {
  if (!(await getSession())) return fail("Signed out", 401);
  const { id } = await params;
  const search = new URL(request.url).searchParams;
  const run = search.get("run");
  if (!isCloudConfigured() || !isSplitId(id)) return fail("Bad request.", 400);
  try {
    const cloud = await connect(request.headers.get("x-vercel-oidc-token"));
    // Asked first, so that files written just before the end are still seen below.
    const ended = isRunName(run) && (await hasEnded(cloud, run));
    const files = await listFiles(cloud, id);
    const reports = await Promise.all(
      SEPARATED.map((stem) => (files.includes(`${stem}.json`) ? readJson(cloud, id, `${stem}.json`).catch(() => ({})) : null)),
    );
    const status = splitState(files, reports);
    if (status.state === "working" && ended) {
      return Response.json({ state: "failed", error: "The splitter stopped before it finished." });
    }
    if (status.state !== "done") return Response.json(status);
    const title = fileTitle(search.get("title") ?? "");
    const stems = await Promise.all(
      STEMS.map(async (name) => ({ name, url: await downloadLink(cloud, id, `${name}.flac`, `${title} - ${name}.flac`) })),
    );
    return Response.json({ state: "done", stems });
  } catch (error) {
    console.error("Couldn't check a split", error);
    return fail("listen2 couldn't check on the split.", 502);
  }
}
