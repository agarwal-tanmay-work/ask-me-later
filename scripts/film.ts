// Films the demo video: the real page, playing back a real run, one frame at a time.
//
//   node scripts/film.ts http://localhost:8080 demo.mp4
//   node scripts/film.ts https://aml-hub-xxxx.sprites.app demo.mp4 --job bakery
//
// Nothing on screen is drawn for the film except the black sign at the top, the pointer and the last card. The page
// gets a clock that only moves when it is told to, so every frame is caught however long it takes, and the sound is
// made from the moments things really happened. If the run was a rehearsal, the page says so and so does the film.
//
// Needs ffmpeg, and Playwright with a Chromium. They aren't dependencies of the project, because only this uses them:
// say where Playwright is with PLAYWRIGHT=/path/to/playwright-core if Node can't find it.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: o, positionals: [url = 'http://localhost:8080', to = 'demo.mp4'] } = parseArgs({
  allowPositionals: true, options: { job: { type: 'string', default: 'bakery' }, fps: { type: 'string', default: '30' }, stills: { type: 'string' }, silent: { type: 'boolean', default: false } },
});
const FPS = Number(o.fps), W = 1500, H = 844, SCALE = 1.28; // 1920 by 1080
/** Which option to pick at each question. A real model asks its own questions, so this can't go by their names. */
const PICK = [0, 0, 1];
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const count = (n: number, what: string) => `${WORDS[n] ?? n} ${what}${n === 1 ? '' : 's'}`;
const Up = (t: string) => t[0]!.toUpperCase() + t.slice(1);

const from = process.env.PLAYWRIGHT;
const { chromium } = (await import(from ? pathToFileURL(`${from}/index.mjs`).href : 'playwright-core')) as { chromium: any };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE, bypassCSP: true });
const cdp = await page.context().newCDPSession(page);
page.on('pageerror', (e: Error) => console.error('page:', e.message));

// ---- a clock that waits for us -----------------------------------------------------------------------------------------

await page.addInitScript(() => {
  const w = window as any, began = Date.now();
  let now = 0, ids = 0;
  const timers = new Map<number, { at: number; every: number; f: () => void }>(), frames = new Map<number, (t: number) => void>();
  const Real = Date;
  w.Date = class extends Real { constructor(...a: any[]) { super(...((a.length ? a : [began + now]) as [])); } static override now() { return began + now; } };
  Object.defineProperty(performance, 'now', { value: () => now });
  const timer = (every: boolean) => (f: any, ms = 0, ...a: any[]) => { timers.set(++ids, { at: now + Math.max(0, ms), every: every ? Math.max(4, ms) : 0, f: () => f(...a) }); return ids; };
  w.setTimeout = timer(false); w.setInterval = timer(true);
  w.clearTimeout = w.clearInterval = (id: number) => { timers.delete(id); };
  w.requestAnimationFrame = (f: any) => { frames.set(++ids, f); return ids; };
  w.cancelAnimationFrame = (id: number) => { frames.delete(id); };
  w.step = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, t] = next;
      now = Math.max(now, t.at);
      if (t.every) t.at = now + t.every; else timers.delete(id);
      t.f();
    }
    now = end;
    const due = [...frames.values()];
    frames.clear();
    for (const f of due) f(now);
    // Anything CSS is moving follows the same clock.
    for (const a of document.getAnimations() as any[]) {
      if (a.zero === undefined) { a.pause(); a.zero = now - ms; }
      const at = now - a.zero, last = a.effect?.getComputedTiming().endTime ?? 0;
      if (at >= last) a.finish(); else a.currentTime = at;
    }
  };
});

// ---- the sign, the pointer, the camera ------------------------------------------------------------------------------------

await page.goto(url, { waitUntil: 'networkidle' });
// What is on the tape, so that the film can say how many and knows what to wait for.
const { recordings } = await (await fetch(new URL('/api/state', url))).json() as { recordings: Record<string, { id: string }> };
const { log } = await (await fetch(new URL(`/api/runs/${recordings[o.job]!.id}/log`, url))).json() as { log: { type: string; life?: string; from?: string | null }[] };
const asked = log.filter((e) => e.type === 'asked').length, finished = log.filter((e) => e.type === 'finished').length;
const depth = (life?: string | null): number => { const l = log.find((e) => e.type === 'life' && e.life === life); return l?.from ? 1 + depth(l.from) : 0; };
const deep = Math.max(...log.filter((e) => e.type === 'finished').map((e) => depth(e.life)));
await page.evaluate(({ job, W }: { job: string; W: number }) => {
  const w = window as any;
  const css = new CSSStyleSheet();
  css.replaceSync(`
    html { scroll-behavior: auto; overflow: hidden; background: var(--ground); }
    body { transform-origin: 0 0; padding-top: 112px; height: 844px; overflow: hidden; }
    .bar, .skip, .how, .sprites, .crew, .fair, .foot, .status { display: none !important; }
    .trip { min-height: 678px; }
    .film { position: fixed; border: 0; padding: 0; margin: 0; background: none; overflow: visible; color: #fff; pointer-events: none; }
    #sign { inset: 0 0 auto 0; width: 100%; height: 112px; background: #10131a; display: flex; align-items: center; padding: 0 46px; font: 400 47px/1 var(--sign); white-space: nowrap; }
    #sign span { transition: opacity .22s, transform .35s var(--soft); }
    #sign.out span { opacity: 0; transform: translateY(14px); }
    #sign em { margin-left: auto; font: 700 25px/1 var(--text); color: var(--c); transition: opacity .22s; }
    #sign.out em { opacity: 0; }
    .viewer { inset: 126px 0 auto !important; margin: 0 auto !important; height: 704px !important; max-height: none !important; }
    #hand { inset: 0 auto auto 0; width: 40px; height: 40px; }
    #hand svg { width: 40px; height: 40px; filter: drop-shadow(0 2px 3px #0005); }
    #hand i { position: absolute; left: -16px; top: -18px; width: 44px; height: 44px; border-radius: 50%; border: 4px solid var(--c); opacity: 0; }
    #card { inset: 0; width: 100%; height: 100%; background: var(--ground); color: var(--ink); display: grid; align-content: center; justify-items: start; padding: 0 110px; transition: opacity .5s; }
    #card.out { opacity: 0; }
    #card h1 { font-size: 92px; line-height: 1.04; max-width: 1180px; letter-spacing: -.012em; }
    #card p { font-size: 34px; line-height: 1.35; margin-top: 34px; max-width: 1080px; color: var(--ink-2); }
    #card .logo { font-size: 44px; margin-bottom: 44px; } #card .logo svg { width: 78px; height: 60px; }
    #card small { display: inline-block; margin-top: 40px; font: 700 23px/1.2 var(--text); background: var(--c); color: var(--ink); padding: 12px 18px; border-radius: 6px; }
  `);
  document.adoptedStyleSheets = [css];
  const layer = (id: string, html: string) => {
    const el = Object.assign(document.createElement('div'), { id, className: 'film', innerHTML: html });
    el.setAttribute('popover', 'manual');
    document.body.append(el);
    el.showPopover();
    return el;
  };
  const sign = layer('sign', '<span></span><em></em>'), hand = layer('hand', '<i></i><svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.600-4.300 2.900 6.500 3-1.300-2.900-6.400H19z" fill="#10131a" stroke="#fff" stroke-width="1.600" stroke-linejoin="round"/></svg>');
  const cam = { x: 0, y: 0, z: 1 }, at = { x: W * 0.62, y: 900 };
  const ease = (k: number) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);
  const glide = (o: any, goal: any, ms: number, draw: () => void) => {
    const start = { ...o }, t0 = performance.now();
    const go = () => { const k = Math.min(1, (performance.now() - t0) / ms); for (const p in goal) o[p] = start[p] + (goal[p] - start[p]) * ease(k); draw(); if (k < 1) requestAnimationFrame(go); };
    requestAnimationFrame(go);
  };
  const drawHand = () => { hand.style.transform = `translate(${at.x}px, ${at.y}px)`; };
  drawHand();
  Object.assign(w, {
    /** Put words on the sign, and at its end which part of Sprites is doing it. */
    say(text: string, how = '') {
      const [s, e] = sign.children as unknown as [Element, Element];
      const put = () => { s.textContent = text; e.textContent = how; };
      if (!s.textContent) return put();
      sign.classList.add('out');
      setTimeout(() => { put(); sign.classList.remove('out'); }, 230);
    },
    /** Look at one part of the page. Everything stays below the sign. */
    look(x: number, y: number, z: number, ms = 900) { glide(cam, { x, y, z }, ms, () => { document.body.style.transform = `translate(${-cam.x * cam.z}px, ${112 - (cam.y + 112) * cam.z}px) scale(${cam.z})`; }); },
    find: (sel: string, text = '') => [...document.querySelectorAll(sel)].find((e) => e.textContent!.includes(text)),
    move(sel: string, text = '', ms = 700) { const r = w.find(sel, text)!.getBoundingClientRect(); glide(at, { x: r.left + Math.min(r.width * 0.55, 210), y: r.top + r.height * 0.6 }, ms, drawHand); },
    press(sel: string, text = '') {
      hand.querySelector('i')!.animate([{ opacity: 1, transform: 'scale(.3)' }, { opacity: 0, transform: 'scale(1.25)' }], { duration: 420, easing: 'ease-out' });
      w.find(sel, text)!.click();
    },
    away(ms = 700) { glide(at, { x: W * 0.62, y: 900 }, ms, drawHand); },
    raise() { for (const el of [sign, hand]) { el.hidePopover(); el.showPopover(); } }, // above a dialog that has just opened
    card(html: string) { const c = layer('card', html); c.classList.add('out'); setTimeout(() => c.classList.remove('out'), 30); return c; },
    uncard() { const c = document.getElementById('card')!; c.classList.add('out'); setTimeout(() => c.remove(), 520); },
  });
  const pick = document.querySelector<HTMLInputElement>(`input[name=job][value=${job}]`)!;
  if (!pick.checked) pick.click();
}, { job: o.job, W });

// ---- rolling ------------------------------------------------------------------------------------------------------------------

type Note = { at: number; what: 'click' | 'ask' | 'copy' | 'finish' | 'chosen' | 'card' };
const notes: Note[] = [];
let shot = 0;
const video = to.replace(/\.\w+$/, '.silent.mp4');
const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', video], { stdio: ['pipe', 'inherit', 'inherit'] });
const note = (what: Note['what']) => notes.push({ at: shot / FPS, what });
const js = (f: string) => page.evaluate(`(()=>{${f}})()`);

/** The clock on the page is stopped, but the network isn't. Give whatever was just asked for time to arrive. */
const settle = async () => {
  await new Promise((r) => setTimeout(r, 250));
  await Promise.all(page.frames().map((f: any) => f.waitForLoadState('load', { timeout: 4000 }).catch(() => {})));
};
const took = { step: 0, wait: 0, shoot: 0 };
let seen = { asked: 0, copied: 0, finished: 0, frames: 0 };
async function frame() {
  const a = performance.now();
  const s = (await page.evaluate(`(()=>{ step(${1000 / FPS}); const q=(x)=>document.querySelectorAll(x).length; return { asked: q('#map .stop'), copied: q('#map .train.on'), finished: q('#map button.version'), frames: q('iframe') }; })()`)) as typeof seen;
  const b = performance.now();
  if (s.asked > seen.asked) { note('ask'); if (s.asked > 1 || seen.asked === 0) note('copy'); }
  for (let i = seen.finished; i < s.finished; i++) note('finish');
  if (s.frames !== seen.frames) await settle(); // the little pages load in their own time
  seen = s;
  const c = performance.now();
  const jpg = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 95, optimizeForSpeed: true })).data, 'base64');
  if (o.stills && shot % (FPS * 2) === 0) writeFileSync(`${o.stills}/${String(shot / FPS).padStart(3, '0')}.jpg`, jpg);
  if (!ff.stdin.write(jpg)) await once(ff.stdin, 'drain');
  took.step += b - a; took.wait += c - b; took.shoot += performance.now() - c;
  shot++;
}
const roll = async (seconds: number) => { for (let i = 0; i < Math.round(seconds * FPS); i++) await frame(); };
/** Keep rolling until something is true on the page. */
const until = async (test: string, most = 30) => { for (let i = 0; i < most * FPS; i++) { if (await page.evaluate(`Boolean(${test})`)) return; await frame(); } throw new Error(`it never came to: ${test}`); };
const click = async (sel: string, text = '') => { await js(`move(${JSON.stringify(sel)}, ${JSON.stringify(text)})`); await roll(0.85); note('click'); await js(`press(${JSON.stringify(sel)}, ${JSON.stringify(text)})`); await settle(); };
const say = (text: string, how = '') => js(`say(${JSON.stringify(text)}, ${JSON.stringify(how)})`);
const look = (x: number, y: number, z: number, ms = 1000) => js(`look(${x},${y},${z},${ms})`);
const LOGO = '<div class="logo"><svg viewBox="0 0 34 26"><path class="l1" d="M2 11.500h8.500q2 0 3.400-1.400l3.700-3.700Q19 5 21 5h11"/><path class="l2" d="M2 14.500h8.500q2 0 3.400 1.400l3.700 3.700Q19 21 21 21h11"/><rect x="5.500" y="7.500" width="8" height="11" rx="4"/></svg><span>Ask Me Later</span></div>';

const began = Date.now();
await js(`card(${JSON.stringify(`${LOGO}<h1>You leave an agent working overnight.</h1><p>In the morning it has been waiting since five past eleven, because it had a question.</p>`)})`);
note('card');
await roll(4.4);
await js('uncard()');
await say('Give it a job, and leave it alone');
await roll(1);
await click('button', 'Or answer the one');
await js('away()');
await look(0, 0, 1.28);
await until(`document.querySelector('#panel .options')`);
await say('It has a question for you. It doesn’t wait', 'checkpoint');
await roll(2.6);
await look(330, 150, 1.4, 1300);
await say('It copies its whole computer, once per answer', 'fork');
await until(`document.querySelectorAll('#map .stop').length >= ${Math.min(3, asked)}`);
await look(0, 0, 1, 1200);
await say('Each copy is told something different, and carries on', 'fork, fork, fork');
await until(`document.querySelectorAll('#map .stop').length >= ${asked}`);
await roll(0.6);
await say(Up(`${count(deep, 'question')}, ${count(finished, 'finished version')}`));
await until(`document.querySelectorAll('#map button.version').length >= ${finished}`);
await roll(1.8);
await say('Now answer. Tonight, or next week');
await look(0, 40, 1.28, 900);
await roll(0.4);
for (let i = 0; i < deep && (await page.evaluate(`Boolean(document.querySelector('button.option'))`)); i++) {
  const labels = (await page.evaluate(`[...document.querySelectorAll('button.option b')].map((b) => b.textContent)`)) as string[];
  await click('button.option', labels[Math.min(PICK[i] ?? 0, labels.length - 1)]);
  await roll(0.35);
}
await js('away()');
note('chosen');
await say('Yours was finished before you answered');
await look(0, 0, 1.5, 900);
await roll(2.7);
await look(0, 0, 1, 500);
await until(`document.querySelector('dialog[open]')`);
await js('raise()');
await roll(2.2);
await say(`The other ${WORDS[finished - 1] ?? finished - 1} ${finished === 2 ? 'is' : 'are'} finished as well`, 'asleep until you want them');
const tabs = (await page.evaluate(`document.querySelectorAll('.viewer .tabs button').length`)) as number;
for (let i = 0; i < tabs; i++) {
  note('click');
  await js(`document.querySelectorAll('.viewer .tabs button')[${(i + 2) % tabs}].click()`);
  await roll(i < tabs - 1 ? 0.62 : 0.8);
}
await say('Nothing is sent until you make one of them real');
await roll(0.5);
await click('.viewer button', 'Make it real');
await js('away()');
await roll(2.4);
const pretend = (await page.evaluate(`document.querySelector('.standin')?.textContent ?? ''`)) as string;
const live = /^https:/.test(url) ? new URL(url).host : '';
await js(`card(${JSON.stringify(`${LOGO}<h1>When you come to a fork in the road, take it.</h1><p>Every copy is a whole computer: a Fly.io Sprite, checkpointed at the question, forked once per answer, and sealed off from the internet.</p>${live ? `<p><b>${live}</b></p>` : ''}${pretend ? `<small>Filmed in rehearsal. ${pretend.replace(/^Rehearsal: f/, 'F')}.</small>` : ''}`)})`);
note('card');
await roll(5.2);
ff.stdin.end();
await once(ff, 'close');
await browser.close();
console.log(`${shot} frames, ${(shot / FPS).toFixed(1)} s of film, in ${Math.round((Date.now() - began) / 1000)} s (${Object.entries(took).map(([k, v]) => `${k} ${Math.round(v / shot)} ms`).join(', ')} each)`);

// ---- the sound ---------------------------------------------------------------------------------------------------------------

if (!o.silent) {
  const RATE = 48_000, len = Math.ceil((shot / FPS) * RATE), left = new Float32Array(len), right = new Float32Array(len);
  /** A small bell: a few harmonics that die away at different speeds. */
  const bell = (at: number, hz: number, loud: number, side = 0, life = 1.6) => {
    const start = Math.floor(at * RATE), n = Math.min(len - start, Math.floor(life * 2.2 * RATE));
    for (let i = 0; i < n; i++) {
      const t = i / RATE, on = Math.min(1, t / 0.004);
      const v = on * loud * (Math.sin(2 * Math.PI * hz * t) * Math.exp(-t * 3.2 / life) + 0.35 * Math.sin(2 * Math.PI * hz * 2.76 * t) * Math.exp(-t * 7 / life) + 0.16 * Math.sin(2 * Math.PI * hz * 5.4 * t) * Math.exp(-t * 14 / life));
      left[start + i]! += v * (1 - Math.max(0, side)); right[start + i]! += v * (1 + Math.min(0, side));
    }
  };
  const tick = (at: number) => { const start = Math.floor(at * RATE); let last = 0; for (let i = 0; i < 1600 && start + i < len; i++) { last = 0.6 * last + 0.4 * (Math.random() * 2 - 1); const v = last * 0.22 * Math.exp(-i / 240); left[start + i]! += v; right[start + i]! += v; } };
  /** A quiet chord underneath, changing every four seconds. */
  const chords = [[130.81, 196, 293.66], [110, 164.81, 261.63], [87.31, 174.61, 261.63], [98, 146.83, 246.94]];
  for (let c = 0; c * 4 < shot / FPS; c++) for (const hz of chords[c % 4]!) {
    const start = c * 4 * RATE, n = Math.min(len - start, 5.2 * RATE);
    for (let i = 0; i < n; i++) { const t = i / RATE, env = Math.min(1, t / 1.4) * Math.min(1, (5.2 - t) / 1.6); const v = 0.026 * env * (Math.sin(2 * Math.PI * hz * t) + 0.5 * Math.sin(2 * Math.PI * hz * 1.003 * t)); left[start + i]! += v; right[start + i]! += v * 0.94; }
  }
  const scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];
  let done = 0, free = 0;
  for (const { at, what } of notes) {
    if (what === 'click') tick(at);
    if (what === 'ask') { bell(at, 392, 0.13); bell(at + 0.16, 523.25, 0.13); }
    if (what === 'copy') { bell(at + 0.5, 659.25, 0.05, -0.5, 0.7); bell(at + 0.62, 783.99, 0.05, 0.5, 0.7); }
    // Two that finish in the same moment are played one after the other, so that eight can be counted.
    if (what === 'finish') { const t = Math.max(at, free); free = t + 0.11; bell(t, scale[done % 8]!, 0.12, (done % 8) / 5 - 0.7); done++; }
    if (what === 'chosen') for (const [i, hz] of [523.25, 659.25, 783.99, 1046.5].entries()) bell(at + i * 0.07, hz, 0.12, 0, 2.4);
    if (what === 'card') for (const [i, hz] of [261.63, 392, 587.33].entries()) bell(at + 0.1 + i * 0.12, hz, 0.1, 0, 2.6);
  }
  const wav = Buffer.alloc(44 + len * 4), fade = 1.2 * RATE;
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + len * 4, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(len * 4, 40);
  for (let i = 0; i < len; i++) for (const [c, ch] of [left, right].entries()) wav.writeInt16LE(Math.round(Math.tanh(ch[i]! * Math.min(1, (len - i) / fade)) * 32_000), 44 + i * 4 + c * 2);
  const sound = to.replace(/\.\w+$/, '.wav');
  writeFileSync(sound, wav);
  const mix = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-i', sound, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', to], { stdio: 'inherit' });
  await once(mix, 'close');
  rmSync(sound); rmSync(video);
}
console.log(to);
