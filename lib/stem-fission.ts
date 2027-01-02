// Shared by the page and the server: the public Stem Fission demo on Hugging Face and what it returns.
export const SPACE = process.env.NEXT_PUBLIC_STEM_SPACE ?? "hugging-apps/stem-fission";
export const STEMS = ["vocals", "drums", "bass", "other"] as const;
export type StemName = (typeof STEMS)[number];
export const MODELS = ["v1-Large", "v1-Small"] as const;

type StemFile = { url?: string } | null;

// The demo returns each stem as a component update, with the file under "value".
export function stemUrls(data: unknown): { name: StemName; url: string }[] {
  const files = (Array.isArray(data) ? data : []) as (StemFile | { value?: StemFile })[];
  const stems: { name: StemName; url: string }[] = [];
  for (const [i, name] of STEMS.entries()) {
    const item = files[i];
    const url = (item && typeof item === "object" && "value" in item ? item.value : (item as StemFile))?.url;
    if (url) stems.push({ name, url });
  }
  return stems;
}

export function stemError(text: string) {
  return /quota|runs limit/i.test(text)
    ? "Hugging Face's free GPU allowance has run out for now. Try again later."
    : text || "Stem Fission couldn't split that clip.";
}

export function progressText(status: {
  stage?: string;
  position?: number;
  progress_data?: { index: number | null; length: number | null }[];
}) {
  if (status.stage === "pending" && status.position) {
    return `Waiting in Stem Fission's queue (number ${status.position + 1})`;
  }
  const progress = status.progress_data?.[0];
  const percent =
    progress?.index != null && progress.length ? ` (${Math.round((progress.index / progress.length) * 100)}%)` : "";
  return `Splitting the song${percent}`;
}
