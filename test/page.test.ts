// The page's own thinking: turning a list of events into a map. The drawing itself is checked by eye.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { Ev } from '../hub/events.ts';

const web = (f: string) => import(`../web/${f}` as string) as Promise<any>;
const { Picture, Recording, span, clock, pace, tape: cut } = await web('run.js');
const { route } = await web('route.js');
const ROOT = path.resolve(import.meta.dirname, '..');
const tape = (job: string) => readFileSync(path.join(ROOT, 'recordings', job, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Ev);

describe('the picture', () => {
  for (const job of ['bakery', 'dinner', 'flight']) {
    test(`${job}: eight endings, eight colours, likeliest on top`, () => {
      const p = new Picture(job);
      for (const e of tape(job)) {
        p.add(e);
        if (p.life('L0')) assert.equal(p.endings(), 8, 'the map never jumps: there is always room for eight');
      }
      const ends = p.finished();
      assert.equal(ends.length, 8);
      assert.deepEqual([...new Set(ends.map((l: any) => l.color))].sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
      const byRow = [...ends].sort((a: any, b: any) => p.row(a) - p.row(b));
      assert.deepEqual(byRow.map((l: any) => l.color), [0, 1, 2, 3, 4, 5, 6, 7], 'colours run down the page in order');
      for (const l of p.lives.values()) {
        const order = p.order(l);
        for (let i = 1; i < order.length; i++) assert.ok(order[i - 1].guess.p >= order[i].guess.p);
        if (order[0]) assert.equal(order[0].color, l.color, 'the version that stays keeps its line');
      }
      assert.equal(p.computers(), 8);
      assert.ok(p.chosen && p.lead > 0, 'and it was finished before the answer');
    });
  }

  test('when the likeliest answer isn’t the first one offered, it still goes on top and keeps the line', () => {
    const p = new Picture('x');
    const say = (e: object, n: number) => p.add({ ...e, n, at: n });
    const q = { ask: '?', why: '', topic: 'taste', options: [{ label: 'a', means: '' }, { label: 'b', means: '' }] };
    say({ type: 'job', title: 't' }, 1);
    say({ type: 'life', life: 'L0', from: null, answer: null, custom: false, guess: { p: 1 } }, 2);
    say({ type: 'asked', life: 'L0', question: q, grace: 0, who: null }, 3);
    say({ type: 'life', life: 'L1', from: 'L0', answer: 'a', custom: false, guess: { p: 0.2 } }, 4);
    assert.equal(p.endings(), 8);
    say({ type: 'life', life: 'L2', from: 'L0', answer: 'b', custom: false, guess: { p: 0.8 } }, 5);
    assert.deepEqual([p.life('L2').color, p.life('L1').color], [0, 4]);
    assert.deepEqual([p.row(p.life('L2')), p.row(p.life('L1'))], [0, 4]);
  });

  test('answering on a road that wasn’t taken leaves the chosen one alone, and answering on the way doesn’t', () => {
    const p = new Picture('x');
    for (const e of tape('bakery')) p.add(e);
    const { chosen, lead } = p, other = p.life('L0').kids.find((k: string) => k !== p.answers.get('L0'));
    const say = (life: string, answer: string) => p.add({ type: 'answered', life, answer, by: 'you', n: ++p.n + 1, at: 1 });
    say(other, p.life(p.life(other).kids[0]).answer);
    assert.deepEqual([p.chosen, p.lead], [chosen, lead]);
    say('L0', p.life(other).answer);
    assert.equal(p.chosen, null);
  });

  test('events that arrive twice, or late, change nothing', () => {
    const once = new Picture('a'), twice = new Picture('b');
    const log = tape('bakery');
    for (const e of log) once.add(e);
    for (const e of log) { twice.add(e); twice.add(e); twice.add(log[0]!); }
    const plain = (p: any) => JSON.stringify([...p.lives.values()].map((l: any) => [l.id, l.state, l.kids, l.steps.length, l.color]));
    assert.equal(plain(once), plain(twice));
  });

  test('an answer nobody offered gets a line of its own at the bottom', () => {
    const p = new Picture('x');
    const log = tape('dinner').filter((e) => !['answered', 'chosen', 'real'].includes(e.type));
    for (const e of log) p.add(e);
    p.add({ type: 'life', life: 'L15', from: 'L0', answer: 'Buy one', custom: true, guess: { p: 1, because: null }, n: 999, at: 1 });
    const mine = p.life('L15');
    assert.equal(p.order(p.life('L0')).at(-1), mine);
    assert.ok(mine.color >= 8);
    assert.equal(p.endings(), 12);
  });
});

describe('a recording', () => {
  test('somebody else can answer it, and the times are honest', async () => {
    const rec = new Recording('rec', tape('bakery'), { speed: 1e6, untilAnswered: true });
    const p = new Picture('rec');
    rec.open((e: Ev) => p.add(e));
    for (let i = 0; i < 100 && p.finished().length < 8; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(p.finished().length, 8);
    assert.equal(p.chosen, null, 'the first owner’s answers are left out');
    let at = 'L0';
    for (const a of ['All 23', 'Bread first', 'Keep it clean']) { await rec.answer(at, a); at = p.answers.get(at); }
    assert.equal(p.life(p.chosen).path.join(), 'All 23,Bread first,Keep it clean');
    assert.equal(p.lead, p.answeredAt - p.life(p.chosen).finishedAt);
    assert.ok(p.lead > 0);
    await assert.rejects(rec.answer('L0', 'Neither'), /recording/);
    await rec.real();
    assert.ok(p.real.sent.every((s: { ok: boolean }) => !s.ok), 'and nothing is sent');
    rec.close();
  });
});

describe('the front page', () => {
  test('somebody quicker than the film gets their answer at once, and hears how long it had been waiting', async () => {
    const log = tape('bakery'), rec = new Recording('rec', log, { untilAnswered: true, late: true }), p = new Picture('rec');
    rec.open((e: Ev) => p.add(e));
    assert.equal(p.open()?.id, 'L0', 'the question is there from the first moment');
    assert.equal(p.finished().length, 0);
    rec.rush();
    assert.equal(p.finished().length, 8);
    let at = 'L0';
    for (const a of ['The five', 'Bread first', 'Keep it clean']) { await rec.answer(at, a); at = p.answers.get(at); }
    const end = p.life(p.chosen);
    assert.equal(end.path.join(), 'The five,Bread first,Keep it clean');
    assert.ok(Math.abs(p.lead - (Date.now() - end.finishedAt)) < 2000, 'by today’s clock, not the recording’s');
    await rec.answer('L0', 'All 23');
    assert.equal(p.chosen, null, 'and they can change their mind');
    rec.close();
  });
  test('days are said as days', () => { assert.deepEqual(span(3 * 86_400_000 - 60_000), ['3', 'days']); assert.deepEqual(span(30 * 3_600_000), ['30', 'hours']); });
});

describe('a night between the question and the answer', () => {
  const NIGHT = 8 * 3_600_000;
  const log = tape('bakery');
  const slept = log.map((e, i) => (i >= log.findIndex((x) => x.type === 'answered') ? { ...e, at: e.at + NIGHT, ...(e.type === 'chosen' ? { lead: e.lead + NIGHT } : {}) } : e));

  test('is over in a moment when it is played back, and the work before it takes as long as it did', () => {
    const plain = cut(log), night = cut(slept);
    assert.ok(night.length < plain.length + 3000, `${night.length} against ${plain.length}`);
    assert.ok(pace(slept) < 5);
    const until = log.findIndex((e) => e.type === 'settled');
    assert.ok(until > 0);
    for (let i = 1; i < until; i++) assert.ok(night.at[i] >= night.at[i - 1]);
    // Every event is reached at the time that is written in it.
    for (const [i, e] of slept.entries()) assert.ok(Math.abs(night.real(night.at[i]) - e.at) < 1, `event ${i + 1}`);
    assert.equal(night.cuts.length >= 1, true);
  });

  test('and is still said in hours', async () => {
    const rec = new Recording('rec', slept, { speed: 1e6 });
    const p = new Picture('rec');
    rec.open((e: Ev) => p.add(e));
    for (let i = 0; i < 100 && !rec.over; i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(span(p.lead), ['8', 'hours']);
    assert.ok(Math.abs(rec.now() - slept.at(-1)!.at) < 1000);
    rec.close();
  });
});

describe('the lines', () => {
  test('every route starts and ends where it should, whatever the shape', () => {
    for (let i = 0; i < 400; i++) {
      const r = (n: number) => Math.random() * n;
      const a = { x: r(300), y: r(700) }, b = { x: a.x + 20 + r(300), y: r(700) };
      for (const upright of [false, true]) {
        const [from, to] = upright ? [{ x: a.y, y: a.x }, { x: b.y, y: b.x }] : [a, b];
        const n = [...(route(from, to, upright) as string).matchAll(/-?[\d.]+/g)].map((m) => Number(m[0]));
        assert.ok(n.every(Number.isFinite));
        const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 0.1, `${x} ${y}`);
        near(n[0]!, from.x); near(n[1]!, from.y); near(n.at(-2)!, to.x); near(n.at(-1)!, to.y);
      }
    }
  });
  test('times are said the way people say them', () => {
    assert.deepEqual(span(14_200), ['14', 'seconds']);
    assert.deepEqual(span(1000), ['1', 'second']);
    assert.deepEqual(span(400_000), ['7', 'minutes']);
    assert.deepEqual(span(3 * 3_600_000), ['3', 'hours']);
    assert.equal(clock(75_000), '1:15');
  });
});
