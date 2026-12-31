import reference from "./sonic-reference.json" with { type: "json" };

// A song's sonic fingerprint: 512 numbers from LAION's CLAP music model. Songs that sound alike get
// fingerprints that point the same way. sonic-reference.json holds the average fingerprint of 120
// clips in ten genres, and the model's fingerprints of phrases such as "This is a jazz song."
export const SIZE = 512;
export const MODEL = "larger_clap_music_and_speech/q8";
export const SAMPLE_RATE = 48_000;
const WINDOW_SECONDS = 10;

export type Song = { id: string; title: string; seconds: number; hash: string; embedding: number[] };

function unpack(text: string) {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return Array.from(new Int16Array(bytes.buffer), (value) => value / 32767);
}
const dot = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i]!, 0);
const mean = unpack(reference.mean);
const labels = (list: typeof reference.genre) => list.map((label) => ({ ...label, vector: unpack(label.vector) }));
const GENRES = labels(reference.genre);
const MOODS = labels(reference.mood);

export function normalize(vector: number[]) {
  const length = Math.hypot(...vector);
  return length > 0 ? vector.map((value) => value / length) : vector;
}

// All music shares a lot of its fingerprint. Taking away the average leaves what sets a song apart.
const distinct = (song: Song) => normalize(song.embedding.map((value, i) => value - mean[i]!));

// Where to listen: up to five ten-second windows spread over the song, skipping the very start and end.
export function windowStarts(seconds: number) {
  if (seconds <= WINDOW_SECONDS) return [0];
  const count = Math.min(5, Math.ceil(seconds / WINDOW_SECONDS));
  const room = seconds - WINDOW_SECONDS;
  return Array.from({ length: count }, (_, i) => (room * (i + 0.5)) / count);
}

export function similar(song: Song, songs: Song[]) {
  const own = distinct(song);
  return songs
    .filter((other) => other.id !== song.id)
    .map((other) => ({ song: other, score: dot(own, distinct(other)) }))
    .sort((a, b) => b.score - a.score);
}

// Below this, two songs have no more in common than any two songs do.
export const WORTH_SUGGESTING = 0.1;

export function closeness(score: number) {
  if (score >= 0.6) return "Very close";
  if (score >= 0.35) return "Close";
  return "Some overlap";
}

function best(song: Song, options: typeof GENRES) {
  let name = "";
  let top = -Infinity;
  for (const option of options) {
    const score = (dot(song.embedding, option.vector) - option.average) / option.spread;
    if (score > top) [name, top] = [option.name, score];
  }
  return name;
}
export const guess = (song: Song) => ({ genre: best(song, GENRES), mood: best(song, MOODS) });

export function counts(names: string[]) {
  const totals = new Map<string, number>();
  for (const name of names) totals.set(name, (totals.get(name) ?? 0) + 1);
  return [...totals].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// The song closest to all the others, and the one furthest from them.
export function extremes(songs: Song[]) {
  if (songs.length < 3) return null;
  const ranked = songs
    .map((song) => ({ song, score: similar(song, songs).reduce((sum, match) => sum + match.score, 0) }))
    .sort((a, b) => b.score - a.score);
  return { typical: ranked[0]!.song, unusual: ranked.at(-1)!.song };
}

// Flattens the fingerprints to two directions, the ones along which these songs differ most, so
// that songs that sound alike land near each other. Both results run from 0 to 1.
export function soundMap(songs: Song[]) {
  const n = songs.length;
  const vectors = songs.map(distinct);
  const center = Array.from({ length: SIZE }, (_, i) => vectors.reduce((sum, v) => sum + v[i]!, 0) / n);
  const rows = vectors.map((v) => v.map((value, i) => value - center[i]!));
  const gram = rows.map((a) => rows.map((b) => dot(a, b)));
  const axes: number[][] = [];
  for (let axis = 0; axis < 2; axis++) {
    let v = normalize(songs.map((_, i) => Math.sin((i + 1) * (axis + 1.7))));
    for (let round = 0; round < 200; round++) {
      v = gram.map((row) => dot(row, v));
      for (const done of axes) {
        const overlap = dot(v, done);
        v = v.map((value, i) => value - overlap * done[i]!);
      }
      v = normalize(v);
    }
    axes.push(v);
  }
  const scale = (axis: number[]) => {
    const low = Math.min(...axis);
    const range = Math.max(...axis) - low;
    return axis.map((value) => (range > 1e-9 ? (value - low) / range : 0.5));
  };
  const [x, y] = [scale(axes[0]!), scale(axes[1]!)];
  return songs.map((song, i) => ({ song, x: x[i]!, y: y[i]! }));
}

// Checks what a browser sends before it is stored.
export function parseSong(body: unknown): Omit<Song, "id"> | null {
  const { title, seconds, hash, embedding } = (body ?? {}) as Record<string, unknown>;
  if (typeof title !== "string" || !title.trim() || title.length > 200) return null;
  if (typeof seconds !== "number" || !(seconds > 0 && seconds <= 3600)) return null;
  if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return null;
  if (!Array.isArray(embedding) || embedding.length !== SIZE) return null;
  if (!embedding.every((value) => typeof value === "number" && Number.isFinite(value))) return null;
  if (!(Math.hypot(...embedding) > 0)) return null;
  return { title: title.trim(), seconds, hash, embedding: normalize(embedding) };
}
