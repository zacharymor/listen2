import { STEMS } from "./stem-fission.ts";

// Shared by the page and the server: what a split on listen2's own GPUs looks like.
export const QUALITIES = ["highest", "medium"] as const;
export type Quality = (typeof QUALITIES)[number];
export const MAX_SPLIT_SECONDS = 600;
export const SEPARATED = ["vocals", "drums", "bass"] as const;

// What one GPU reports about its stem.
export type Report = { done?: number; error?: string };

export const isSplitId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/.test(value);
export const isRunName = (value: unknown): value is string => typeof value === "string" && /^listen2-stems-[a-z0-9-]{1,40}$/.test(value);

export type SplitState = { state: "done" } | { state: "failed"; error: string } | { state: "working"; text: string };

// The stems' files, once they are all there, or how far the slowest GPU is.
export function splitState(files: string[], reports: (Report | null)[]): SplitState {
  const error = reports.find((report) => report?.error)?.error;
  if (error) return { state: "failed", error };
  if (STEMS.every((stem) => files.includes(`${stem}.flac`))) return { state: "done" };
  if (reports.every((report) => !report)) return { state: "working", text: "Starting the GPUs" };
  const slowest = Math.min(...reports.map((report) => report?.done ?? 0));
  if (slowest >= 1) return { state: "working", text: "Saving the stems" };
  return { state: "working", text: `Splitting the song (${Math.round(slowest * 100)}%)` };
}

// A name that is safe in a download header and on a disk.
export const fileTitle = (title: string) =>
  title.replace(/\.[a-z0-9]+$/i, "").replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "song";
