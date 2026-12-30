// A run is its list of events. The page draws from them, the disk stores them, a restarted hub rebuilds from
// them, and a recording is nothing more than an old list played back.

import type { Done, FileInfo, Held, Question, Step } from '../copy/types.ts';

export type Guess = {
  /** How likely the owner is to pick this, from 0 to 1. */
  p: number;
  /** The past decision that says so, in words, if there is one. */
  because: string | null;
};

export type Sent = { kind: Held['kind']; to: string; ok: boolean; note: string };

export type EventBody =
  | { type: 'job'; key: string; title: string; ask: string; computers: 'sprites' | 'folders'; brain: string; most: number; finishAll: boolean; questions?: number }
  | { type: 'life'; life: string; from: string | null; answer: string | null; custom: boolean; guess: Guess }
  | { type: 'seat'; life: string; computer: string; how: 'first' | 'stayed' | 'copied' | 'rewound'; ms: number; url: string | null; displaced: string | null }
  | { type: 'step'; life: string; kind: Step['kind']; text: string }
  | { type: 'asked'; life: string; question: Question; grace: number; who: string | null }
  | { type: 'later'; life: string }
  | { type: 'finished'; life: string; done: Done; held: Held[]; files: FileInfo[]; took: number }
  | { type: 'asleep'; life: string }
  | { type: 'trouble'; life: string; text: string; again: boolean }
  | { type: 'answered'; life: string; answer: string; by: string }
  | { type: 'chosen'; life: string; lead: number }
  /** `where` is the first place it went, and `box` its folder in Box, when both have it. */
  | { type: 'filed'; life: string; where: string; box?: string }
  | { type: 'real'; life: string; sent: Sent[] }
  | { type: 'spend'; usd: number; calls: number }
  | { type: 'returned' }
  | { type: 'settled' };

/** `n` counts up from 1 within a run, so a page that loses its connection can ask for what it missed. */
export type Ev = EventBody & { n: number; at: number };

/** Passing news, sent to whoever is watching and never stored. */
export type Whisper = { type: 'writing'; life: string; file: string; bytes: number };
