// Three things to try further down the page. Each one is the real service at work on the run that is on the map.

import { $, SPEAKER, art, h, micButton, page, speak } from './app.js';
import { LETTERS } from './map.js';
import { span } from './run.js';
import { HOME } from './where.js';

/** One sentence that settles everything, said the way somebody would. */
const BREATH = { bakery: 'Plain, Biscuit edge to edge, and quote the baking', dinner: '', flight: '' };

export function voice() {
  const { state } = page;
  const input = h('input', { 'aria-label': 'Your answers, in one sentence', maxlength: 300, value: BREATH.bakery, onkeydown: (e) => { if (e.key === 'Enter') said(e.target.value); } });
  const out = h('p', { class: 'heard', 'aria-live': 'polite' });
  // Always the bakery, and always from the first question, whatever has been clicked above.
  const said = async (words) => {
    out.textContent = 'Listening';
    try {
      const src = page.source;
      if (page.view !== 'home' || !src?.recorded) throw new Error('Finish the job on the map first, then come back and try this.');
      src.rush();
      const { text, heard } = await src.say(words, 'L0');
      if (!heard.length) throw new Error(`I heard “${text}”, and couldn’t tell which answer that was.`);
      const end = page.picture.life(page.picture.chosen ?? page.picture.way().at(-1).id);
      out.replaceChildren(
        words instanceof Blob ? h('span', { class: 'quote' }, `“${text}”`) : '',
        ...heard.map((x) => h('span', { class: 'chip', line: page.picture.life(page.picture.answers.get(x.life)).color }, x.answer)),
        h('b', {}, end.done ? `That’s version ${LETTERS[end.color]}. It was finished ${span(Date.now() - end.finishedAt).join(' ')} ago.` : `${heard.length} answered, and one still open.`));
    } catch (e) { out.textContent = e.message; }
  };
  const src = { say: async (words) => { await said(words); return { text: '', heard: [1] }; } };
  $('try-voice').replaceChildren(
    h('div', { class: 'ownanswer' },
      (state.voice || state.spoken) && h('button', { class: 'mic', type: 'button', 'aria-label': 'Hear the first question', onclick: () => speak('L0') }, art(SPEAKER)),
      state.voice && micButton(src),
      input,
      h('button', { class: 'small-button', type: 'button', onclick: () => said(input.value) }, 'Say it')),
    h('p', { class: 'hunch' }, state.voice ? 'Press the microphone and say it out loud, or change the words and press the button.' : 'Change the words if you like. It listens for what you mean, in any order.'),
    out);
}

const ASK = ['Dog or bread at the top?', 'Loud or calm?', 'Show all of it, or the best few?'];

export function memory() {
  const { state } = page;
  const list = h('ol', { class: 'recall', 'aria-live': 'polite' });
  const look = async (words) => {
    if (!words.trim()) return;
    try {
      const res = await fetch(HOME ? `memory/${ASK.indexOf(words)}.json` : `/api/memory?job=bakery&q=${encodeURIComponent(words)}`);
      const { found, error } = await res.json();
      if (!res.ok) throw new Error(error);
      // Scores from one model sit close together, so what is shown is how each compares with the best and the worst.
      const top = found[0]?.near ?? 1, low = (found.at(-1)?.near ?? 0) - 0.02;
      const like = found.filter((f) => f.near > 0);
      if (!like.length) throw new Error('Nothing like that has come up yet.');
      list.replaceChildren(...like.map(({ past, near }) => {
        const li = h('li', {}, h('b', {}, past.chose), h('span', {}, past.ask), h('small', {}, near.toFixed(3)));
        li.style.setProperty('--near', Math.max(0.06, (near - low) / (top - low)).toFixed(3)); // the page's own rules forbid style attributes
        return li;
      }));
    } catch (e) { list.replaceChildren(h('li', { class: 'none' }, e.message || 'It couldn’t remember just now.')); }
  };
  const input = h('input', { 'aria-label': 'Something it might remember', maxlength: 200, value: ASK[0], onkeydown: (e) => { if (e.key === 'Enter') look(e.target.value); } });
  $('try-memory').replaceChildren(
    HOME ? '' : h('div', { class: 'ownanswer' }, input, h('button', { class: 'small-button', type: 'button', onclick: () => look(input.value) }, 'Ask its memory')),
    h('div', { class: 'row' }, ASK.map((a) => h('button', { class: 'plain-button', type: 'button', onclick: () => { input.value = a; look(a); } }, a))),
    list,
    h('p', { class: 'hunch' }, state.memory === 'Pinecone' ? 'What the baker chose before, the closest in meaning first. The number is Pinecone’s own score.' : 'What the baker chose before, the closest first. A small file is standing in for Pinecone here.'));
  look(ASK[0]);
}

/** The run on the map, as the folders it is filed in. */
export function files(pic) {
  const el = $('try-files');
  if (!pic?.life('L0')) return;
  const branch = (life) => life.kids.length
    ? h('ul', {}, pic.order(life).map((k) => h('li', { class: pic.answers.size && !pic.onWay(k) ? 'off' : '' }, h('span', { class: 'folder' }, k.answer), branch(k))))
    : life.done ? h('ul', {}, h('li', { line: life.color }, h('span', { class: 'leaf' }, LETTERS[life.color]), ' ', life.done.page ?? 'plan.txt')) : '';
  el.replaceChildren(
    h('div', { class: 'tree', tabindex: 0, role: 'region', 'aria-label': 'The folders this job is filed in' }, h('ul', {}, h('li', {}, h('span', { class: 'folder' }, 'Ask Me Later'), h('ul', {}, h('li', {}, h('span', { class: 'folder' }, pic.job.title), h('ul', {}, h('li', {}, h('span', { class: 'folder' }, 'Every road'), branch(pic.life('L0'))))))))),
    page.state.box ? h('p', {}, h('a', { class: 'small-button', href: page.state.box, target: '_blank', rel: 'noopener' }, 'Open the real folder in Box')) : '');
}
