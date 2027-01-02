import { decodeWav, encodeWav, type Pcm } from "./wav.ts";

// The Stem Fission demo boosts every stem to full volume when it saves it. A stem with next to
// nothing in it, such as the vocals of an instrumental part, then plays its faint leftovers of the
// other instruments as loud as a real stem. Together the stems add up to the clip, so the volumes
// they really had are the ones that best rebuild it.
export function stemVolumes(clip: Pcm, stems: Pcm[]): number[] | null {
  const frames = Math.min(clip.samples.length / clip.channels, ...stems.map((stem) => stem.samples.length / stem.channels));
  if (!stems.length || !(frames > 0) || stems.some((stem) => stem.sampleRate !== clip.sampleRate)) return null;
  const at = (sound: Pcm, frame: number, channel: number) =>
    sound.samples[frame * sound.channels + Math.min(channel, sound.channels - 1)]!;

  const n = stems.length;
  const gram = stems.map(() => new Array<number>(n).fill(0));
  const target = new Array<number>(n).fill(0);
  const values = new Array<number>(n).fill(0);
  let power = 0;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < 2; channel++) {
      const sample = at(clip, frame, channel);
      power += sample * sample;
      for (let i = 0; i < n; i++) values[i] = at(stems[i]!, frame, channel);
      for (let i = 0; i < n; i++) {
        target[i]! += values[i]! * sample;
        for (let j = 0; j <= i; j++) gram[i]![j]! += values[i]! * values[j]!;
      }
    }
  }
  if (power === 0) return null;
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) gram[j]![i] = gram[i]![j]!;

  // Least squares. A stem can't have a volume below zero, so one that comes out so is silent.
  let active = stems.map((_, i) => i).filter((i) => gram[i]![i]! > 0);
  const volumes = new Array<number>(n).fill(0);
  while (active.length) {
    const solution = solve(active.map((i) => active.map((j) => gram[i]![j]!)), active.map((i) => target[i]!));
    if (!solution) return null;
    const lowest = Math.min(...solution);
    if (lowest >= 0) {
      active.forEach((i, k) => (volumes[i] = solution[k]!));
      break;
    }
    active = active.filter((_, k) => solution[k] !== lowest);
  }

  // If the stems don't rebuild the clip, these volumes mean nothing.
  let left = power;
  for (let i = 0; i < n; i++) {
    left -= 2 * volumes[i]! * target[i]!;
    for (let j = 0; j < n; j++) left += volumes[i]! * volumes[j]! * gram[i]![j]!;
  }
  return left < 0.1 * power ? volumes : null;
}

function solve(matrix: number[][], target: number[]): number[] | null {
  const n = target.length;
  const rows = matrix.map((row, i) => [...row, target[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(rows[row]![col]!) > Math.abs(rows[pivot]![col]!)) pivot = row;
    [rows[col], rows[pivot]] = [rows[pivot]!, rows[col]!];
    if (Math.abs(rows[col]![col]!) < 1e-9 * matrix[col]![col]!) return null;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = rows[row]![col]! / rows[col]![col]!;
      for (let k = col; k <= n; k++) rows[row]![k]! -= factor * rows[col]![k]!;
    }
  }
  return rows.map((row, i) => row[n]! / row[i]!);
}

// The stems as WAV files at their real volumes, or null if those can't be worked out.
export function restoreVolumes(clip: ArrayBuffer, files: ArrayBuffer[]): ArrayBuffer[] | null {
  const mix = decodeWav(clip);
  const stems = files.map(decodeWav);
  if (!mix || !stems.every((stem) => stem !== null)) return null;
  const volumes = stemVolumes(mix, stems);
  if (!volumes) return null;
  return stems.map((stem, i) => {
    const channels = Array.from({ length: stem.channels }, () => new Float32Array(stem.samples.length / stem.channels));
    stem.samples.forEach((sample, k) => {
      channels[k % stem.channels]![Math.floor(k / stem.channels)] = (sample / 32768) * volumes[i]!;
    });
    return encodeWav(channels, stem.sampleRate);
  });
}
