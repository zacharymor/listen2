import { createHash } from "node:crypto";

// listen2's own stem splitter: a Cloud Run job with GPUs, and a bucket that holds songs for a day.
// gpu/setup.sh creates everything named here. Vercel proves who it is with a short-lived token, so
// there is no Google key to keep.
const REGION = "us-central1";
const JOB = "listen2-stems";
export const MAX_UPLOAD_BYTES = 130_000_000; // Just over 10 minutes of 16-bit stereo at 48 kHz.
const LINK_SECONDS = 12 * 60 * 60;

export type Cloud = { project: string; token: string; account: string; bucket: string };

export const isCloudConfigured = () => Boolean(process.env.GCP_PROJECT_ID && process.env.GCP_PROJECT_NUMBER);

async function call(what: string, url: string, init: RequestInit) {
  const response = await fetch(url, { ...init, cache: "no-store" });
  if (!response.ok) throw new Error(`Google ${what}: ${response.status} ${(await response.text()).slice(0, 500)}`);
  return response;
}

const post = (token: string | null, body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
  body: JSON.stringify(body),
});

// Trades the token Vercel gives each request for one that acts as the website's Google account.
export async function connect(vercelToken: string | null): Promise<Cloud> {
  const project = process.env.GCP_PROJECT_ID!.trim();
  const number = process.env.GCP_PROJECT_NUMBER!.trim();
  if (!vercelToken) throw new Error("Vercel sent no identity token.");
  const account = `listen2-web@${project}.iam.gserviceaccount.com`;
  const exchanged = await call(
    "sign-in",
    "https://sts.googleapis.com/v1/token",
    post(null, {
      audience: `//iam.googleapis.com/projects/${number}/locations/global/workloadIdentityPools/vercel/providers/vercel`,
      grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
      requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
      scope: "https://www.googleapis.com/auth/cloud-platform",
      subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
      subjectToken: vercelToken,
    }),
  ).then((response) => response.json());
  const { accessToken } = await call(
    "account",
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${account}:generateAccessToken`,
    post(exchanged.access_token, { scope: ["https://www.googleapis.com/auth/cloud-platform"], lifetime: "900s" }),
  ).then((response) => response.json());
  return { project, token: accessToken, account, bucket: `${project}-listen2-stems` };
}

const encode = (text: string) =>
  encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

// The text Google expects to be signed for a link (signature version 4), and the link without its signature.
export function linkToSign(
  cloud: Pick<Cloud, "account" | "bucket">,
  method: "GET" | "PUT",
  name: string,
  now: Date,
  { headers = {}, query = {} }: { headers?: Record<string, string>; query?: Record<string, string> } = {},
) {
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const scope = `${time.slice(0, 8)}/auto/storage/goog4_request`;
  const signed = Object.entries({ host: "storage.googleapis.com", ...headers }).sort(([a], [b]) => (a < b ? -1 : 1));
  const names = signed.map(([key]) => key).join(";");
  const params = Object.entries({
    "X-Goog-Algorithm": "GOOG4-RSA-SHA256",
    "X-Goog-Credential": `${cloud.account}/${scope}`,
    "X-Goog-Date": time,
    "X-Goog-Expires": String(LINK_SECONDS),
    "X-Goog-SignedHeaders": names,
    ...query,
  })
    .map(([key, value]) => `${encode(key)}=${encode(value)}`)
    .sort()
    .join("&");
  const path = `/${cloud.bucket}/${name.split("/").map(encode).join("/")}`;
  const canonical = [method, path, params, ...signed.map(([key, value]) => `${key}:${value}`), "", names, "UNSIGNED-PAYLOAD"];
  const hash = createHash("sha256").update(canonical.join("\n")).digest("hex");
  return { text: ["GOOG4-RSA-SHA256", time, scope, hash].join("\n"), url: `https://storage.googleapis.com${path}?${params}` };
}

async function link(cloud: Cloud, ...rest: Parameters<typeof linkToSign> extends [unknown, ...infer R] ? R : never) {
  const { text, url } = linkToSign(cloud, ...rest);
  const { signedBlob } = await call(
    "signing",
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${cloud.account}:signBlob`,
    post(cloud.token, { payload: Buffer.from(text).toString("base64") }),
  ).then((response) => response.json());
  return `${url}&X-Goog-Signature=${Buffer.from(signedBlob, "base64").toString("hex")}`;
}

// The browser sends the song straight to the bucket, because Vercel limits the size of a request.
export async function uploadLink(cloud: Cloud, id: string) {
  const headers = { "content-type": "audio/wav", "x-goog-content-length-range": `0,${MAX_UPLOAD_BYTES}` };
  return { url: await link(cloud, "PUT", `jobs/${id}/song.wav`, new Date(), { headers }), headers };
}

export const downloadLink = (cloud: Cloud, id: string, file: string, saveAs: string) =>
  link(cloud, "GET", `jobs/${id}/${file}`, new Date(), {
    query: { "response-content-disposition": `attachment; filename="${saveAs}"` },
  });

const objects = (cloud: Cloud) => `https://storage.googleapis.com/storage/v1/b/${cloud.bucket}/o`;
const bearer = (cloud: Cloud): RequestInit => ({ headers: { authorization: `Bearer ${cloud.token}` } });

export async function listFiles(cloud: Cloud, id: string): Promise<string[]> {
  const prefix = `jobs/${id}/`;
  const body = await call("files", `${objects(cloud)}?${new URLSearchParams({ prefix, fields: "items(name)" })}`, bearer(cloud))
    .then((response) => response.json());
  return ((body.items ?? []) as { name: string }[]).map((item) => item.name.slice(prefix.length));
}

export const readJson = (cloud: Cloud, id: string, file: string) =>
  call("file", `${objects(cloud)}/${encodeURIComponent(`jobs/${id}/${file}`)}?alt=media`, bearer(cloud)).then((response) =>
    response.json(),
  );

// Starts the three GPUs. Returns the name of the run, or null if this song was already started.
export async function startSplit(cloud: Cloud, id: string, quality: string): Promise<string | null> {
  // Only one request can create this file, so a double click never pays for two splits.
  const claim = await fetch(
    `https://storage.googleapis.com/upload/storage/v1/b/${cloud.bucket}/o?${new URLSearchParams({
      uploadType: "media",
      name: `jobs/${id}/started`,
      ifGenerationMatch: "0",
    })}`,
    { method: "POST", headers: { authorization: `Bearer ${cloud.token}`, "content-type": "text/plain" }, body: quality },
  );
  if (claim.status === 412) return null;
  if (!claim.ok) throw new Error(`Google files: ${claim.status} ${(await claim.text()).slice(0, 500)}`);
  const env = [
    { name: "JOB_ID", value: id },
    { name: "QUALITY", value: quality },
  ];
  const operation = await call(
    "job",
    `https://run.googleapis.com/v2/projects/${cloud.project}/locations/${REGION}/jobs/${JOB}:run`,
    post(cloud.token, { overrides: { containerOverrides: [{ env }] } }),
  ).then((response) => response.json());
  return String(operation.metadata?.name ?? "").split("/").pop() ?? "";
}

// Whether a run has ended, for splits that stop without a word.
export async function hasEnded(cloud: Cloud, run: string): Promise<boolean> {
  const body = await call(
    "run",
    `https://run.googleapis.com/v2/projects/${cloud.project}/locations/${REGION}/jobs/${JOB}/executions/${run}`,
    bearer(cloud),
  ).then((response) => response.json());
  return Boolean(body.completionTime);
}
