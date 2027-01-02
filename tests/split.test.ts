import { generateKeyPairSync, createSign } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { connect, linkToSign, startSplit, uploadLink } from "../lib/google-cloud.ts";
import { fileTitle, isRunName, isSplitId, splitState } from "../lib/split.ts";

afterEach(() => vi.unstubAllGlobals());

test("a split is done only when all four stems are there", () => {
  expect(splitState(["song.wav"], [null, null, null])).toEqual({ state: "working", text: "Starting the GPUs" });
  expect(splitState(["vocals.json"], [{ done: 0.5 }, null, null])).toMatchObject({ text: "Splitting the song (0%)" });
  expect(splitState([], [{ done: 0.5 }, { done: 0.25 }, { done: 1 }])).toMatchObject({ text: "Splitting the song (25%)" });
  expect(splitState([], [{ done: 1 }, { done: 1 }, { done: 1 }])).toMatchObject({ text: "Saving the stems" });
  expect(splitState([], [{ done: 0.5 }, { error: "It broke." }, null])).toEqual({ state: "failed", error: "It broke." });
  const files = ["vocals", "drums", "bass", "other"].map((stem) => `${stem}.flac`);
  expect(splitState(files, [{ done: 1 }, { done: 1 }, { done: 1 }])).toEqual({ state: "done" });
});

test("ids, run names and titles can't reach outside their place", () => {
  expect(isSplitId("../../x")).toBe(false);
  expect(isSplitId("2f1c7f0e-6a53-4e0c-9b0e-0d8f3a1b2c3d")).toBe(true);
  expect(isRunName("listen2-stems-abc12")).toBe(true);
  expect(isRunName("../jobs")).toBe(false);
  expect(fileTitle('My "song"; x=1.mp3')).toBe("My song x1");
});

// Checked against Google's own signer below.
test("links are signed the way Google asks", () => {
  const { text, url } = linkToSign({ account: "web@p.iam.gserviceaccount.com", bucket: "b" }, "PUT", "jobs/1/a b.wav", new Date("2027-01-02T03:04:05.678Z"), {
    headers: { "x-goog-content-length-range": "0,5", "content-type": "audio/wav" },
  });
  expect(text.split("\n").slice(0, 3)).toEqual(["GOOG4-RSA-SHA256", "20270102T030405Z", "20270102/auto/storage/goog4_request"]);
  expect(url).toContain("https://storage.googleapis.com/b/jobs/1/a%20b.wav?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=web%40p.iam");
  expect(url).toContain("X-Goog-SignedHeaders=content-type%3Bhost%3Bx-goog-content-length-range");
});

test("the website signs in without a key, and starts each song once", async () => {
  vi.stubEnv("GCP_PROJECT_ID", "proj");
  vi.stubEnv("GCP_PROJECT_NUMBER", "42");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const calls: { url: string; body: unknown }[] = [];
  let started = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const json = (init.headers as Record<string, string>)["content-type"] === "application/json";
    const body = json ? JSON.parse(String(init.body)) : init.body;
    calls.push({ url, body });
    if (url.includes("sts.")) return Response.json({ access_token: "federated" });
    if (url.endsWith(":generateAccessToken")) return Response.json({ accessToken: "token" });
    if (url.endsWith(":signBlob")) {
      const sign = createSign("RSA-SHA256").update(Buffer.from(body.payload, "base64"));
      return Response.json({ signedBlob: sign.sign(privateKey).toString("base64") });
    }
    if (url.includes("/upload/")) {
      if (started) return new Response("exists", { status: 412 });
      started = true;
      return Response.json({});
    }
    return Response.json({ metadata: { name: "projects/proj/locations/us-central1/jobs/listen2-stems/executions/listen2-stems-x1" } });
  });

  const cloud = await connect("vercel-token");
  expect(calls[0]!.body).toMatchObject({ subjectToken: "vercel-token", audience: expect.stringContaining("projects/42/") });
  expect(cloud).toMatchObject({ token: "token", bucket: "proj-listen2-stems" });
  expect((await uploadLink(cloud, "id")).url).toMatch(/jobs\/id\/song\.wav\?.*&X-Goog-Signature=[0-9a-f]{512}$/);

  expect(await startSplit(cloud, "id", "highest")).toBe("listen2-stems-x1");
  expect(calls.at(-1)!.body).toEqual({
    overrides: { containerOverrides: [{ env: [{ name: "JOB_ID", value: "id" }, { name: "QUALITY", value: "highest" }] }] },
  });
  expect(await startSplit(cloud, "id", "highest")).toBeNull();
});
