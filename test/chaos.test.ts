// A model that misbehaves, an owner who can't make up their mind, and computers that fail, all at once.
//
// The other tests check one thing at a time. This one makes up whole runs from a number: how many computers, how
// many options, who answers what and when, which copies fail. The same number always makes the same run, near enough,
// so a failure can be looked at again. Afterwards a few things have to be true, whatever happened.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { Block } from '../copy/types.ts';
import type { Brain, Thought } from '../hub/brains/types.ts';
import { Folders } from '../hub/computers/folders.ts';
import type { Ev } from '../hub/events.ts';
import { Run, type Deps } from '../hub/run.ts';
import { job, look, policy, use } from './helpers.ts';

const { Picture } = (await import('../web/run.js' as string)) as any;

/** Random numbers that depend only on what they are asked about. */
const dice = (...of: unknown[]) => { let h = 2166136261; for (const c of JSON.stringify(of)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 13; h = Math.imul(h, 1540483477); return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32; };

class Unruly implements Brain {
  readonly name = 'unruly';
  private seed: number;
  constructor(seed: number) { this.seed = seed; }

  async think(t: Thought): Promise<{ content: Block[]; usd: number }> {
    const { turns, said } = look(t.messages);
    const d = (...of: unknown[]) => dice(this.seed, said, turns, ...of);
    await new Promise((r) => setTimeout(r, d('slow') * 6));
    if (d('drop') < 0.04) throw new Error('the line dropped');
    const work = use('write_file', { path: 'trail.txt', text: said.join(' > ') || 'nothing yet' });
    const ask = () => {
      const n = d('n') < 0.6 ? 2 : 3;
      return use('ask_owner', { ask: `Question ${said.length + 1}, turn ${turns}?`, why: 'Because.', topic: 'taste', options: Array.from({ length: n }, (_, i) => ({ label: `${'ABC'[i]}${said.length + 1}`, means: `way ${i + 1}` })) });
    };
    const end = use('finish', { title: `After ${said.join(' > ') || 'nothing'}`, summary: 'Done.', sections: [{ kind: 'list', heading: 'Path', rows: said.map((s) => ({ a: s, b: '' })) }] });
    const nonsense: Block[][] = [
      [{ type: 'text', text: 'Let me think about that.' }],
      [use('no_such_tool', {})],
      [use('write_file', { path: '../../out.txt', text: 'x' })],
      [use('ask_owner', { ask: 'Only one way?', why: 'Hm.', topic: 'taste', options: [{ label: 'Yes', means: 'yes' }] })],
      [use('finish', { title: 'Nothing to show', summary: 'Oops.' })],
      [use('read_file', { path: 'not-there.txt' }), work],
      [use('run', { command: 'ls' })],
    ];
    const roll = d('what');
    if (roll < 0.22) return { content: nonsense[Math.floor(d('which') * nonsense.length)]!, usd: 0.001 };
    if (roll < 0.42) return { content: [work], usd: 0.001 };
    if (roll < 0.86 && said.length < 3) return { content: d('two') < 0.2 ? [work, ask(), ask()] : [work, ask()], usd: 0.001 };
    return { content: [work, end], usd: 0.001 };
  }
}

async function chaos(seed: number) {
  const d = (...of: unknown[]) => dice('run', seed, ...of);
  const dir = await mkdtemp(path.join(tmpdir(), 'aml-chaos-'));
  const most = 1 + Math.floor(d('most') * 6);
  const real = new Folders(dir, most);
  let calls = 0;
  const flaky = <A extends unknown[], R>(what: string, odds: number, f: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => { if (d(what, ++calls) < odds) throw new Error(`${what} failed`); return f(...a); };
  const first = real.copy.bind(real), back = real.rewind.bind(real);
  real.copy = flaky('copy', 0.05, first);
  real.rewind = flaky('rewind', 0.05, back);
  real.onAsk = async (name, p) => { if (p === '/act' && d('cut', ++calls) < 0.03) await real.powerCut(name); };

  const files = new Map<string, string>();
  const deps: Deps = {
    computers: real, brain: new Unruly(seed), grumble: () => {},
    guess: async (q) => { await new Promise((r) => setTimeout(r, d('ponder', q.ask) * 30)); const w = q.options.map((o) => 0.1 + d('guess', o.label)); const sum = w.reduce((a, b) => a + b); return w.map((x) => ({ p: x / sum, because: null })); },
    shelve: async (life, list) => { for (const f of list) files.set(`${life}/${f.path}`, f.data.toString()); },
    send: async () => [],
  };
  const finishAll = d('all') < 0.6;
  const run = new Run('x', job, policy({ finishAll, keep: 1 + Math.floor(d('keep') * 4), graceMs: d('grace') < 0.5 ? 0 : 15 }), deps);

  // No computer is ever given to two versions at once.
  const on = new Map<string, string>();
  const worst: string[] = [];
  run.listen((e) => {
    if (!('n' in e) || e.type !== 'seat') return;
    const before = on.get(e.computer);
    if (before && before !== e.life && run.life(before).state === 'working') worst.push(`${e.computer} was taken from ${before} for ${e.life}`);
    on.set(e.computer, e.life);
  });

  try {
    await play();
  } catch (e) {
    (e as Error).message += `\n${run.log.slice(-25).map((x) => JSON.stringify(x).slice(0, 170)).join('\n')}`;
    throw e;
  } finally {
    await Promise.race([run.stop(), new Promise((r) => setTimeout(r, 3000).unref())]);
    await real.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
  return { lives: run.lives.size, done: [...run.lives.values()].filter((l) => l.done).length, trouble: run.log.filter((e) => e.type === 'trouble').length };

  async function play() {
    run.start();
    // The owner turns up now and then, and says something about whichever question they come across.
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, d('when', i) * 120));
      const open = [...run.lives.values()].filter((l) => l.question);
      const l = open[Math.floor(d('who', i) * open.length)];
      if (!l) continue;
      const o = l.question!.options, own = d('own', i) < 0.2;
      if (own && l.kids.length >= 5) continue;
      run.answer(l.id, own ? `Something else ${i}` : o[Math.floor(d('pick', i) * o.length)]!.label, 'owner');
    }
    for (let i = 0; i < 4000 && !run.idle; i++) await new Promise((r) => setTimeout(r, 5));
    const states = () => [...run.lives.values()].map((l) => `${l.id} ${l.state} ${l.path.join('>')} on ${l.box}`).join('\n');
    assert.ok(run.idle, `it never came to rest\n${states()}`);
    assert.deepEqual(worst, []);
    assert.ok(run.computers <= most);

    // Every finished version is the work of somebody who was told exactly the answers that lead to it.
    const done = [...run.lives.values()].filter((l) => l.state === 'finished');
    for (const l of done) {
      assert.equal(l.done!.title, `After ${l.path.join(' > ') || 'nothing'}`);
      assert.equal(files.get(`${l.id}/trail.txt`), l.path.join(' > ') || 'nothing yet');
    }
    if (finishAll) for (const l of run.lives.values()) assert.ok(['finished', 'asked', 'trouble'].includes(l.state), `${l.id} was left ${l.state}\n${states()}`);

    // No question has the same answer twice.
    for (const l of run.lives.values()) assert.equal(new Set(l.kids.map((k) => run.life(k).answer!.toLowerCase())).size, l.kids.length, `${l.id} has two of the same`);

    // The answers lead to one version, and if it is finished it is the chosen one.
    let at = run.life('L0');
    while (run.answers.has(at.id)) at = run.life(run.answers.get(at.id)!);
    assert.equal(run.chosen, at.state === 'finished' ? at.id : null);
    if (at.path.length && !at.question) assert.ok(['finished', 'trouble'].includes(at.state), `the way the owner chose was left ${at.state}`);

    // The log is the whole story: the page and a new hub both get the same picture out of it.
    const log = structuredClone(run.log) as Ev[];
    const pic = new Picture('x'), rows = new Set<number>();
    for (const e of log) {
      pic.add(e);
      if (!pic.life('L0')) continue;
      rows.clear();
      let total = 0;
      for (const l of pic.lives.values()) if (!l.kids.length) { const r = pic.row(l); assert.ok(!rows.has(r), 'two lines end in the same place'); rows.add(r); total += pic.weight(l); assert.ok(r + pic.weight(l) <= pic.endings() + 1e-9); }
      assert.ok(total <= pic.endings());
    }
    assert.equal(pic.finished().length, done.length);
    assert.equal(pic.chosen, run.chosen);
    const again = Run.revive('x', job, policy({ finishAll }), deps, log);
    for (const l of run.lives.values()) {
      const r = again.life(l.id);
      assert.deepEqual([r.path, r.kids, r.state === 'finished'], [l.path, l.kids, l.state === 'finished'], `${l.id} after a restart`);
      // The log may think a version still has a computer that was about to be rewound for somebody else, and wasn't. That
      // is why a version's first step is to check that the computer is where it should be. The other way round is a bug.
      if (l.box) assert.equal(r.box, l.box, `the computer of ${l.id} after a restart`);
    }
    assert.equal(again.chosen, run.chosen);
  }
}

describe('chaos', () => {
  const runs = Number(process.env.CHAOS ?? (process.env.THOROUGH ? 600 : 24)), from = Number(process.env.SEED ?? 1);
  test(`${runs} made-up runs come to rest, and tell the truth`, async (t) => {
    const sum = { lives: 0, done: 0, trouble: 0 };
    let next = from;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < from + runs) {
        const seed = next++;
        const began = performance.now();
        const r = await chaos(seed).catch((e: Error) => { e.message = `SEED=${seed} CHAOS=1: ${e.message}`; if (process.env.CHATTY) console.error(e.message); throw e; });
        for (const k of ['lives', 'done', 'trouble'] as const) sum[k] += r[k];
        if (process.env.CHATTY) console.error(`seed ${seed}: ${r.lives} versions, ${r.done} finished, ${r.trouble} snags, ${Math.round(performance.now() - began)} ms`);
      }
    }));
    t.diagnostic(`${sum.lives} versions, ${sum.done} finished, ${sum.trouble} snags on the way`);
  });
});
