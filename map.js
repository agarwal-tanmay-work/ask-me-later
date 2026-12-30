// The map. Each computer is a line, each question is an interchange, and each finished version is a terminus.
//
// Everything that moves is eased towards where it should be, once per frame, and the frames stop when it gets
// there. Nothing here knows about the network or the panel: it is given a picture and draws it.

import { BEND, LEAD, route } from './route.js';

const SVG = 'http://www.w3.org/2000/svg';
const CALM = matchMedia('(prefers-reduced-motion: reduce)');

const APART = 9; // between two lines leaving the same station

export const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const s = (tag, attrs = {}) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

export class TransitMap {
  /** `card` fills in a terminus, `onLife` is called when somebody picks one, `onStation` when they pick a question. */
  constructor(root, { card, onLife, onStation }) {
    this.root = root;
    this.hooks = { card, onLife, onStation };
    this.svg = s('svg', { class: 'tracks', 'aria-hidden': 'true' });
    this.g = Object.fromEntries(['planned', 'lines', 'stops', 'trains'].map((n) => [n, this.svg.appendChild(s('g', { class: n }))]));
    this.signs = Object.assign(document.createElement('div'), { className: 'signs' });
    this.ends = Object.assign(document.createElement('ol'), { className: 'ends' });
    this.ends.setAttribute('aria-label', 'Finished versions');
    root.append(this.svg, this.signs, this.ends);
    this.parts = new Map();
    this.picture = null;
    this.last = 0;
    this.sizer = new ResizeObserver(() => { this.measure(); this.place(true); });
    this.sizer.observe(root);
    this.measure();
  }

  measure() {
    this.w = this.root.clientWidth;
    this.h = this.root.clientHeight;
    this.upright = this.w < 620;
    this.root.classList.toggle('upright', this.upright);
  }

  show(picture) {
    if (this.picture?.id !== picture?.id || this.picture !== picture) {
      for (const p of this.parts.values()) this.drop(p);
      this.parts.clear();
    }
    this.picture = picture;
    this.place(false);
  }

  drop(p) {
    for (const k of ['planned', 'line', 'hollow', 'stop', 'end', 'train', 'sign', 'caption', 'item']) p[k]?.remove();
  }

  // ---- where everything goes ---------------------------------------------------------------------------------------

  /** Along the direction of travel, how far to each question and to the end. */
  stops() {
    if (this.upright) {
      const from = 92, to = this.trackEnd = 404;
      return ({ 1: [0, 1], 2: [0, 0.5, 1] }[this.picture.questions] ?? [0, 0.36, 0.68, 1]).map((k) => from + (to - from) * k);
    }
    const side = Math.max(236, Math.min(348, this.w * 0.35));
    const from = 30, to = this.w - side - 26;
    this.trackEnd = to;
    return ({ 1: [0.42, 1], 2: [0.3, 0.68, 1] }[this.picture.questions] ?? [0.25, 0.54, 0.79, 1]).map((k) => from + (to - from) * k);
  }

  spot(life, stops) {
    const pic = this.picture;
    const rows = pic.endings();
    const mid = pic.row(life) + pic.weight(life) / 2;
    const depth = life.path.length;
    const last = life.done || life.state === 'trouble' || depth >= pic.questions;
    const along = last ? stops.at(-1) : stops[depth];
    if (this.upright) {
      const pad = 26, w = this.w - pad * 2;
      return { x: pad + (w * mid) / rows, y: along, last };
    }
    const top = 48, room = this.h - top - 10;
    return { x: along, y: top + (room * mid) / rows, last };
  }

  place(jump) {
    const pic = this.picture;
    if (!pic?.job || !this.w) return;
    const stops = this.stops();
    this.svg.setAttribute('viewBox', `0 0 ${this.w} ${this.upright ? this.trackEnd + 40 : this.h}`);
    this.root.style.setProperty('--end', `${this.trackEnd}px`);
    this.columns(stops);

    for (const life of pic.lives.values()) {
      let p = this.parts.get(life.id);
      const fresh = !p;
      if (!p) this.parts.set(life.id, (p = this.make(life)));
      const spot = this.spot(life, stops);
      p.goal = spot;
      if (fresh || jump || CALM.matches) p.at = { x: spot.x, y: spot.y };
      if (fresh && !jump) { // a new line sets out from the station it was born at
        const from = this.parts.get(life.from)?.at;
        if (from && !this.upright) p.at = { x: spot.x, y: spot.y };
      }
      this.dress(life, p, spot);
    }
    this.order();
    this.wake();
  }

  /** The headings over each stretch, so the map can be read before anything has happened. */
  columns(stops) {
    if (this.upright) { this.heads?.remove(); this.heads = null; return; }
    if (this.heads?.children.length !== stops.length + 1) {
      this.heads?.remove();
      this.heads = Object.assign(document.createElement('div'), { className: 'heads' });
      this.heads.setAttribute('aria-hidden', 'true');
      for (const t of ['Before it asks', ...stops.slice(1).map((_, i) => `After question ${i + 1}`), 'Finished']) this.heads.append(Object.assign(document.createElement('span'), { textContent: t }));
      this.root.prepend(this.heads);
    }
    const edges = [0, ...stops, this.w];
    [...this.heads.children].forEach((el, i) => { if (i && i < stops.length) el.textContent = edges[i + 1] - edges[i] < 132 ? `After Q${i}` : `After question ${i}`; el.style.left = `${edges[i]}px`; el.style.width = `${edges[i + 1] - edges[i]}px`; });
  }

  // ---- making and dressing the parts ----------------------------------------------------------------------------------

  make(life) {
    const p = { at: { x: 0, y: 0 }, goal: null, done: 0, want: 0, key: '' };
    p.planned = this.g.planned.appendChild(s('path'));
    p.line = this.g.lines.appendChild(s('path', { pathLength: 1 }));
    p.hollow = this.g.lines.appendChild(s('path', { class: 'hollow', pathLength: 1 }));
    p.train = this.g.trains.appendChild(s('g', { class: 'train' }));
    p.train.append(s('rect', { x: -15, y: -7.5, width: 30, height: 15, rx: 5 }), s('rect', { class: 'glass', x: -10, y: -3.5, width: 6, height: 7, rx: 1.5 }), s('rect', { class: 'glass', x: -1.5, y: -3.5, width: 6, height: 7, rx: 1.5 }), s('rect', { class: 'glass', x: 7, y: -3.5, width: 4.5, height: 7, rx: 1.5 }));
    // Each line is named after the answer it was given. The first one hasn't been given any, so it carries the job.
    p.sign = this.signs.appendChild(Object.assign(document.createElement('span'), { className: 'sign', textContent: life.answer ?? this.picture.job.title }));
    p.caption = this.signs.appendChild(Object.assign(document.createElement('span'), { className: 'caption' }));
    return p;
  }

  dress(life, p, spot) {
    const pic = this.picture;
    const chosen = pic.chosen !== null && pic.onWay(life) && (pic.answers.get(life.from) === life.id || !life.from);
    const left = pic.answers.size > 0 && !pic.onWay(life);
    const off = left || life.state === 'asleep';
    for (const el of [p.planned, p.line, p.hollow]) el.dataset.line = life.color;
    const cls = `${chosen ? 'chosen' : ''} ${off ? 'off' : ''}`.trim();
    p.line.setAttribute('class', `line ${cls}`);
    p.hollow.setAttribute('class', `hollow ${cls}`);
    p.planned.setAttribute('class', `track ${life.state === 'waiting' ? 'waiting' : ''} ${cls}`);
    p.sign.className = `sign ${cls}`;

    // How far along it is. Nobody knows how many steps are left, so each one covers part of what remains.
    const steps = life.steps.length + (life.nudge ?? 0);
    p.want = life.state === 'waiting' && !life.seat ? 0 : life.question || life.done || life.state === 'trouble' ? 1 : Math.min(0.92, 0.07 + 0.93 * (1 - 0.7 ** steps));
    const moving = life.state === 'working';
    p.train.classList.toggle('on', moving);

    // Up to the last stretch, what it is doing is written under its line. On the last stretch it goes in the terminus.
    const text = life.state === 'working' && !spot.last ? doing(life) : '';
    if (p.caption.textContent !== text) p.caption.textContent = text;

    // The question, once there is one.
    if (life.question && !p.stop) {
      p.stop = this.g.stops.appendChild(s('rect', { class: 'stop', rx: 11 }));
      p.ask = this.signs.appendChild(Object.assign(document.createElement('button'), { className: 'station', type: 'button' }));
      p.ask.addEventListener('click', () => this.hooks.onStation(life.id));
      p.ask.setAttribute('aria-label', `Question: ${life.question.ask}`);
      p.ask.append(Object.assign(document.createElement('span'), { textContent: life.question.ask, ariaHidden: 'true' }));
    }
    if (p.stop) {
      const n = Math.max(2, life.kids.length);
      const long = 22 + (n - 1) * APART, wide = 22;
      p.size = this.upright ? [long, wide] : [wide, long];
      const now = pic.open()?.id === life.id;
      p.stop.setAttribute('class', `stop ${left ? 'off' : ''} ${now ? 'now' : ''}`);
      p.ask.classList.toggle('off', left);
    }

    // The end of the line.
    const ending = spot.last && !life.kids.length;
    if (ending && !p.end) p.end = this.g.stops.appendChild(s('rect', { class: 'end', rx: 2 }));
    if (p.end) { p.end.dataset.line = life.color; p.end.setAttribute('class', `end ${cls} ${life.done ? 'open' : ''}`); }
    if (ending && !p.item) {
      p.item = Object.assign(document.createElement('li'), { className: 'ending' });
      p.item.dataset.life = life.id;
    }
    if (p.item) {
      p.item.classList.toggle('chosen', chosen);
      p.item.classList.toggle('off', off);
      this.hooks.card(p.item, life, pic);
    }
  }

  /** Keep the list of endings in the order they are drawn, so that the Tab key goes down the page. */
  order() {
    const pic = this.picture;
    const items = [...pic.lives.values()].filter((l) => this.parts.get(l.id)?.item).sort((a, b) => pic.row(a) - pic.row(b)).map((l) => this.parts.get(l.id).item);
    items.forEach((el, i) => { if (this.ends.children[i] !== el) this.ends.insertBefore(el, this.ends.children[i] ?? null); });
  }

  // ---- moving -------------------------------------------------------------------------------------------------------

  wake() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame((t) => this.frame(t));
    // A hidden tab gets no frames. Put everything where it belongs, so it is right when somebody comes back.
    if (document.hidden) { cancelAnimationFrame(this.raf); this.raf = 0; this.draw(1e9); }
  }

  frame(t) {
    const dt = Math.min(0.05, Math.max(0.001, (t - this.last) / 1000));
    this.last = t;
    this.raf = 0;
    if (this.draw(dt)) this.raf = requestAnimationFrame((x) => this.frame(x));
  }

  /** One frame. Returns whether anything is still moving. */
  draw(dt) {
    const pic = this.picture;
    if (!pic) return false;
    const quick = CALM.matches || dt > 1 ? 1 : 1 - Math.exp(-dt * 7), slow = CALM.matches || dt > 1 ? 1 : 1 - Math.exp(-dt * 2.6);
    let moving = false;
    for (const p of this.parts.values()) {
      if (!p.goal) continue;
      const dx = p.goal.x - p.at.x, dy = p.goal.y - p.at.y;
      if (Math.abs(dx) + Math.abs(dy) > 0.3) { p.at.x += dx * quick; p.at.y += dy * quick; moving = true; } else { p.at.x = p.goal.x; p.at.y = p.goal.y; }
      const gap = p.want - p.done;
      if (Math.abs(gap) > 0.002) { p.done += gap * (p.want === 1 ? quick * 0.6 : slow); moving = true; } else p.done = p.want;
    }
    for (const life of pic.lives.values()) this.trace(life, this.parts.get(life.id));
    return moving;
  }

  trace(life, p) {
    const pic = this.picture;
    const up = this.upright;
    let a;
    if (life.from) {
      const parent = pic.life(life.from), pp = this.parts.get(life.from);
      const order = pic.order(parent), i = order.findIndex((k) => k.id === life.id) - (order.length - 1) / 2;
      a = up ? { x: pp.at.x + i * APART, y: pp.at.y } : { x: pp.at.x, y: pp.at.y + i * APART };
    } else a = up ? { x: p.at.x, y: 40 } : { x: 30, y: p.at.y };
    const d = route(a, p.at, up);
    if (d !== p.d) {
      p.d = d;
      for (const el of [p.planned, p.line, p.hollow]) el.setAttribute('d', d);
      p.length = p.planned.getTotalLength();
    }
    const dash = `${Math.max(0.0001, p.done).toFixed(4)} 2`;
    p.line.setAttribute('stroke-dasharray', dash);
    p.hollow.setAttribute('stroke-dasharray', dash);
    p.line.style.visibility = p.done > 0.001 ? '' : 'hidden';

    const far = Math.max(p.length * p.done, Math.min(36, p.length)), head = p.planned.getPointAtLength(far), back = p.planned.getPointAtLength(Math.max(0, far - 3));
    const turn = (Math.atan2(head.y - back.y, head.x - back.x) * 180) / Math.PI || 0;
    p.train.setAttribute('transform', `translate(${head.x.toFixed(1)} ${head.y.toFixed(1)}) rotate(${turn.toFixed(1)})`);

    // Its answer sits on top of the line, and what it is doing underneath.
    if (up) {
      const near = Math.min(Math.max(p.at.x, 74), this.w - 74);
      p.sign.style.transform = life.path.length < 2 ? `translate(${near.toFixed(1)}px, ${(life.from ? a.y + LEAD + BEND + 20 : 2).toFixed(1)}px) translateX(-50%)` : 'translate(-9999px, 0)';
      p.caption.style.transform = !life.from ? `translate(${(near + 26).toFixed(1)}px, 52px)`
        : life.path.length < 2 ? `translate(${near.toFixed(1)}px, ${(a.y + LEAD + BEND + 40).toFixed(1)}px) translateX(-50%)` : 'translate(-9999px, 0)';
    } else {
      const from = life.from ? a.x + LEAD + Math.min(BEND, Math.abs(p.at.y - a.y) / 2) * 2 - 2 : a.x;
      const room = `${Math.max(56, p.at.x - from - 14).toFixed(0)}px`;
      p.sign.style.transform = `translate(${from.toFixed(1)}px, ${(p.at.y - 9).toFixed(1)}px) translateY(-100%)`;
      p.caption.style.transform = `translate(${from.toFixed(1)}px, ${(p.at.y + 10).toFixed(1)}px)`;
      p.sign.style.maxWidth = p.caption.style.maxWidth = room;
    }
    if (p.stop) {
      const [w, h] = p.size;
      for (const [k, v] of Object.entries({ x: p.at.x - w / 2, y: p.at.y - h / 2, width: w, height: h })) p.stop.setAttribute(k, v.toFixed(1));
      p.ask.style.transform = `translate(${p.at.x.toFixed(1)}px, ${p.at.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
    if (p.end) {
      const [w, h] = up ? [24, 8] : [8, 28];
      for (const [k, v] of Object.entries({ x: p.at.x - w / 2, y: p.at.y - h / 2, width: w, height: h })) p.end.setAttribute(k, v.toFixed(1));
    }
    if (p.item && !up) p.item.style.transform = `translate(${(this.trackEnd + 20).toFixed(1)}px, ${p.at.y.toFixed(1)}px) translateY(-50%)`;
    else if (p.item) p.item.style.transform = '';
  }

  destroy() {
    this.sizer.disconnect();
    cancelAnimationFrame(this.raf);
    this.root.replaceChildren();
  }
}

/** What a version is doing at this moment, in a few words. */
export function doing(life) {
  if (life.trouble) return life.trouble;
  if (life.writing) return `Writing ${life.writing.file.split('/').at(-1)}, ${(life.writing.bytes / 1024).toFixed(1)} KB`;
  const last = life.steps.at(-1);
  if (last) return last.text;
  if (!life.seat) return 'Waiting for a computer';
  return { first: 'Waking up', copied: 'Copied, and carrying on', stayed: 'Carrying on', rewound: 'Rewound, and carrying on' }[life.seat.how];
}
