// Shared by the page and the server: the public Stem Fission demo on Hugging Face and what it returns.
export const SPACE = process.env.NEXT_PUBLIC_STEM_SPACE ?? "mrfakename/stem-fission";
export const STEMS = ["vocals", "drums", "bass", "other"] as const;
export type StemName = (typeof STEMS)[number];
export const MODELS = ["v1-Large", "v1-Small"] as const;

// What the demo's /separate takes. It scales the audio the way the model expects and keeps each stem
// at its real volume. Not every demo does: some hand the model raw 16-bit numbers, which are
// thousands of times too loud, and the vocals then end up in "other".
export function stemInputs<File>(file: File, model: (typeof MODELS)[number]) {
  const quality = model === "v1-Large" ? "Best" : "Fast";
  return [file, "Vocals, drums, bass and other", quality, false, "WAV 16-bit", "Auto", "Auto", "Auto"];
}

// The demo returns its mixer, then the stems' files in the order of STEMS, then details of the run.
export function stemUrls(data: unknown): { name: StemName; url: string }[] {
  const files = Array.isArray(data) && Array.isArray(data[1]) ? (data[1] as ({ url?: string } | null)[]) : [];
  if (files.length !== STEMS.length) return [];
  return STEMS.flatMap((name, i) => {
    const url = files[i]?.url;
    return url ? [{ name, url }] : [];
  });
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
