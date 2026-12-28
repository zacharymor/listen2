// Spotify does not share audio data with new apps, so this is a made-up shape
// that is always the same for the same song, not the song's real waveform.
export function waveform(seed: string, bars: number): number[] {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Loud and quiet sections, like verses and choruses, with variation inside each.
  const sections = Array.from({ length: 9 }, () => 0.35 + random() * 0.65);
  return Array.from({ length: bars }, (_, i) => {
    const position = (i / bars) * (sections.length - 1);
    const section = Math.floor(position);
    const blend = position - section;
    const loudness = sections[section] * (1 - blend) + sections[section + 1] * blend;
    const fade = Math.min(1, (i + 2) / 6, (bars - i + 1) / 6);
    return Math.max(8, Math.round(100 * loudness * fade * (0.45 + random() * 0.55)));
  });
}
