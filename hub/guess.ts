// Guessing what the owner will say.
//
// A processor doesn't wait to find out which way a branch goes. It looks at which way it went before, and gets
// on with it. This does the same for a person, and the history table is a vector index.
//
// For each option we write down the decision the owner would have made if they picked it, then ask which of
// those is closest in meaning to something they really did decide. No language model is involved. The guess only
// sets the order: the likeliest version runs first and stays where it is. A wrong guess costs a little time and
// never an answer.

import { mkdir, readFile, appendFile } from 'node:fs/promises';
import path from 'node:path';
import type { Question } from '../copy/types.ts';
import type { Guess } from './events.ts';

export type Past = { ask: string; chose: string; means: string };

export interface Memory {
  readonly kind: 'Pinecone' | 'this computer';
  /** How far apart two scores must be to matter. Embeddings from different models are spread differently. */
  readonly spread: number;
  /** How close a past decision must be before we point to it as the reason. A wrong reason is worse than none. */
  readonly close: number;
  /** The past decision closest to one they might make now. `who` can be several memories, searched together. */
  nearest(who: string[], might: Past): Promise<{ past: Past; near: number } | null>;
  remember(who: string, p: Past): Promise<void>;
  /** The few past decisions closest to some words, the closest first. */
  search(who: string[], words: string, most: number): Promise<{ past: Past; near: number }[]>;
}

/** The choice comes first and the question last: what they went for matters more than how it was put. */
export const decision = (p: Past) => `They chose: ${p.chose}. ${p.means} The question was: ${p.ask}`;

export async function guess(memory: Memory, who: string[], q: Question): Promise<Guess[]> {
  const near = await Promise.all(q.options.map((o) => memory.nearest(who, { ask: q.ask, chose: o.label, means: o.means })));
  const even = 1 / q.options.length;
  if (near.every((n) => !n)) return q.options.map(() => ({ p: even, because: null }));
  const scores = near.map((n) => n?.near ?? 0);
  const best = Math.max(...scores);
  const weights = scores.map((s) => Math.exp((s - best) / memory.spread));
  const sum = weights.reduce((a, b) => a + b, 0);
  // Never let a guess rule anything out: people surprise you.
  const p = weights.map((w) => 0.08 + (1 - 0.08 * weights.length) * (w / sum));
  return q.options.map((_, i) => ({
    p: Number(p[i]!.toFixed(3)),
    because: p[i]! >= 0.55 && p[i] === Math.max(...p) && near[i] && near[i].near >= memory.close
      ? `Asked “${near[i].past.ask}” before, you chose “${near[i].past.chose}”.` : null,
  }));
}

// ---- memory without Pinecone -------------------------------------------------------------------------------

/**
 * Keeps past decisions in a file and compares them by the words and pieces of words they share. Rough next to a
 * real embedding, but it works offline. Questions and choices are compared separately, because a question names
 * both of its answers, and the one that was turned down shouldn't count in its own favour.
 */
export class FileMemory implements Memory {
  readonly kind = 'this computer';
  readonly spread = 0.1;
  readonly close = 0.26;
  private dir: string;
  private cache = new Map<string, Known[]>();

  constructor(dir: string) {
    this.dir = dir;
  }

  private file = (who: string) => path.join(this.dir, `${who.replace(/[^a-z0-9-]/gi, '_')}.jsonl`);

  private async all(who: string) {
    let list = this.cache.get(who);
    if (!list) {
      const text = await readFile(this.file(who), 'utf8').catch(() => '');
      list = text.trim().split('\n').filter(Boolean).map((l) => known(JSON.parse(l) as Past));
      this.cache.set(who, list);
    }
    return list;
  }

  async nearest(who: string[], might: Past) {
    const m = known(might);
    let best: { past: Past; near: number } | null = null;
    for (const k of (await Promise.all(who.map((w) => this.all(w)))).flat()) {
      const near = 0.4 * cosine(m.ask, k.ask) + 0.6 * cosine(m.choice, k.choice);
      if (!best || near > best.near) best = { past: k.past, near };
    }
    return best;
  }

  async search(who: string[], words: string, most: number) {
    const said = bits(words), all = (await Promise.all(who.map((w) => this.all(w)))).flat();
    return all.map((k) => ({ past: k.past, near: 0.4 * cosine(said, k.ask) + 0.6 * cosine(said, k.choice) })).sort((a, b) => b.near - a.near).slice(0, most);
  }

  async remember(who: string, past: Past) {
    const list = await this.all(who);
    list.push(known(past));
    await mkdir(this.dir, { recursive: true });
    await appendFile(this.file(who), JSON.stringify(past) + '\n');
  }
}

type Known = { past: Past; ask: Map<string, number>; choice: Map<string, number> };
/** The label is the choice, so it counts in full. The rest explains it, so whole words are enough. */
const known = (past: Past): Known => {
  const choice = bits(past.chose);
  for (const [w, n] of bits(past.means)) if (!w.startsWith('~')) choice.set(w, (choice.get(w) ?? 0) + n / 2);
  return { past, ask: bits(past.ask), choice };
};

const DULL = new Set('a an and are as at be but by do for from in is it its of on or so that the they this to was with you your asked chose'.split(' '));

function bits(text: string): Map<string, number> {
  const v = new Map<string, number>();
  for (const w of text.toLowerCase().normalize('NFKD').split(/[^a-z0-9]+/)) {
    if (w.length < 2 || DULL.has(w)) continue;
    v.set(w, (v.get(w) ?? 0) + 2);
    for (let i = 0; i + 4 <= w.length; i++) v.set(`~${w.slice(i, i + 4)}`, (v.get(`~${w.slice(i, i + 4)}`) ?? 0) + 0.5);
  }
  return v;
}

function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  for (const [k, x] of a) dot += x * (b.get(k) ?? 0);
  const size = (m: Map<string, number>) => Math.sqrt([...m.values()].reduce((n, x) => n + x * x, 0));
  return dot ? dot / (size(a) * size(b)) : 0;
}
