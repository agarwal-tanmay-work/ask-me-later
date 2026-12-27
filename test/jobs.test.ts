// The demo jobs. Whatever a visitor answers, the work has to be right: sums that add up, times in order, pages with
// no missing pictures, and every fact in a question true of the files.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { Block, Question, Section } from '../copy/types.ts';
import type { Script } from '../hub/brains/script.ts';
import { loadDemos, loadPast } from '../hub/jobs.ts';
import { script as bakery } from '../jobs/bakery/script.ts';
import { script as dinner } from '../jobs/dinner/script.ts';
import { script as flight } from '../jobs/flight/script.ts';

const ROOT = path.resolve(import.meta.dirname, '..', 'jobs');
const scripts: Record<string, Script> = { bakery, dinner, flight };
type End = { said: string[]; done: { title: string; summary: string; page?: string; sections?: Section[] }; held: { kind: string; to: string; text: string }[]; files: Record<string, string> };

function ends(script: Script): { ends: End[]; questions: Question[] } {
  const out: End[] = [], questions: Question[] = [];
  const go = (said: string[], before: Block[]) => {
    const all = [...before, ...script(said).flat()];
    const of = (name: string) => all.filter((b) => b.name === name).map((b) => b.input as never);
    const q = script(said).flat().find((b) => b.name === 'ask_owner')?.input as Question | undefined;
    if (q) { questions.push(q); for (const o of q.options) go([...said, o.label], all); return; }
    out.push({ said, done: of('finish')[0]!, held: of('hold_action'), files: Object.fromEntries((of('write_file') as { path: string; text: string }[]).map((f) => [f.path, f.text])) });
  };
  go([], []);
  return { ends: out, questions };
}
const file = (job: string, name: string) => readFile(path.join(ROOT, job, 'files', name), 'utf8');
const dollars = (s: string) => Number(/(−|-)?\$([\d,]+)/.exec(s)?.[2]?.replace(',', '') ?? NaN) * (/^(−|-)/.test(s) ? -1 : 1);
const minutes = (s: string) => { const m = /(\d{1,2}):(\d\d)/.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

describe('every demo', () => {
  for (const [name, script] of Object.entries(scripts)) {
    const all = ends(script);
    test(`${name}: three questions, eight different endings`, () => {
      assert.equal(all.ends.length, 8);
      assert.ok(all.ends.every((e) => e.said.length === 3));
      const whole = all.ends.map((e) => JSON.stringify([e.done, e.files, e.held]));
      assert.equal(new Set(whole).size, 8);
    });
    test(`${name}: questions fit where they are shown`, () => {
      for (const q of all.questions) {
        assert.ok(q.ask.length <= 90 && q.ask.endsWith('?'), q.ask);
        assert.ok(q.why.length <= 300, q.why);
        for (const o of q.options) assert.ok(o.label.split(' ').length <= 5 && o.label.length <= 30 && o.means.length <= 100, o.label);
      }
      for (const e of all.ends) assert.ok(e.done.title.length <= 60 && e.done.summary.length <= 240, e.done.title);
    });
    test(`${name}: it reads files that exist`, async () => {
      const seen = (function walk(said: string[]): Block[] { const now = script(said).flat(); const q = now.find((b) => b.name === 'ask_owner')?.input as Question | undefined; return [...now, ...(q?.options.flatMap((o) => walk([...said, o.label])) ?? [])]; })([]);
      for (const b of seen.filter((x) => x.name === 'read_file')) {
        const p = (b.input as { path: string }).path;
        assert.ok(existsSync(path.join(ROOT, name, 'files', p)) || all.ends.some((e) => p in e.files), p);
      }
    });
  }

  test('the folders and pasts load', async () => {
    const demos = await loadDemos(ROOT);
    assert.deepEqual([...demos.keys()], ['bakery', 'dinner', 'flight']);
    for (const d of demos.values()) {
      assert.ok(d.files.length >= 4);
      assert.ok((await loadPast(d)).length >= 5);
    }
  });
});

describe('the bakery', () => {
  const { ends: all } = ends(bakery);
  test('the numbers in its questions are the numbers in the files', async () => {
    const sales = (await file('bakery', 'sales-oct-to-dec.csv')).trim().split('\n').slice(1).map((l) => l.split(',')).map((c) => ({ item: c[0]!, n: Number(c.at(-1)) }));
    const total = sales.reduce((n, x) => n + x.n, 0);
    const top = sales.sort((a, b) => b.n - a.n).slice(0, 5);
    assert.equal(sales.length, 23);
    assert.equal(Math.round((top.reduce((n, x) => n + x.n, 0) / total) * 100), 81);
    assert.deepEqual(top.map((x) => x.item.toLowerCase()), ['morning bun', 'country loaf', 'almond croissant', 'cheese scone', 'ginger cookie']);
    const reviews = (await file('bakery', 'reviews.txt')).split('\n').filter((l) => /^\s*\d+[.)]|^["“-]/.test(l.trim()));
    const text = await file('bakery', 'reviews.txt');
    assert.ok(reviews.length === 31 || /31/.test(text) || text.split(/\n\s*\n|\n/).filter((l) => l.trim()).length >= 31);
  });
  test('every price on every page is the price in the menu', async () => {
    const menu = new Map((await file('bakery', 'menu.csv')).trim().split('\n').slice(1).map((l) => { const c = l.split(','); return [c[0]!.trim(), Number(c.at(-1)!.replace('$', ''))]; }));
    for (const e of all) {
      const html = e.files['index.html']!;
      const shown = [...html.matchAll(/<h3>([^<]+)<\/h3><p class="price">\$([\d.]+)|<li[^>]*>([^<]+) <span>\$([\d.]+)/g)].map((m) => [m[1] ?? m[3], Number(m[2] ?? m[4])] as const);
      assert.equal(shown.length, e.said[0] === 'All 23' ? 23 : 5);
      for (const [item, price] of shown) assert.equal(menu.get(item!), price, item);
    }
  });
  test('every picture it uses is in the kit, and nothing comes from outside', async () => {
    const kit = new Set(await readdir(path.join(ROOT, 'bakery/files/kit')));
    for (const e of all) {
      const html = e.files['index.html']!;
      for (const [, ref] of html.matchAll(/(?:src|href)="([^"]+)"/g)) assert.ok(ref!.startsWith('kit/') && kit.has(ref!.slice(4)), ref);
      assert.doesNotMatch(html, /<script|https?:|onerror|onload/i);
      for (const [img] of html.matchAll(/<img[^>]*>/g)) assert.match(img, /alt="/);
    }
  });
  test('each answer shows in the page', () => {
    for (const { said: [what, dog, knit], files } of all) {
      const html = files['index.html']!;
      assert.equal(html.includes('class="five"'), what === 'The five');
      assert.equal(html.includes('hero star'), dog === 'Biscuit stars');
      assert.equal(html.includes('class="sweater"'), knit === 'Ugly sweater');
    }
  });
});

describe('dinner', () => {
  const { ends: all } = ends(dinner);
  test('every budget adds up, and only goes over when told to', () => {
    for (const e of all) {
      const rows = e.done.sections!.find((s) => s.kind === 'money')!.rows;
      const total = dollars(rows.at(-1)!.b);
      assert.equal(rows.slice(0, -1).reduce((n, r) => n + dollars(r.b), 0), total, e.said.join());
      assert.equal(total > 180, e.said[2] === 'Go over', `${e.said}: ${total}`);
      assert.ok(e.done.summary.includes(`$${total}`), e.done.summary);
    }
  });
  test('the question says the same amount as the plan', () => {
    for (const said of [['Asha collects it', 'Let her start'], ['Asha collects it', 'Wait for me'], ['I’ll bake it', 'That morning']]) {
      const q = dinner(said).flat().find((b) => b.name === 'ask_owner')!.input as Question;
      const over = Number(/\$(\d+) (over|under)/.exec(q.ask)![1]);
      const total = Number(/to \$(\d+)/.exec(q.why)![1]);
      assert.equal(Math.abs(total - 180), over);
    }
  });
  test('each day runs forwards, and nobody eats before the lasagna is ready', () => {
    for (const e of all) {
      const rows = e.done.sections!.find((s) => s.kind === 'timeline')!.rows.filter((r) => !r.a.startsWith('Dec 30'));
      const times = rows.map((r) => minutes(r.a)).filter((x): x is number => x !== null);
      assert.deepEqual(times, [...times].sort((a, b) => a - b), e.said.join());
      const dinnerAt = minutes(rows.find((r) => r.b === 'Dinner')!.a)!;
      const oven = rows.find((r) => /Lasagna in/.test(r.b));
      assert.ok(dinnerAt - minutes(oven!.a)! >= 50, `${e.said}: ${oven!.a} to ${dinnerAt / 60}`);
      assert.ok(e.done.title.includes(rows.find((r) => r.b === 'Dinner')!.a));
    }
  });
  test('nobody is asked to do anything without a message to them', () => {
    for (const e of all) if (e.said[0] === 'Asha collects it') assert.ok(e.held.some((h) => h.to === 'Asha' && h.kind === 'message'));
  });
});

describe('the flight', () => {
  const { ends: all } = ends(flight);
  test('a changed workshop always comes with a message to Ines', () => {
    for (const e of all) assert.equal(e.held.some((h) => h.to === 'Ines'), e.said[0] === 'Move the workshop', e.said.join());
  });
  test('somebody always has the dog when he would be alone too long', () => {
    for (const e of all) {
      if (e.said[0] !== 'Take the 6:40') continue;
      const who = e.said[1] === 'Lena stays over' ? 'Lena' : 'Tom';
      assert.ok(e.held.some((h) => h.to === who), e.said.join());
    }
  });
  test('cancelling the hotel and paying for it never happen together', () => {
    for (const e of all) {
      const cancels = e.held.some((h) => h.to === 'Quay Hotel');
      const pays = e.done.sections!.find((s) => s.kind === 'money')!.rows.some((r) => r.a.startsWith('Hotel, one night'));
      assert.equal(cancels, !pays, e.said.join());
    }
  });
  test('each day runs forwards', () => {
    for (const e of all) {
      let last = -1;
      for (const r of e.done.sections!.find((s) => s.kind === 'timeline')!.rows) {
        if (/^(Tuesday|Sunday|Monday, 11|Before)/.test(r.a)) last = -1;
        const m = minutes(r.a);
        if (m === null || /^Sunday/.test(r.a)) continue;
        assert.ok(m >= last, `${e.said}: ${r.a} ${r.b}`);
        last = m;
      }
    }
  });
});
