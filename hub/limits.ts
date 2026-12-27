// A public page that spends real money needs a purse with a clasp.

export type LimitOptions = { perHour: number; perDay: number; atOnce: number; usdPerDay: number };

export class Limits {
  private o: LimitOptions;
  private starts = new Map<string, number[]>();
  private day = '';
  private usd = 0;
  private count = 0;

  constructor(o: LimitOptions) {
    this.o = o;
  }

  private today() {
    const d = new Date().toISOString().slice(0, 10);
    if (d !== this.day) { this.day = d; this.usd = 0; this.count = 0; }
  }

  /** May this visitor start a run? If not, say why in words they can use. */
  start(who: string, running: number): { ok: true } | { ok: false; why: string } {
    this.today();
    const now = Date.now();
    const mine = (this.starts.get(who) ?? []).filter((t) => now - t < 3_600_000);
    if (this.usd >= this.o.usdPerDay) return { ok: false, why: 'Today’s budget for live runs is used up. It starts again at midnight UTC.' };
    if (this.count >= this.o.perDay) return { ok: false, why: 'That’s all the live runs for today. It starts again at midnight UTC.' };
    if (running >= this.o.atOnce) return { ok: false, why: 'Every computer is busy with someone else’s job. Try again in a minute.' };
    if (mine.length >= this.o.perHour) {
      const minutes = Math.ceil((3_600_000 - (now - mine[0]!)) / 60_000);
      return { ok: false, why: `You’ve had ${this.o.perHour} live runs this hour. You can start another in ${minutes} minute${minutes === 1 ? '' : 's'}.` };
    }
    mine.push(now);
    this.starts.set(who, mine);
    this.count++;
    if (this.starts.size > 5000) for (const [k, v] of this.starts) if (v.every((t) => now - t >= 3_600_000)) this.starts.delete(k);
    return { ok: true };
  }

  spend(usd: number) {
    this.today();
    this.usd += usd;
  }

  get spent() {
    this.today();
    return this.usd;
  }
}

/** A simple brake on how often one visitor can do something small, like answer or speak. */
export class Brake {
  private hits = new Map<string, { n: number; until: number }>();
  private most: number;
  private ms: number;

  constructor(most: number, ms: number) {
    this.most = most;
    this.ms = ms;
  }

  ok(who: string): boolean {
    const now = Date.now();
    const h = this.hits.get(who);
    if (!h || h.until < now) {
      if (this.hits.size > 5000) for (const [k, v] of this.hits) if (v.until < now) this.hits.delete(k);
      this.hits.set(who, { n: 1, until: now + this.ms });
      return true;
    }
    return ++h.n <= this.most;
  }
}
