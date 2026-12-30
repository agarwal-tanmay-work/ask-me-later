// The page: a panel on the left where you and the agent talk, and a map on the right of everything it is doing.

import { LETTERS, TransitMap, doing } from './map.js';
import { Live, Picture, Recording, clock, fetchLog, span, startRun, tape } from './run.js';
import { HOME, at, awake } from './where.js';
import { files, memory, voice } from './partners.js';
import { talk } from './talk.js';

export const $ = (id) => document.getElementById(id);

/** h('p', { class: 'why' }, 'text', child, …) */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'line') el.dataset.line = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
export const art = (html) => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstElementChild; };
const FORK = '<svg viewBox="0 0 34 26" aria-hidden="true"><path stroke="#ff6a5f" d="M2 11.5h8.5q2 0 3.4-1.4l3.7-3.7Q19 5 21 5h11"/><path stroke="#3fd0d8" d="M2 14.5h8.5q2 0 3.4 1.4l3.7 3.7Q19 21 21 21h11"/></svg>';
export const MIC = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1a3.2 3.2 0 0 0-3.2 3.2v5a3.2 3.2 0 0 0 6.4 0v-5A3.2 3.2 0 0 0 10 1zM4 8.800a1 1 0 0 0-2 0 8 8 0 0 0 7 7.900V18H7a1 1 0 1 0 0 2h6a1 1 0 1 0 0-2h-2v-1.300a8 8 0 0 0 7-7.900 1 1 0 0 0-2 0 6 6 0 0 1-12 0z"/></svg>';
export const SPEAKER = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M9.300 2.300 5 6H2a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h3l4.300 3.700A1 1 0 0 0 11 17V3a1 1 0 0 0-1.700-.7zM13.700 6.300a1 1 0 0 0 0 1.400 3.300 3.300 0 0 1 0 4.600 1 1 0 1 0 1.400 1.400 5.300 5.300 0 0 0 0-7.400 1 1 0 0 0-1.400 0z"/></svg>';

// He is drawn once, in the page itself, and moves along whenever the panel is built again.
const BISCUIT = $('biscuit'), PAWS = $('paws');
const LISTENING = Object.assign(document.createElement('p'), { id: 'listening', className: 'why', ariaLive: 'polite' });

export const page = { talking: null, giving: false, state: null, source: null, picture: null, view: '', look: null, job: 'bakery', ask: '', wrong: '', busy: false, lost: false, seen: new Set() };

// ---- starting up ---------------------------------------------------------------------------------------------------

const map = new TransitMap($('map'), {
  card,
  onLife: (id) => look(id),
  onStation: (id) => { page.look = id; draw(); $('panel').focus({ preventScroll: true }); if (innerWidth <= 1040) $('panel').scrollIntoView({ behavior: 'smooth' }); },
});
const meter = h('div', { class: 'meter night' });
$('trip').after(meter);

boot().catch((e) => { page.wrong = e.message; draw(); });

async function boot() {
  const res = await fetch(at('/api/state'));
  if (!res.ok) throw new Error('The hub isn’t answering. Try again in a minute.');
  page.state = await res.json();
  chrome();
  if (HOME) { attract(); if (await awake() && page.view === 'home') location.replace(HOME); return; }
  const shared = /^\/r\/([\w-]+)$/.exec(location.pathname)?.[1];
  if (shared) return visit(shared);
  attract();
}

/** The parts of the page around the agent. */
function chrome() {
  const { state } = page;
  if (state.source) { $('source').href = state.source; $('source').hidden = false; }
  if (state.film) { $('film').href = state.film; $('film').hidden = false; }
  voice(); memory();
  const shown = ['Deepgram', 'Pinecone', 'Box'];
  $('connectors').replaceChildren(...state.connectors.filter((c) => c.on || shown.includes(c.name)).map((c) => h('li', {}, h('b', {}, c.name), h('p', {}, c.does), h('span', { class: c.on ? 'on' : '' }, c.on ? 'Connected' : 'Not connected here'))));
  if (state.login) {
    $('account').replaceChildren(state.me
      ? h('a', { class: 'account', href: '/auth/out', title: `Signed in as ${state.me.email}` }, `Sign out ${state.me.name}`)
      : h('a', { class: 'account', href: `/auth/in?back=${encodeURIComponent(location.pathname)}` }, 'Sign in'));
  }
}

// ---- which run is on the page -----------------------------------------------------------------------------------------

function put(source) {
  page.talking = null;
  page.source?.close();
  page.source = source;
  page.picture = new Picture(source.id);
  page.look = null;
  page.wrong = '';
  page.seen.clear();
  closeViewer();
  map.show(page.picture);
  source.open((e) => { page.picture.add(e); changed(e); }, (lost) => { if (lost !== page.lost) { page.lost = lost; draw(); } });
}

/** Before anyone presses anything: a real run, with its first question open. Whoever is here answers it, now. */
async function attract() {
  page.view = 'home';
  draw();
  const rec = page.state.recordings[page.job] ?? Object.values(page.state.recordings)[0];
  if (!rec) return map.show(null);
  try {
    const { log } = await fetchLog(rec.id);
    if (page.view !== 'home') return;
    put(new Recording(rec.id, log, { speed: Math.max(1, tape(log).length / 9000), untilAnswered: true, late: true }));
  } catch { /* An empty map is fine. The button still works. */ }
}

/** Somebody opened a link to a run. */
async function visit(id) {
  const key = remembered(id);
  try {
    const { log, going } = await fetchLog(id);
    page.view = 'run';
    put(going || key ? new Live(id, going ? key : null) : new Recording(id, log, { speed: 1e6, untilAnswered: !log.some((e) => e.type === 'chosen') }));
  } catch (e) {
    page.wrong = e.message;
    history.replaceState(null, '', '/');
    attract();
  }
}

async function start() {
  if (page.busy) return;
  page.busy = true;
  page.wrong = '';
  draw();
  try {
    const { id, key } = await startRun(page.job === 'own' ? { job: 'own', ask: page.ask } : { job: page.job });
    remember(id, key);
    history.pushState(null, '', `/r/${id}`);
    page.view = 'run';
    page.giving = false;
    put(new Live(id, key));
    if (innerWidth <= 1040) $('panel').scrollIntoView({ behavior: 'smooth' });
  } catch (e) {
    page.wrong = e.message;
  }
  page.busy = false;
  draw();
}

function home() {
  if (!HOME) history.pushState(null, '', '/');
  page.giving = false;
  page.source?.close();
  attract();
}
addEventListener('popstate', () => { const id = /^\/r\/([\w-]+)$/.exec(location.pathname)?.[1]; if (id) visit(id); else attract(); });

const remembered = (id) => { try { return localStorage.getItem(`run-${id}`); } catch { return null; } };
const remember = (id, key) => { try { localStorage.setItem(`run-${id}`, key); } catch { /* it still works until the page is closed */ } };

// ---- when something happens ---------------------------------------------------------------------------------------------

function changed(e) {
  map.place(false);
  if (e.type === 'finished' || e.type === 'filed' || e.type === 'chosen' || e.type === 'answered') files(page.picture);
  if (page.view !== 'home' && e.type === 'asked' && e.life === 'L0') tell(`It has a question: ${e.question.ask}`);
  if (page.view !== 'home' && e.type === 'finished') { const n = page.picture.finished().length; tell(`${n} version${n === 1 ? '' : 's'} finished.`); }
  if (e.type === 'answered') page.look = null;
  if (e.type === 'chosen') {
    const [n, unit] = span(Math.abs(e.lead));
    tell(e.lead > 0 ? `Your version was finished ${n} ${unit} before you answered.` : 'Your version is finished.');
    const done = page.picture.life(e.life);
    // Let the line light up, and leave time to read the number: it is the whole point. Then show what is at the end.
    if (!page.seen.has(e.life)) { page.seen.add(e.life); setTimeout(() => { if (page.picture.chosen === e.life && !viewer.open) view(done.id); }, page.view === 'home' ? 2600 : 3400); }
  }
  if (e.type === 'real' && viewer.open) view(page.picture.chosen);
  draw();
}

export const tell = (text) => { $('status').textContent = text; };

/** Do something the hub might refuse, and say so where it was asked. */
export async function act(f) {
  page.wrong = '';
  try { await f(); } catch (e) { page.wrong = e.message; }
  draw();
}

// ---- the panel ------------------------------------------------------------------------------------------------------------

let drawn = '';
function draw() {
  drawMeter();
  const [key, build] = scene();
  const full = `${key}|${page.wrong}|${Boolean(page.talking)}|${page.busy}|${page.lost}`;
  if (full === drawn) return tick();
  drawn = full;
  const panel = $('panel');
  const had = panel.contains(document.activeElement) ? document.activeElement.dataset?.keep : null;
  const typed = had ? document.activeElement.value : null;
  panel.replaceChildren(...build().flat().filter(Boolean));
  if (page.lost) panel.append(h('p', { class: 'notice' }, 'Lost the connection. Reconnecting. The agent hasn’t noticed.'));
  if (page.wrong) panel.append(h('p', { class: 'wrong', role: 'alert' }, page.wrong));
  if (had) { const el = panel.querySelector(`[data-keep="${had}"]`); if (el) { if (typed && 'value' in el) el.value = typed; el.focus(); } }
  tick();
}

/** What the panel should be showing, as a key that changes only when it has to be built again. */
function scene() {
  const pic = page.picture;
  if (!page.state) return ['error', () => [h('h1', {}, h('span', {}, 'Take your time.'), ' ', h('span', {}, 'It’s already done.'))]];
  if (page.giving) return [`giving ${page.job}`, givingScene];
  if (page.view === 'home' && !pic?.life('L0')?.question) return ['hello', () => hello(null)];
  if (!pic?.life('L0')) return ['wait', () => [h('h2', {}, 'Getting a computer ready')]];

  const looking = page.look ? pic.life(page.look) : null;
  if (looking?.question) return [`ask ${looking.id} ${pic.answers.get(looking.id)} ${looking.hold > 0} ${pic.real ? 1 : 0} ${pic.returned}`, () => askScene(looking)];
  const open = pic.open();
  if (page.view === 'home' && open) return [`hello ${open.id}`, () => hello(open)];
  if (open) return [`ask ${open.id} ${pic.answers.size} ${open.hold > 0} ${pic.returned}`, () => askScene(open)];
  if (pic.chosen) return [`done ${pic.chosen} ${pic.lead} ${pic.real ? 1 : 0}`, doneScene];
  const at = pic.way().at(-1);
  return [`work ${at.id} ${at.state} ${pic.answers.size}`, () => workScene(at)];
}

/** Answer the front page's run by talking to him. Pressing again stops it. */
async function converse() {
  if (page.talking) { page.talking = null; BISCUIT.dataset.mood = ''; return draw(); }
  const me = page.talking = {}, src = page.source;
  page.wrong = '';
  src.rush();
  draw();
  try {
    await talk({
      run: src.id, stopped: () => page.talking !== me, mood: (m) => { BISCUIT.dataset.mood = m; LISTENING.textContent = { asks: 'Biscuit is asking', listens: 'Biscuit is listening. Say it your way', thinks: 'One moment' }[m] ?? ''; },
      next: () => page.picture.open()?.id, end: () => page.picture.chosen,
      answer: async (said) => (await src.say(said)).heard.length > 0,
    });
  } catch (e) { if (page.talking === me) page.wrong = e.message; }
  if (page.talking === me) page.talking = null;
  draw();
}

const NEXT = ['One down. Next question.', 'Last one.'];

/** The front page: Biscuit asks what the agent really asked, and the answer has been finished for days. */
function hello(life) {
  const pic = page.picture, src = page.source, q = life?.question, n = pic?.answers.size ?? 0;
  const demo = page.state.demos.find((d) => d.key === pic?.job?.key);
  const say = (text) => act(async () => {
    src.rush();
    await src.answer(life.id, text);
    if (page.picture.open()) tell(`${NEXT[n] ?? 'Next.'} ${page.picture.open().question.ask}`);
    ($('panel').querySelector('.option') ?? $('panel').querySelector('.sign-button'))?.focus({ preventScroll: true });
  });
  const first = (t) => /^.{20,}?[.!?](?=\s)/.exec(t)?.[0] ?? t; // the reason, without the small print
  return [
    h('h1', {}, h('span', {}, 'Take your time.'), ' ', h('span', {}, 'It’s already done.')),
    h('div', { class: n ? 'hello again' : 'hello' },
      n === 0 ? h('p', { class: 'lead' }, 'This agent never waits for you. When it has a question, it copies its whole computer and finishes the job once for every answer.') : routeList(),
      BISCUIT, PAWS),
    h('div', { class: 'bubble' },
      h('div', { class: 'row asks' }, h('h2', {}, q ? q.ask : 'Fetching a real job'), q && (page.state.voice || page.state.spoken) && h('button', { class: 'mic', type: 'button', 'aria-label': 'Hear the question', onclick: () => speak(life.id) }, art(SPEAKER))),
      q && h('p', { class: 'why' }, first(q.why)),
      h('div', { class: 'options two' }, (q?.options ?? []).map((o) => h('button', { class: 'option', type: 'button', 'data-keep': `o-${o.label}`, onclick: () => say(o.label) }, h('b', {}, o.label)))),
      q && h('p', { class: 'hunch' }, `Question ${n + 1} of ${pic.questions}, from a real job${demo ? `: “${demo.title}”` : ''}`)),
    q && page.state.voice && h('button', { class: 'sign-button talk', type: 'button', 'data-keep': 'talk', 'aria-pressed': String(Boolean(page.talking)), onclick: converse }, art(MIC), page.talking ? 'Stop talking' : 'Answer out loud'),
    LISTENING,
    h('div', { class: 'row' },
      h('button', { class: 'small-button', type: 'button', 'data-keep': 'give', onclick: () => { give(); } }, HOME ? 'Try another job' : 'Give it a job, live'),
      page.state.film && h('a', { class: 'plain-button', href: page.state.film, target: '_blank', rel: 'noopener' }, 'Watch the film, 2 min')),
  ];
}

function give() {
  page.giving = true;
  draw();
  $('panel').focus({ preventScroll: true });
  if ($('panel').getBoundingClientRect().top < 0) $('panel').scrollIntoView();
}

function givingScene() {
  const { state } = page;
  const pick = (key, title, blurb) => {
    const input = h('input', { type: 'radio', name: 'job', value: key, 'data-keep': `job-${key}`, onchange: () => { page.job = key; page.wrong = ''; draw(); if (key !== 'own') attract(); } });
    input.checked = page.job === key;
    return h('label', {}, input, h('b', {}, title), h('small', {}, blurb));
  };
  const text = page.job === 'own' ? h('textarea', { 'data-keep': 'own', 'aria-label': 'Your job', maxlength: 1200, placeholder: 'Plan a surprise birthday for my dad, who hates surprises. Saturday, eight people, $200.', oninput: (e) => { page.ask = e.target.value; } }) : null;
  if (text) text.value = page.ask;
  const back = (e) => { e?.preventDefault(); page.giving = false; page.wrong = ''; if (page.job === 'own') { page.job = 'bakery'; attract(); } draw(); };
  return [
    h('h2', { class: 'big' }, HOME ? 'Three real jobs' : 'Give it a job'),
    h('p', { class: 'why' }, HOME
      ? 'The computers that do this live are off at the moment. These are recordings of them, and every version in them was finished by one.'
      : 'It works on real Sprites while you watch, or while you don’t. A job takes about five minutes.'),
    h('div', {},
      h('fieldset', { class: 'jobs' }, h('legend', { class: 'gone' }, 'The job'), state.demos.map((d) => pick(d.key, d.title, d.blurb)), state.own && pick('own', 'Something of your own', 'Type it, and it works from that')),
      text),
    !HOME && state.rests > Date.now() && h('p', { class: 'notice' }, 'The free model has done all it does in a day, so nothing new can start just now. The three jobs above are real runs, and you can answer those.'),
    !HOME && h('button', { class: 'sign-button', type: 'button', 'data-keep': 'start', disabled: page.busy || state.rests > Date.now(), onclick: start }, page.busy ? 'Getting a computer ready' : 'Start'),
    h('p', {}, h('button', { class: page.job !== 'own' && HOME ? 'sign-button' : 'plain-button', type: 'button', onclick: back }, page.job === 'own' ? 'Back' : 'Answer the one on the map')),
    state.me?.jobs.length ? h('p', {}, 'Your jobs: ', ...state.me.jobs.slice(0, 4).flatMap((j, i) => [i ? ', ' : '', h('a', { href: `/r/${j.id}` }, j.title)])) : null,
  ];
}

function heading() {
  const { job } = page.picture;
  const demo = page.state.demos.find((d) => d.key === job.key);
  return h('div', {},
    h('p', { class: 'why' }, h('b', {}, `“${job.ask.length > 150 ? `${job.ask.slice(0, 150)}…` : job.ask}”`)),
    demo && h('p', { class: 'files' }, 'In the folder:', demo.files.map((f) => h('a', { href: at(`/given/${demo.key}/${f}`), target: '_blank', rel: 'noopener' }, f))));
}

function workScene(at) {
  const pic = page.picture;
  const told = pic.answers.size;
  return [
    !told && heading(),
    h('h2', {}, at.state === 'trouble' ? 'It got stuck' : told ? 'It hasn’t got that far yet' : 'It’s having a look first'),
    at.state === 'trouble'
      ? h('div', { class: 'row' }, h('p', { class: 'why' }, at.trouble), page.source.canAct && h('button', { class: 'small-button', type: 'button', onclick: () => act(() => page.source.again(at.id)) }, 'Try again'))
      : h('ol', { class: 'log', id: 'log' }),
    told ? routeList() : null,
  ];
}

function askScene(life) {
  const pic = page.picture, src = page.source, q = life.question;
  const picked = pic.life(pic.answers.get(life.id))?.answer;
  const holding = life.hold > 0;
  const hunch = life.kids.map((k) => pic.life(k)).find((k) => k.guess.because);
  const fixed = !src.canAct || pic.real;
  const say = (text) => act(async () => { page.look = null; await src.answer(life.id, text); });
  const own = h('input', { 'data-keep': 'own-answer', 'aria-label': 'Another answer', placeholder: 'Something else', maxlength: 200, onkeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim()) say(e.target.value); } });
  return [
    pic.answers.size || page.look ? routeList() : heading(),
    h('div', {},
      h('div', { class: 'row' }, h('h2', {}, q.ask), page.state.voice && !src.recorded && h('button', { class: 'mic', type: 'button', 'aria-label': 'Hear the question', onclick: () => speak(life.id) }, art(SPEAKER))),
      h('p', { class: 'why' }, q.why),
      life.who && h('p', { class: 'why' }, `This one is for ${life.who}.`)),
    holding && !fixed && h('div', {},
      h('button', { class: 'sign-button', type: 'button', 'data-keep': 'later', onclick: () => act(() => src.later(life.id)) }, art(FORK), 'Ask me later'),
      h('p', { class: 'hunch' }, 'It will do them all. Or say nothing, and it starts on that in ', h('span', { class: 'timer', id: 'hold' }), ' s.')),
    h('div', { class: 'options' }, q.options.map((o) => h('button', { class: 'option', type: 'button', disabled: fixed, 'aria-pressed': String(o.label === picked), 'data-keep': `o-${o.label}`, onclick: () => say(o.label) }, h('b', {}, o.label), h('span', {}, o.means)))),
    !holding && !src.recorded && !fixed && !pic.returned && h('div', { class: 'ownanswer' }, own, h('button', { class: 'small-button', type: 'button', onclick: () => { if (own.value.trim()) say(own.value); } }, 'Say it')),
    !holding && hunch && h('p', { class: 'hunch' }, `Its guess is “${hunch.answer}”. ${hunch.guess.because}`),
    fixed && !pic.real && h('p', { class: 'notice' }, 'You’re watching somebody else’s job, so only they can answer.'),
    !holding && !fixed && !src.recorded && !pic.answers.size && breath(),
    page.look && h('p', {}, h('button', { class: 'plain-button', type: 'button', onclick: () => { page.look = null; draw(); } }, 'Back')),
    !page.look && h('p', { class: 'push hunch', id: 'progress' }),
  ];
}

/** Several answers in one go, by voice or typed. */
function breath() {
  const pic = page.picture, src = page.source;
  const way = [];
  for (let l = pic.life('L0'); l?.question; l = pic.order(l)[0]) way.push(l);
  if (way.length < 2) return null;
  const input = h('input', { 'data-keep': 'breath', id: 'breath', placeholder: way.map((l) => pic.order(l).at(-1).answer).join(', '), maxlength: 300, onkeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim()) act(() => src.say(e.target.value)); } });
  return h('div', { class: 'breath' },
    h('label', { for: 'breath' }, page.state.voice ? 'Or answer everything in one breath' : 'Or answer everything at once'),
    h('div', { class: 'ownanswer' }, page.state.voice && micButton(src), input, h('button', { class: 'small-button', type: 'button', onclick: () => { if (input.value.trim()) act(() => src.say(input.value)); } }, 'Say it')));
}

function routeList() {
  const pic = page.picture;
  const way = pic.way().filter((l) => pic.answers.has(l.id));
  if (!way.length) return null;
  return h('ol', { class: 'route' }, way.map((l) => {
    const kid = pic.life(pic.answers.get(l.id)), bet = pic.order(l)[0];
    const guessed = bet.guess.p < 0.55 ? null : h('small', { title: bet.guess.because }, bet === kid ? 'as it guessed' : 'a surprise');
    return h('li', { line: kid.color }, h('span', {}, h('b', {}, kid.answer), ' ', guessed), !pic.real && page.source.canAct && page.look !== l.id && h('button', { class: 'plain-button', type: 'button', 'aria-label': `Change “${kid.answer}”`, onclick: () => { page.look = l.id; page.wrong = ''; draw(); } }, 'Change'));
  }));
}

function doneScene() {
  const pic = page.picture, life = pic.life(pic.chosen), src = page.source;
  const [n, unit] = span(Math.abs(pic.lead));
  const early = pic.lead > 0;
  const long = Math.abs(pic.lead) > 20 * 3_600_000;
  const at = (t) => new Date(t).toLocaleString([], { ...(long ? { month: 'long', day: 'numeric' } : { second: '2-digit' }), hour: 'numeric', minute: '2-digit' });
  const visiting = page.view === 'home';
  return [
    visiting && early
      ? h('div', { class: 'hello won' }, h('div', {}, h('p', { class: 'count said' }, `${n} ${unit}`), h('p', {}, 'before you clicked, it was finished.')), BISCUIT, PAWS)
      : h('div', {}, h('p', { class: 'count' }, early ? n : clock(life.took)), h('p', {}, early ? `${unit} before you answered, it was finished.` : 'to finish it. You were quicker this time.')),
    !visiting && h('dl', { class: 'times' }, h('dt', {}, 'Finished'), h('dd', {}, at(life.finishedAt)), h('dt', {}, 'You answered'), h('dd', {}, at(pic.answeredAt))),
    !visiting && h('div', {}, h('h2', {}, life.done.title), h('p', { class: 'why' }, life.done.summary)),
    h('button', { class: 'sign-button', type: 'button', 'data-keep': 'open', onclick: () => view(life.id) }, life.done.page ? 'Open the page' : 'Open the plan'),
    routeList(),
    pic.real
      ? h('p', { class: 'notice' }, 'This one is real now', address(pic.real) ? [', and ', h('a', { href: address(pic.real), target: '_blank', rel: 'noopener' }, 'up on the web')] : '', '. The others are asleep.')
      : h('p', { class: 'hunch' }, visiting ? `It was done on ${at(life.finishedAt)}, and you chose it on ${at(pic.answeredAt)}. Change an answer: that version is done too.` : 'Changed your mind? Change an answer. That version is finished too.'),
    h('p', { class: 'push' }, h('button', { class: visiting ? 'small-button' : 'plain-button', type: 'button', onclick: visiting ? give : home }, visiting ? (HOME ? 'Try another job' : 'Now give it a job, live') : 'Give it another job')),
  ];
}

/** The parts that change every second, without building the panel again. */
function tick() {
  const pic = page.picture;
  if (!pic?.job) return;
  const hold = $('hold');
  if (hold) { const l = pic.open(); hold.textContent = String(Math.max(0, Math.ceil(((l?.hold ?? 0) - page.source.now()) / 1000))); }
  const log = $('log');
  if (log) {
    const at = pic.way().at(-1);
    const lines = at.steps.slice(-4).map((s) => s.text);
    const now = doing(at);
    if (lines.at(-1) !== now) lines.push(now);
    const next = lines.slice(-4);
    if (log.dataset.now !== next.join('|')) { log.dataset.now = next.join('|'); log.replaceChildren(...next.map((t) => h('li', {}, t))); }
  }
  const p = $('progress');
  if (p) {
    const n = pic.finished().length, all = pic.endings();
    p.textContent = pic.open()?.hold ? '' : n < all && !pic.settled ? `${n} of ${all} finished. Go and do something else. It doesn’t need you.` : `All ${n} finished. Answer whenever you like.`;
  }
}
setInterval(() => { if (!document.hidden) { tick(); drawMeter(); } }, 500);

// ---- under the map -----------------------------------------------------------------------------------------------------------

let metered = '';
function drawMeter() {
  const pic = page.picture, src = page.source;
  if (!pic?.job) { meter.hidden = true; return; }
  meter.hidden = false;
  const { computers, brain } = pic.job;
  const fake = computers !== 'sprites' || brain === 'a script';
  const run = src.recorded ? (src.i < src.log.length && src.speed > 1 && src.speed < 1000 && !src.late ? `Recording of ${new Date(pic.startedAt).toLocaleDateString([], { month: 'long', day: 'numeric' })}, played at ${Math.round(src.speed)}×` : `Recording of ${new Date(pic.startedAt).toLocaleDateString([], { month: 'long', day: 'numeric' })}`) : 'Live';
  const copies = [...pic.lives.values()].filter((l) => l.seat?.how === 'copied').map((l) => l.seat.ms).sort((a, b) => a - b);
  const mid = copies[copies.length >> 1];
  const g = page.state.guesses;
  const parts = [
    ['b', run],
    [null, clock((pic.settled && !pic.chosen ? Math.max(...[...pic.lives.values()].map((l) => l.finishedAt ?? l.askedAt ?? 0)) : pic.chosen ? pic.life(pic.chosen).finishedAt : src.late ? src.tape.real(src.played()) : src.now()) - pic.startedAt), ' on the clock'],
    [null, `${pic.computers()}`, ` computer${pic.computers() === 1 ? '' : 's'}`],
    copies.length ? [null, `${mid < 950 ? `${mid} ms` : `${(mid / 1000).toFixed(1)} s`}`, ' to copy one'] : null,
    brain === 'a script' ? null : [null, pic.usd < 0.01 ? `${(pic.usd * 100).toFixed(2)}¢` : `$${pic.usd.toFixed(2)}`, ` spent on ${brain}`],
    g.total >= 20 && brain !== 'a script' ? [null, `${g.right} of ${g.total}`, ' guesses right so far'] : null,
  ].filter(Boolean);
  const fakes = fake ? `Rehearsal: ${[computers !== 'sprites' && 'folders stand in for Sprites', brain === 'a script' && 'a script stands in for the model'].filter(Boolean).join(', ')}` : '';
  const key = JSON.stringify([parts, fakes, page.view]);
  if (key === metered) return;
  metered = key;
  meter.replaceChildren(...parts.map(([kind, a, b]) => (kind === 'b' ? h('b', {}, a) : h('span', {}, h('b', {}, a), b))), fakes ? h('span', { class: 'standin' }, fakes) : '');
}

// ---- the ends of the lines ---------------------------------------------------------------------------------------------------------

function card(el, life, pic) {
  const key = [life.state, life.done?.title, life.state === 'working' || life.state === 'waiting' ? doing(life) : '', life.trouble, pic.chosen === life.id].join('|');
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.dataset.line = life.color;
  const badge = h('span', { class: 'badge' }, LETTERS[life.color]);
  if (life.state === 'trouble') return el.replaceChildren(h('div', { class: 'stuck' }, badge, life.trouble, page.source.canAct && !page.source.recorded && h('button', { class: 'plain-button', type: 'button', onclick: () => act(() => page.source.again(life.id)) }, 'Try again')));
  if (!life.done) return el.replaceChildren(h('div', { class: 'version' }, badge, h('span', { class: 'plain' }, h('small', {}, life.state === 'asleep' ? 'Asleep. Pick its answer to wake it.' : doing(life)))));
  if (el.querySelector('button.version')) return; // already there: only its colours changed
  const text = h('span', { class: life.done.page ? '' : 'plain' }, life.done.page
    ? [h('b', { title: life.done.title }, 'Finished'), h('small', {}, `at ${clock(life.finishedAt - pic.startedAt)}`)]
    : [h('b', {}, life.done.title), h('small', {}, life.done.summary)]);
  el.replaceChildren(h('button', { class: 'version arrive', type: 'button', onclick: () => view(life.id) }, badge, life.done.page && thumb(pic.id, life), text));
}

const pageOf = (run, life) => at(`/life/${run}/${life.id}/${life.done.page}`);
const frame = (src, props) => { const f = h('iframe', { sandbox: '', referrerpolicy: 'no-referrer', ...props }); f.src = src; return f; };
const thumb = (run, life) => h('span', { class: 'thumb', 'aria-hidden': 'true' }, frame(pageOf(run, life), { tabindex: -1, title: '', loading: 'lazy', scrolling: 'no' }));

// ---- looking at a version closely ---------------------------------------------------------------------------------------------------

const viewer = h('dialog', { class: 'viewer', 'aria-label': 'One finished version', tabindex: -1 });
document.body.append(viewer);
viewer.addEventListener('click', (e) => { if (e.target === viewer) viewer.close(); });
viewer.addEventListener('close', () => { viewer.replaceChildren(); });
const closeViewer = () => { if (viewer.open) viewer.close(); };
const look = (id) => view(id);

function view(id) {
  const pic = page.picture, life = pic.life(id);
  if (!life?.done) return;
  const all = pic.finished().sort((a, b) => pic.row(a) - pic.row(b));
  const step = (by) => view(all[(all.findIndex((l) => l.id === id) + by + all.length) % all.length].id);
  viewer.onkeydown = (e) => { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); };
  const seat = life.seat, chosen = pic.chosen === id;
  const real = chosen && pic.real, live = real && address(pic.real);
  // A page that is up on the web speaks for itself. Anything else that was sent needs to be told.
  const show = life.done.page && (!real || pic.real.sent.every((s) => s.kind === 'publish'));
  const how = seat && { first: 'the first computer', stayed: 'carried on where the question was asked', copied: `copied in ${(seat.ms / 1000).toFixed(1)} s`, rewound: `rewound in ${(seat.ms / 1000).toFixed(1)} s` }[seat.how];
  viewer.replaceChildren(
    h('header', {},
      h('div', { class: 'tabs', role: 'group', 'aria-label': 'Every finished version' }, all.map((l) => h('button', { type: 'button', 'aria-pressed': String(l.id === id), 'aria-label': `Version ${LETTERS[l.color]}: ${l.done.title}`, title: l.path.join(', '), onclick: () => view(l.id) }, h('span', { class: 'badge', line: l.color }, LETTERS[l.color])))),
      h('button', { class: 'close', type: 'button', 'aria-label': 'Close', onclick: () => viewer.close() }, art('<svg viewBox="0 0 18 18"><path d="M3 3l12 12M15 3L3 15"/></svg>')),
      h('div', { class: 'what' }, h('h2', {}, life.done.title), h('p', { class: 'path' }, life.path.join(', ')))),
    h('div', { class: 'work', line: life.color, tabindex: show ? null : 0 }, show ? frame(pageOf(pic.id, life), { title: life.done.title }) : plan(life, real)),
    h('footer', {},
      h('span', {}, `Finished at ${clock(life.finishedAt - pic.startedAt)}`, chosen && pic.lead > 0 && `, ${span(pic.lead).join(' ')} before you answered`),
      seat && h('span', {}, `On ${seat.computer}, ${how}`),
      seat?.url && !HOME && !pic.returned && (seat.url.startsWith('https:') || !page.source.recorded) && h('a', { href: seat.url, target: '_blank', rel: 'noopener' }, 'Visit it there'),
      life.filed && life.filed.startsWith('https://github.com/') && h('a', { href: life.filed, target: '_blank', rel: 'noopener' }, 'Its branch on GitHub'),
      life.box && (page.state.box ? h('a', { href: page.state.box, target: '_blank', rel: 'noopener', title: life.box }, 'Its folder in Box') : h('span', { title: life.box }, 'Filed in Box')),
      live && h('a', { class: 'small-button', href: live, target: '_blank', rel: 'noopener' }, 'It’s real. See it on the web'),
      page.source.canAct && !pic.real && (chosen
        ? h('button', { class: 'small-button', type: 'button', onclick: () => act(() => page.source.real()) }, 'Make it real')
        : h('button', { class: 'small-button', type: 'button', onclick: () => act(async () => { viewer.close(); page.seen.add(id); await goTo(life); }) }, 'Take this one instead'))));
  if (!viewer.open) {
    const from = map.ends.querySelector(`[data-life="${id}"]`)?.getBoundingClientRect();
    viewer.showModal();
    viewer.focus();
    if (from) {
      const to = viewer.getBoundingClientRect();
      const part = (v, of) => `${Math.max(0, Math.min(100, (v / of) * 100)).toFixed(1)}%`;
      viewer.style.setProperty('--from-l', part(from.left - to.left, to.width));
      viewer.style.setProperty('--from-t', part(from.top - to.top, to.height));
      viewer.style.setProperty('--from-r', part(to.right - from.right, to.width));
      viewer.style.setProperty('--from-b', part(to.bottom - from.bottom, to.height));
    }
  }
}

/** Where a version that was made real went up, if it did. */
const address = (real) => real.sent.map((s) => s.note.match(/https?:\/\/\S+/)?.[0]).find(Boolean);

/** Give whatever answers lead to this version. */
async function goTo(life) {
  const pic = page.picture;
  const way = [];
  for (let l = life; l.from; l = pic.life(l.from)) way.unshift(l);
  for (const l of way) if (pic.answers.get(l.from) !== l.id) await page.source.answer(l.from, l.answer);
}

function plan(life, real) {
  const { done } = life;
  const sent = real ? page.picture.real.sent : null;
  const held = sent && sent.length > life.held.length ? sent : life.held; // what it did may be more than it wrote down
  return h('div', { class: 'plan' },
    h('p', {}, done.summary),
    done.sections.map((s) => h('section', {}, h('h3', {}, s.heading), h('dl', { class: s.kind }, s.rows.map((r) => h('div', { class: /^(in all|total)/i.test(r.a) ? 'total' : null }, h('dt', {}, r.a), h('dd', {}, r.b)))))),
    held.length ? h('section', { class: 'held' }, h('h3', {}, sent ? 'What happened' : 'Written, not sent'), h('ul', { class: 'held' }, held.map((x, i) => {
      const s = sent?.[i];
      const link = s?.note.match(/https?:\/\/\S+/)?.[0];
      const title = { message: s?.ok ? 'Sent to' : 'A message to', booking: 'A booking with', purchase: 'An order from', publish: s?.ok ? 'Published for' : 'To publish at' }[x.kind];
      return h('li', {}, h('b', {}, `${title} ${x.to}`), x.text && h('p', {}, x.text),
        s && h('em', {}, link ? [s.note.replace(link, ''), h('a', { href: link, target: '_blank', rel: 'noopener' }, link)] : s.note));
    }))) : null);
}

// ---- talking and listening ---------------------------------------------------------------------------------------------------------

export function speak(life) {
  const a = new Audio(HOME ? `runs/${page.source.id}/${life}.mp3` : `/api/runs/${page.source.id}/speak?life=${life}`);
  a.play().catch(() => { page.wrong = 'It couldn’t speak just now. The question is written above.'; draw(); });
}

export function micButton(src) {
  let rec = null;
  const b = h('button', { class: 'mic', type: 'button', 'aria-pressed': 'false', 'aria-label': 'Speak your answers' }, art(MIC));
  b.addEventListener('click', async () => {
    if (rec) return rec.stop();
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { page.wrong = 'It can’t hear you without the microphone. You can type instead.'; return draw(); }
    const parts = [];
    rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => parts.push(e.data);
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      b.setAttribute('aria-pressed', 'false');
      const audio = new Blob(parts, { type: rec.mimeType });
      rec = null;
      act(async () => { const r = await src.say(audio); if (!r.heard.length) throw new Error(`I heard “${r.text}”, and couldn’t tell which answer that was.`); });
    };
    rec.start();
    b.setAttribute('aria-pressed', 'true');
    setTimeout(() => rec?.stop(), 20_000);
  });
  return b;
}

// ---- the other prize -----------------------------------------------------------------------------------------------------------------

$('sweater').addEventListener('click', (e) => {
  const on = document.documentElement.classList.toggle('sweater');
  e.target.setAttribute('aria-pressed', String(on));
  e.target.textContent = on ? 'Take the sweater off' : 'Put this page in an ugly sweater';
  map.place(true);
});

// He looks at whichever answer you are about to give.
$('panel').addEventListener('pointerover', (e) => {
  const o = e.target.closest?.('.bubble .option');
  BISCUIT.dataset.look = o ? (o.nextElementSibling ? 'left' : 'right') : '';
});
