import { Blobatar } from '@blobatar/react';
import { happy, idle, scared, shy, surprised, unsure } from 'blobatar/expression';
import 'blobatar/motion.css';

/** A face is the wallet: the same address always draws the same one, a look-alike address draws a different one. */
export type Mood = 'idle' | 'happy' | 'unsure' | 'shy' | 'scared' | 'surprised';
const MOODS = { idle, happy, unsure, shy, scared, surprised };

/** Each address gets its own full-colour hue, picked from the seed. Greens and teals (about 100° to 200°) are skipped: Lanner has no green. */
const HUES = [15, 35, 55, 75, 90, 215, 240, 265, 290, 315, 340];
/** The dull greys and the near-black tones sit outside 0.45 to 0.68, so faces stay in the saturated middle of the swatch set. */
function toneFor(seed: string): number {
  return 0.5 + ((hashOf(seed) >>> 8) % 4) * 0.055;
}
function hashOf(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return h >>> 0;
}
function hueFor(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return HUES[(h >>> 0) % HUES.length]!;
}

export function WalletFace({ seed, size, mood = 'idle', animate = 'always' }: { seed: string; size: number | string; mood?: Mood; animate?: 'hover' | 'always' }) {
  return <Blobatar name={seed.toLowerCase()} size={typeof size === 'number' ? size : undefined} hue={hueFor(seed.toLowerCase())} tone={toneFor(seed.toLowerCase())} animate={animate} expression={MOODS[mood]} {...(typeof size === 'string' ? { style: { width: size, height: size } } : {})} />;
}
