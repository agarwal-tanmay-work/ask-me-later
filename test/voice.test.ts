// One breath, several answers.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Question } from '../copy/types.ts';
import { script as bakery } from '../jobs/bakery/script.ts';
import { script as dinner } from '../jobs/dinner/script.ts';
import { script as flight } from '../jobs/flight/script.ts';
import type { Script } from '../hub/brains/script.ts';
import { match } from '../hub/voice.ts';

/** The questions a job asks, as the tree the hub would have by the time everything is finished. */
function tree(script: Script) {
  const at = (id: string) => {
    const said = id ? id.split('|') : [];
    const q = script(said).flat().find((b) => b.name === 'ask_owner')?.input as Question | undefined;
    return { id, question: q ?? null, kids: (q?.options ?? []).map((o) => ({ answer: o.label, id: [...said, o.label].join('|') })) };
  };
  return (words: string, from = '') => { const r = match(words, at(from), at); return { said: r.heard.map((h) => h.answer), open: r.open }; };
}

const cases: [string, Script, string, string[]][] = [
  ['all three, in order', bakery, 'The five, Biscuit stars, and the ugly sweater', ['The five', 'Biscuit stars', 'Ugly sweater']],
  ['in any order', bakery, 'Yes to the sweater, make Biscuit the star, and show all twenty-three', ['All 23', 'Biscuit stars', 'Ugly sweater']],
  ['numbers as digits', bakery, 'all 23, bread first, keep it clean', ['All 23', 'Bread first', 'Keep it clean']],
  ['turning one down', bakery, 'The five, Biscuit stars, no sweater', ['The five', 'Biscuit stars', 'Keep it clean']],
  ['only the first', bakery, 'um, the five I think', ['The five']],
  ['a slip of the ear', bakery, 'The five, Biscit stars, ugly swetter', ['The five', 'Biscuit stars', 'Ugly sweater']],
  ['dinner', dinner, 'Asha can collect it, let her start, and skip the cheese', ['Asha collects it', 'Let her start', 'Skip the cheese']],
  ['dinner, the other way', dinner, 'I’ll bake it the night before, and get more bread', ['I’ll bake it', 'The night before', 'More bread']],
  ['flight', flight, 'Take the 6:40, ask Tom, and lunch with Mira', ['Take the 6:40', 'Ask Tom', 'Lunch with Mira']],
  ['flight, the other way', flight, 'Move the workshop to Monday online and stay home', ['Move the workshop', 'Monday online', 'Stay home']],
];
for (const [name, script, words, want] of cases) {
  test(name, () => assert.deepEqual(tree(script)(words).said, want));
}

test('saying no to a no', () => {
  const ask = (words: string) => tree(dinner)(words, 'Asha collects it|Let her start').said;
  assert.deepEqual(ask('skip the cheese'), ['Skip the cheese']);
  assert.deepEqual(ask('no cheese'), ['Skip the cheese']);
  assert.deepEqual(ask('don’t skip the cheese'), ['Go over']);
  assert.deepEqual(ask('go over, it’s once a year'), ['Go over']);
});

test('when it isn’t clear, it stops and leaves the question open', () => {
  for (const words of ['Hello there', 'whatever you think', '', 'the five or all 23', 'What time is it?']) {
    const r = tree(bakery)(words);
    assert.deepEqual(r, { said: [], open: '' }, words);
  }
});

test('it can start from the middle', () => {
  assert.deepEqual(tree(bakery)('Bread first and the sweater', 'The five'), { said: ['Bread first', 'Ugly sweater'], open: null });
});

test('a word that answered one question doesn’t muddle the next: the three the real run asked', () => {
  const q = (ask: string, ...options: [string, string][]): Question => ({ ask, why: '', topic: 'taste', options: options.map(([label, means]) => ({ label, means })) });
  const asked = [
    q('Holiday sweater edition, or the plain page?', ['Holiday sweater edition', 'Red and green, knitted background, lights across the top, wobbling buns.'], ['Plain page', 'White page, blue ink, butter-yellow hero picture. Calm all year.']),
    q('Hero: Biscuit edge to edge, or a morning bun in a butter circle?', ['Biscuit edge to edge', 'Dog fills the hero on a yellow band, headline beside it. Big and famous.'], ['Morning bun', 'Bun in a butter-yellow circle, white page, headline beside it.']),
    q('Which three reviews: about Biscuit, or about the baking?', ['Three about Biscuit', 'Quotes like ‘If Biscuit is in the window, the day will be fine.’ Dog-forward page.'], ['Three about the baking', 'Quotes about the morning bun, the cheese scone, the loaf. Bread-forward page.']),
  ];
  const at = (id: string) => { const n = id.length; return { id, question: asked[n] ?? null, kids: asked[n] ? asked[n].options.map((o, i) => ({ answer: o.label, id: id + i })) : [] }; };
  const say = (words: string) => match(words, at(''), at).heard.map((h) => h.answer);
  assert.deepEqual(say('Plain, Biscuit edge to edge, and quote the baking'), ['Plain page', 'Biscuit edge to edge', 'Three about the baking']);
  assert.deepEqual(say('The plain page, with Biscuit, and three about Biscuit please'), ['Plain page', 'Biscuit edge to edge', 'Three about Biscuit']);
  assert.deepEqual(say('Holiday sweater, the morning bun, and quote Biscuit'), ['Holiday sweater edition', 'Morning bun', 'Three about Biscuit']);
  assert.deepEqual(say('Yes to the sweater, Biscuit on top, and talk about the baking'), ['Holiday sweater edition', 'Biscuit edge to edge', 'Three about the baking']);
});
