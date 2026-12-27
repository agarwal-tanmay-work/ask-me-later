// The engine: asking, copying, rewinding, choosing, changing your mind, and sending exactly once.

import assert from 'node:assert/strict';
import { after, describe, test, type TestContext } from 'node:test';
import type { Mind } from '../copy/types.ts';
import { Declined } from '../hub/brains/types.ts';
import { Run } from '../hub/run.ts';
import { Puppet, events, finished, job, policy, rig, settled, until, type Rig } from './helpers.ts';

const LEAVES = ['A1', 'B1'].flatMap((a) => ['A2', 'B2'].flatMap((b) => ['A3', 'B3'].map((c) => [a, b, c])));

describe('the engine', { concurrency: 5 }, () => {

/** One finished run that several tests only look at. */
let whole: Promise<Rig> | null = null;
const end: { fns: (() => Promise<void>)[] } = { fns: [] };
const theWholeTree = () => (whole ??= (async () => {
  const r = await rig({ after: (f: () => Promise<void>) => { end.fns.push(f); } } as unknown as TestContext);
  r.run.start();
  await settled(r.run);
  return r;
})());
after(async () => { for (const f of end.fns) await f(); });

test('three questions with two answers each: all eight versions get finished', async () => {
  const { run, of, shelf } = await theWholeTree();
  assert.equal(finished(run).length, 8);
  for (const p of LEAVES) {
    const l = run.life(of(...p));
    assert.equal(l.done?.title, `Plan ${p.join('+')}`);
    assert.equal(shelf.get(`${l.id}/part-3.txt`), `${p.join('+')} #3`, 'its files are on the shelf');
  }
});

test('copies share the work done before they split, byte for byte', async () => {
  const { run } = await theWholeTree();
  const sha = (file: string) => new Set(finished(run).map((l) => l.files.find((f) => f.path === file)?.sha)).size;
  assert.equal(sha('part-0.txt'), 1);
  assert.equal(sha('part-3.txt'), 8, 'and differ after it');
});

test('the likeliest answer stays where it is, so eight versions take only seven copies', async () => {
  const { run } = await theWholeTree();
  const how = events(run, 'seat').map((e) => e.how);
  assert.deepEqual(['first', 'copied', 'stayed', 'rewound'].map((h) => how.filter((x) => x === h).length), [1, 7, 7, 0]);
});

for (const most of [1, 3]) {
  test(`with only ${most} computer${most > 1 ? 's' : ''}, rewinding reaches the same eight results`, async (t) => {
    const full = await theWholeTree();
    const few = await rig(t, { most });
    few.run.start();
    await until(few.run, 'the run to settle', () => few.run.idle, 40_000);
    const results = (r: Run) => Object.fromEntries(finished(r).map((l) => [l.path.join('>'), l.files.map((f) => f.sha).join()]));
    assert.equal(finished(few.run).length, 8);
    assert.deepEqual(results(few.run), results(full.run));
    const boxes = new Set(events(few.run, 'seat').map((e) => e.computer));
    assert.ok(boxes.size <= most, `used ${boxes.size}`);
    assert.ok(events(few.run, 'seat').some((e) => e.how === 'rewound'));
  });
}

test('a version finished before the answer says how long before', async (t) => {
  const { run, of } = await rig(t);
  run.start();
  await settled(run);
  await new Promise((r) => setTimeout(r, 60));
  run.answer('L0', 'B1', 'owner');
  run.answer(of('B1'), 'A2', 'owner');
  assert.equal(run.chosen, null, 'not until every question on the way is answered');
  run.answer(of('B1', 'A2'), 'B3', 'owner');
  assert.equal(run.chosen, of('B1', 'A2', 'B3'));
  const e = events(run, 'chosen').at(-1)!;
  assert.ok(e.lead >= 60, `lead was ${e.lead}`);
});

test('an answer that comes first gives an honest, negative lead', async (t) => {
  const slow = new Puppet(1);
  slow.before = async () => { await new Promise((r) => setTimeout(r, 40)); };
  const { run, of } = await rig(t, { brain: slow });
  run.start();
  await until(run, 'the question', () => run.life('L0').state === 'asked');
  run.answer('L0', 'B1', 'owner');
  await until(run, 'a choice', () => run.chosen !== null);
  assert.equal(run.chosen, of('B1'));
  assert.ok(events(run, 'chosen')[0]!.lead < 0);
});

test('changing your mind costs no new thinking', async (t) => {
  const { run, brain, of } = await rig(t, { depth: 2 });
  run.start();
  await settled(run);
  run.answer('L0', 'A1', 'owner');
  run.answer(of('A1'), 'A2', 'owner');
  run.answer(of('B1'), 'B2', 'owner');
  const before = brain.thoughts;
  run.answer('L0', 'B1', 'owner');
  assert.equal(run.chosen, of('B1', 'B2'));
  await settled(run);
  assert.equal(brain.thoughts, before);
});

test('an answer nobody predicted carries on from that question, not from the start', async (t) => {
  const { run, brain, shelf, of } = await rig(t, { depth: 2 });
  run.start();
  await settled(run);
  const before = brain.thoughts;
  run.answer('L0', 'Something else entirely', 'owner');
  await settled(run);
  const id = of('Something else entirely', 'A2');
  assert.equal(run.life(id).state, 'finished');
  assert.equal(shelf.get(`${id}/part-0.txt`), 'start #0', 'the groundwork came with it');
  assert.equal(brain.thoughts - before, 2 + 2 + 2, 'only the steps after the question were new');
});

test('nothing is ever sent until a version is made real, then only that one, once', async (t) => {
  const { run, sent, of } = await rig(t, { depth: 1 });
  run.start();
  await settled(run);
  await assert.rejects(run.makeReal(), /Answer the questions first/);
  assert.equal(sent.length, 0);
  run.answer('L0', 'B1', 'owner');
  const twice = await Promise.allSettled([run.makeReal(), run.makeReal()]);
  assert.deepEqual(twice.map((r) => r.status), ['fulfilled', 'rejected']);
  assert.deepEqual(sent, [{ kind: 'message', to: 'Asha', text: 'about B1' }]);
  assert.throws(() => run.answer('L0', 'A1', 'owner'), /already been made real/);
  assert.equal(run.chosen, of('B1'));
});

test('if the owner answers during the grace period, only that version is worked on', async (t) => {
  const { run, brain } = await rig(t, { depth: 1, policy: { graceMs: 5000, finishAll: false } });
  run.start();
  await until(run, 'the question', () => run.life('L0').state === 'asked' && run.quiet);
  assert.equal(brain.thoughts, 2);
  run.answer('L0', 'B1', 'owner');
  await settled(run);
  assert.equal(finished(run).length, 1);
  assert.equal(events(run, 'seat').filter((e) => e.how === 'copied').length, 0, 'there was nothing to copy');
});

test('“ask me later” ends the wait at once', async (t) => {
  const { run } = await rig(t, { depth: 1, policy: { graceMs: 60_000 } });
  run.start();
  await until(run, 'the question', () => run.life('L0').state === 'asked' && run.quiet);
  run.later('L0');
  await settled(run);
  assert.equal(finished(run).length, 2);
});

test('and so does saying nothing', async (t) => {
  const { run } = await rig(t, { depth: 1, policy: { graceMs: 30 } });
  run.start();
  await settled(run);
  assert.equal(finished(run).length, 2);
});

test('day to day it keeps only the likeliest versions going', async (t) => {
  const { run } = await rig(t, { policy: { finishAll: false, keep: 2 } });
  run.start();
  await settled(run);
  const done = finished(run).map((l) => l.path.join('>'));
  assert.ok(done.includes('A1>A2>A3'), 'the likeliest path is one of them');
  assert.ok(done.length <= 4, `it finished ${done.length} of 8`); // a less likely one may get done before a better one turns up
  assert.ok([...run.lives.values()].some((l) => l.state === 'waiting'), 'the rest are there to be started if wanted');
});

test('a version nobody predicted keeping can still be started later', async (t) => {
  const { run, of } = await rig(t, { depth: 2, policy: { finishAll: false, keep: 1 } });
  run.start();
  await settled(run);
  assert.equal(finished(run).length, 1);
  run.answer('L0', 'B1', 'owner');
  await until(run, 'the next question', () => run.life(of('B1')).state === 'asked' && run.quiet);
  run.answer(of('B1'), 'B2', 'owner');
  await until(run, 'the choice', () => run.chosen === of('B1', 'B2'));
});

test('versions the owner has ruled out fall asleep where they are, and wake where they left off', async (t) => {
  const brain = new Puppet(1);
  let gate: (() => void) | null = null;
  brain.before = async (th) => {
    if (th.messages.length > 5 && !gate) await new Promise<void>((r) => (gate = r)); // both copies are mid-thought
    else if (th.messages.length > 5) await new Promise((r) => setTimeout(r, 30));
  };
  const { run, of } = await rig(t, { brain, policy: { finishAll: false } });
  run.start();
  await until(run, 'both copies to be working', () => [of2(run, 'A1'), of2(run, 'B1')].every((l) => l?.state === 'working') && gate !== null);
  run.answer('L0', 'A1', 'owner');
  gate!();
  await until(run, 'A1 to win', () => run.chosen === of('A1'));
  await until(run, 'B1 to sleep', () => run.life(of('B1')).state === 'asleep' && run.quiet);
  const seats = events(run, 'seat').length;
  run.answer('L0', 'B1', 'owner');
  await until(run, 'B1 to finish', () => run.chosen === of('B1'));
  assert.equal(events(run, 'seat').length, seats + 1);
  assert.equal(events(run, 'seat').at(-1)!.how, 'stayed');
});

test('a computer that dies in the middle carries on from its own disk', async (t) => {
  const { run, computers, brain } = await rig(t, { depth: 2 });
  let cut = 0;
  computers.onAsk = async (name, path) => {
    if (path === '/act' && cut < 3 && Math.random() < 0.4) { cut++; await computers.powerCut(name); }
  };
  run.start();
  await settled(run);
  assert.equal(finished(run).length, 4);
  assert.equal(brain.thoughts, 2 + 2 * 2 + 4 * 2, 'no step was thought through twice');
});

test('a reply that got lost on the way back is not acted on twice', async (t) => {
  const { run, computers, shelf } = await rig(t, { depth: 1 });
  const real = computers.ask.bind(computers);
  let lost = 0;
  computers.ask = async <T,>(name: string, m: 'GET' | 'POST', p: string, b?: unknown): Promise<T> => {
    const out = await real<T>(name, m, p, b);
    if (p === '/act' && lost++ < 2) return real<T>(name, m, p, b); // what the hub does after a timeout: ask again
    return out;
  };
  run.start();
  await settled(run);
  assert.equal(finished(run).length, 2);
  for (const l of finished(run)) assert.equal(l.held.length, 1, 'one held action, not two');
  assert.equal(shelf.size, 4);
});

test('one version getting into trouble does not touch the others, and it can be tried again', async (t) => {
  const brain = new Puppet(1);
  let bad = true;
  brain.before = (th) => { if (bad && JSON.stringify(th.messages).includes('chose: B1')) throw new Error('boom'); };
  const { run, of } = await rig(t, { brain });
  run.start();
  await until(run, 'the outcome', () => run.quiet && run.life(of('B1')).state === 'trouble');
  assert.equal(run.life(of('A1')).state, 'finished');
  assert.equal(events(run, 'trouble').length, 3, 'it had two more goes on its own');
  bad = false;
  run.again(of('B1'));
  await settled(run);
  assert.equal(run.life(of('B1')).state, 'finished');
});

test('a model that declines is not asked again', async (t) => {
  const brain = new Puppet(1);
  brain.before = () => { throw new Declined('The model declined to work on this.'); };
  const { run } = await rig(t, { brain });
  run.start();
  await settled(run);
  assert.equal(brain.thoughts, 1);
  assert.match(events(run, 'trouble')[0]!.text, /declined/);
});

test('when the budget is gone no new versions start, but the one the owner picked still can', async (t) => {
  const { run, of } = await rig(t, { brain: new Puppet(1, 0.01), policy: { maxUsd: 0.02, finishAll: false } });
  run.start();
  await settled(run);
  assert.equal(finished(run).length, 0);
  run.answer('L0', 'A1', 'owner');
  await until(run, 'something', () => run.quiet && run.life(of('A1')).state !== 'waiting');
  assert.ok(['trouble', 'finished'].includes(run.life(of('A1')).state));
  assert.ok(run.spent <= 0.031, `spent ${run.spent}`);
});

test('a version that goes round in circles is stopped', async (t) => {
  const brain = new Puppet(1);
  brain.before = () => [{ type: 'text', text: 'Hmm.' }];
  const { run } = await rig(t, { brain, policy: { maxTurns: 5 } });
  run.start();
  await settled(run);
  assert.equal(brain.thoughts, 5);
  assert.match(events(run, 'trouble')[0]!.text, /circles/);
});

test('it can’t ask more questions than it is allowed', async (t) => {
  const { run, computers } = await rig(t, { depth: 9, policy: { maxQuestions: 1, maxTurns: 6 } });
  run.start();
  await settled(run);
  assert.equal(events(run, 'asked').length, 1);
  const kid = run.life(run.life('L0').kids[0]!);
  const mind = await computers.ask<Mind>(kid.box!, 'GET', '/mind');
  assert.match(JSON.stringify(mind.messages), /used all your questions/);
});

test('a copy that could not be made does not use up a place', async (t) => {
  const { run, computers } = await rig(t, { depth: 1, most: 2 });
  const real = computers.copy.bind(computers);
  let fails = 2;
  computers.copy = async (from, label, to) => {
    if (fails-- > 0) throw new Error('the platform had a bad moment');
    return real(from, label, to);
  };
  run.start();
  await settled(run);
  assert.equal(finished(run).length, 2);
});

test('changing your mind survives a restart, even before the new choice is finished', async (t) => {
  const { run, computers, of } = await rig(t, { depth: 2 });
  run.start();
  await settled(run);
  run.answer('L0', 'A1', 'owner');
  run.answer(of('A1'), 'A2', 'owner');
  const chosen = run.chosen;
  assert.equal(chosen, of('A1', 'A2'));
  run.answer(of('B1'), 'B2', 'owner'); // on a road that wasn't taken
  assert.equal(run.chosen, chosen);
  run.answer(of('A1'), 'Something nobody thought of', 'owner');
  assert.equal(run.chosen, null);
  const later = Run.revive('t1', job, policy(), { computers, brain: new Puppet(2), guess: async () => [], shelve: async () => {}, send: async () => [] }, structuredClone(run.log));
  assert.equal(later.chosen, null, 'the old choice must not come back');
  await assert.rejects(later.makeReal(), /Answer the questions first/);
  await settled(run);
  assert.equal(run.chosen, of('A1', 'Something nobody thought of'));
});

test('an answer that comes while it is still guessing doesn’t make a second version of the same thing', async (t) => {
  let ponder = false;
  const { run } = await rig(t, { depth: 1, deps: { guess: async (q) => { ponder = true; await new Promise((r) => setTimeout(r, 80)); return q.options.map(() => ({ p: 0.5, because: null })); } } });
  run.start();
  await until(run, 'it to start guessing', () => ponder);
  assert.throws(() => run.answer('L0', 'A1', 'owner'), /Nothing was asked/);
  await settled(run);
  assert.deepEqual([...run.lives.values()].map((l) => [l.answer, l.custom]), [[null, false], ['A1', false], ['B1', false]]);
});

test('a rewind that fails doesn’t make it forget where anybody is', async (t) => {
  const { run, computers } = await rig(t, { most: 2 });
  const real = computers.rewind.bind(computers);
  let n = 0;
  computers.rewind = async (name, label) => { if (++n % 2) throw new Error('the platform had a bad moment'); return real(name, label); };
  run.start();
  await until(run, 'the run to settle', () => run.idle, 40_000);
  assert.equal(finished(run).length, 8);
  for (const e of events(run, 'seat')) if (e.displaced) {
    const last = events(run, 'seat').findLast((x) => x.n < e.n && x.life === e.displaced)!;
    assert.equal(last.computer, e.computer, 'only somebody who was on that computer can be put off it');
  }
});

test('a rewind that says it is done and isn’t is noticed, so no version ends up with another one’s work', async (t) => {
  const full = await theWholeTree();
  const { run, computers } = await rig(t, { most: 1 });
  const real = computers.rewind.bind(computers);
  let lies = 0;
  computers.rewind = async (name, label) => { if (++lies % 3 !== 1) await real(name, label); };
  run.start();
  await until(run, 'the run to settle', () => run.idle, 40_000);
  const results = (r: Run) => Object.fromEntries(finished(r).map((l) => [l.path.join('>'), l.files.map((f) => f.sha).join()]));
  assert.deepEqual(results(run), results(full.run));
  assert.ok(events(run, 'trouble').length >= 2 && events(run, 'trouble').every((e) => e.again));
});

test('offered more answers than there is room for, it is asked to choose', async (t) => {
  const { run, brain } = await rig(t, { depth: 1, policy: { maxOptions: 2 } });
  let asked = 0;
  brain.before = (t) => {
    if (asked || !JSON.stringify(t.messages).includes('part-0')) return;
    asked++;
    return [{ type: 'tool_use', id: 'three', name: 'ask_owner', input: { ask: 'Which?', why: 'Three ways.', topic: 'taste', options: ['X', 'Y', 'Z'].map((label) => ({ label, means: label })) } }];
  };
  run.start();
  await settled(run);
  assert.equal(asked, 1);
  assert.deepEqual(finished(run).map((l) => l.path[0]).sort(), ['A1', 'B1'], 'only the second question, with its two answers, ever reached the owner');
});

test('a page that is made real goes up, even if the agent never wrote that down', async (t) => {
  const { run, brain, sent } = await rig(t, { depth: 0 });
  let n = 0;
  brain.before = () => (n++ === 0
    ? [{ type: 'tool_use', id: 'w', name: 'write_file', input: { path: 'index.html', text: '<h1>hi</h1>' } }]
    : [{ type: 'tool_use', id: 'f', name: 'finish', input: { title: 'Site', summary: 'One page.' } }]);
  run.start();
  await settled(run);
  assert.deepEqual([run.chosen, run.life('L0').done!.page], ['L0', 'index.html']);
  await run.makeReal();
  assert.deepEqual(sent.map((h) => [h.kind, h.text]), [['publish', 'Put index.html up.']]);
});

test('an owner who wanted a say gets asked, even by an agent in a hurry', async (t) => {
  const { run, brain } = await rig(t, { depth: 1, policy: { minQuestions: 2, maxQuestions: 2 } });
  let told = 0;
  brain.before = (t) => { told = Math.max(told, JSON.stringify(t.messages).split('Not finished yet').length - 1); };
  run.start();
  await settled(run);
  // The puppet only ever asks once, so it tries to hand in too early. It is sent back three times, and then believed.
  assert.equal(finished(run).length, 2);
  assert.equal(told, 3);
});

test('events are numbered without gaps, so a page can ask for what it missed', async (t) => {
  const { run } = await rig(t, { depth: 1 });
  run.start();
  await settled(run);
  assert.deepEqual(run.log.map((e) => e.n), run.log.map((_, i) => i + 1));
  assert.equal(run.log[0]!.type, 'job');
});

});

const of2 = (run: Run, a: string) => [...run.lives.values()].find((l) => l.path.length === 1 && l.path[0] === a);
