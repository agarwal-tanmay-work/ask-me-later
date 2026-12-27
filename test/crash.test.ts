// Pulling the plug on the hub at every single step of a job.
//
// The hub talks to its computers and writes down what happened. It can die between any two of those things, or in
// the middle of one, and then its notes and the computers disagree. So this kills it at the first call it makes,
// then at the second, and so on to the last, twice each: once just before the call arrives and once just after,
// when the work was done and nobody heard. In the second case the last few lines of its notes are often lost too.
// Every time, a new hub gets nothing but the notes and the computers, and has to end up with the same finished
// versions as if nothing had happened.

import assert from 'node:assert/strict';
import { describe, test, type TestContext } from 'node:test';
import type { Computers } from '../hub/computers/types.ts';
import { Folders } from '../hub/computers/folders.ts';
import { Sprites } from '../hub/computers/sprites.ts';
import { Run, type Deps } from '../hub/run.ts';
import { platform } from './fakes.ts';
import { Puppet, finished, job, policy, settled } from './helpers.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Passes calls on to the computers until its time is up. After that, nobody is there to make them or to hear back. */
function until(real: Computers, at: number, when: 'before' | 'after') {
  const s = { calls: 0, dead: false, inFlight: 0, died: null as null | (() => void) };
  const gone = new Promise<void>((r) => (s.died = r));
  const never = new Promise<never>(() => {});
  const wrap = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
    if (s.dead) return never;
    const mine = ++s.calls;
    if (mine === at) { s.dead = true; if (when === 'before') { s.died!(); return never; } }
    s.inFlight++;
    const out = await f(...a).finally(() => { s.inFlight--; });
    if (mine === at) s.died!();
    return s.dead ? never : out;
  };
  const c = {
    kind: real.kind, most: real.most, address: () => null, close: async () => {},
    first: wrap(real.first.bind(real)), save: wrap(real.save.bind(real)), copy: wrap(real.copy.bind(real)), rewind: wrap(real.rewind.bind(real)),
    destroy: wrap(real.destroy.bind(real)), ask: wrap(real.ask.bind(real)) as Computers['ask'], file: wrap(real.file.bind(real)),
  } satisfies Computers;
  return { computers: c, s, gone };
}

const deps = (computers: Computers): Deps => ({
  computers, brain: new Puppet(2), grumble: () => {},
  guess: async (q) => q.options.map((_, i) => ({ p: i === 0 ? 0.7 : 0.3, because: null })),
  shelve: async () => {}, send: async () => [],
});

/** What a run ended up with: every version, and a fingerprint of every file in it. */
const results = (r: Run) => Object.fromEntries(finished(r).map((l) => [l.path.join('>'), l.files.map((f) => `${f.path} ${f.sha}`).join()]).sort());

async function folders(t: TestContext, most: number): Promise<Computers> {
  const dir = await mkdtemp(path.join(tmpdir(), 'aml-crash-'));
  const f = new Folders(dir, most);
  t.after(async () => { await f.close(); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }); });
  return f;
}

async function sprites(t: TestContext, most: number): Promise<Computers> {
  const p = await platform(t);
  return new Sprites({ seed: 'seed', most, api: `http://127.0.0.1:${p.port}`, mindUrl: p.mindUrl });
}

async function crash(real: Computers, at: number, when: 'before' | 'after') {
  const { computers, s, gone } = until(real, at, when);
  const first = new Run('c1', job, policy(), deps(computers));
  first.start();
  const over = await Promise.race([gone.then(() => false), settled(first).then(() => true)]);
  if (over) return { calls: s.calls, run: first, crashed: false };
  while (s.inFlight) await new Promise((r) => setTimeout(r, 2)); // what was already on its way still arrives
  // Sometimes the last few lines of the log were still on their way to the disk, and are lost as well.
  const lost = when === 'after' ? at % 5 : 0;
  const second = Run.revive('c1', job, policy(), deps(real), structuredClone(first.log.slice(0, Math.max(1, first.log.length - lost))));
  second.resume();
  await settled(second);
  return { calls: s.calls, run: second, crashed: true };
}

describe('the hub dying', { concurrency: 6 }, () => {
  for (const [kind, make] of [['folders', folders], ['Sprites', sprites]] as const) {
    for (const most of [8, 1]) {
      test(`at any step, with ${most === 1 ? 'one computer' : 'plenty of computers'} (${kind}): the next hub finishes the same versions`, async (t) => {
        const whole = await crash(await make(t, most), Infinity, 'before');
        const want = results(whole.run);
        assert.equal(Object.keys(want).length, 4);
        // Every call, in both ways, a few at a time. THOROUGH=1 leaves none out.
        const step = process.env.THOROUGH ? 1 : 19;
        const cases = Array.from({ length: whole.calls }, (_, i) => i + 1).flatMap((n) => [[n, 'before'], [n, 'after']] as const).filter((_, i) => i % step === most % step);
        const queue = [...cases];
        await Promise.all(Array.from({ length: 4 }, async () => {
          for (let c = queue.shift(); c; c = queue.shift()) {
            const r = await crash(await make(t, most), c[0], c[1]);
            assert.deepEqual(results(r.run), want, `killed ${c[1]} call ${c[0]} of ${whole.calls}`);
          }
        }));
        t.diagnostic(`${cases.length} crashes`);
      });
    }
  }
});
