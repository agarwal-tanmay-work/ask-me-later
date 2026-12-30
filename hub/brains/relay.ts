// Free models have an allowance for the day, and a good day uses it up. Then the next one carries on, in the middle
// of the job if need be. When nobody has anything left, the page says so before anybody starts something.

import { Spent, type Brain, type Thought } from './types.ts';

const HOUR = 3_600_000;

export class Relay implements Brain {
  private line: Brain[];
  private spent = new Map<Brain, number>();
  private asked = 0;

  constructor(...line: [Brain, ...Brain[]]) {
    this.line = line;
  }

  /** Whoever would be asked now. */
  private get up() {
    return this.line.filter((b) => (this.spent.get(b) ?? 0) <= Date.now());
  }

  get name() {
    return (this.up[0] ?? this.line[0]!).name;
  }

  /** When there will be somebody to ask again, or 0 if there is now. */
  get restsUntil() {
    return this.up.length ? 0 : Math.min(...this.spent.values());
  }

  async think(t: Thought) {
    for (const b of this.up) {
      try {
        const got = await b.think(t);
        this.asked = Date.now();
        return got;
      } catch (e) {
        if (!(e instanceof Spent)) throw e;
        this.spent.set(b, Math.min(midnight(), Date.now() + 2 * HOUR)); // look again before long: allowances don't all end at midnight
      }
    }
    throw new Error('The free models have done all they do in a day. Try again tomorrow.');
  }

  /** Ask for one word, if it has been a while, so the page knows before a visitor finds out. */
  async wake() {
    if (Date.now() - this.asked < HOUR / 3 || !this.up.length) return;
    this.asked = Date.now();
    await this.think({ job: 'own', system: 'Answer with one word.', messages: [{ role: 'user', content: 'Are you there?' }], canLookUp: false }).catch(() => {});
  }
}

const midnight = () => new Date().setUTCHours(24, 0, 0, 0);
