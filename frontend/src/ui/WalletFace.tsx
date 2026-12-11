import { Blobatar } from '@blobatar/react';
import { happy, idle, scared, shy, surprised, unsure } from 'blobatar/expression';
import 'blobatar/motion.css';

/** A face is the wallet: the same address always draws the same one, a look-alike address draws a different one. */
export type Mood = 'idle' | 'happy' | 'unsure' | 'shy' | 'scared' | 'surprised';
const MOODS = { idle, happy, unsure, shy, scared, surprised };

/** Hue locked to Lanner yellow (OKLCh ~90°): the seed still drives shape and shade, so faces stay distinct, but no face can come out mint, green, blue or purple. */
const LANNER_HUE = 90;

export function WalletFace({ seed, size, mood = 'idle', animate = 'always' }: { seed: string; size: number | string; mood?: Mood; animate?: 'hover' | 'always' }) {
  return <Blobatar name={seed.toLowerCase()} size={typeof size === 'number' ? size : undefined} hue={LANNER_HUE} animate={animate} expression={MOODS[mood]} {...(typeof size === 'string' ? { style: { width: size, height: size } } : {})} />;
}
