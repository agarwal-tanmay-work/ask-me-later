// A run, as the page sees it: a list of events folded into one picture, and the two places those events can come
// from. A live run streams them from the hub. A recording is the same list, played back on a clock.

import { HOME, at } from './where.js';

/** How many questions a job may ask, unless it says otherwise. */
const QUESTIONS = 3;

export class Picture {
  constructor(id) {
    this.id = id;
    this.job = null;
    this.lives = new Map();
    this.answers = new Map();
    this.chosen = null;
    this.lead = null;
    this.real = null;
    this.usd = 0;
    this.calls = 0;
    this.settled = false;
    this.returned = false; // its computers have been given back
    this.startedAt = 0;
    this.answeredAt = 0;
    this.n = 0;
    this.used = new Set();
  }

  life(id) {
    return this.lives.get(id);
  }

  /** How many questions this job may ask, so the map can leave room for all of the endings before they exist. */
  get questions() {
    return this.job?.questions ?? QUESTIONS;
  }

  add(e) {
    if (e.type === 'writing') {
      const l = this.life(e.life);
      if (l?.state === 'working') { l.writing = { file: e.file, bytes: e.bytes }; l.nudge = Math.min(0.9, (l.nudge ?? 0) + 0.1); }
      return;
    }
    if (e.n <= this.n) return;
    this.n = e.n;
    const l = this.life(e.life);
    switch (e.type) {
      case 'job':
        this.job = e;
        this.startedAt = e.at;
        break;
      case 'life': {
        const from = e.from ? this.life(e.from) : null;
        this.lives.set(e.life, {
          id: e.life, from: e.from, answer: e.answer, custom: e.custom, guess: e.guess, kids: [], path: from ? [...from.path, e.answer] : [],
          state: 'waiting', steps: [], seat: null, question: null, done: null, held: [], files: [], at: e.at, startedAt: null, finishedAt: null,
          color: null, writing: null, nudge: 0, hold: 0, filed: null, trouble: null,
        });
        from?.kids.push(e.life);
        if (!from) this.life(e.life).color = this.claim(0);
        else if (e.custom || !this.unborn(from)) this.paint(from);
        break;
      }
      case 'seat':
        l.seat = e;
        l.state = 'working';
        l.startedAt ??= e.at;
        l.trouble = null;
        this.settled = false;
        break;
      case 'step':
        l.steps.push(e);
        l.writing = null;
        l.nudge = 0;
        break;
      case 'asked':
        l.state = 'asked';
        l.question = e.question;
        l.who = e.who;
        l.askedAt = e.at;
        l.hold = e.grace ? e.at + e.grace : 0;
        break;
      case 'later':
        l.hold = 0;
        this.laterAt ??= e.at;
        break;
      case 'finished':
        Object.assign(l, { state: 'finished', done: e.done, held: e.held, files: e.files, finishedAt: e.at, took: e.took, writing: null });
        break;
      case 'asleep':
        l.state = 'asleep';
        l.writing = null;
        break;
      case 'trouble':
        l.state = e.again ? 'waiting' : 'trouble';
        l.trouble = e.text;
        break;
      case 'answered': {
        l.hold = 0;
        const kid = l.kids.map((k) => this.life(k)).find((k) => k.answer === e.answer);
        if (kid) this.answers.set(l.id, kid.id);
        this.answeredAt = e.at;
        this.settled = false;
        // Answering a question on a road they didn't take leaves the one they did as it was.
        if (this.way().at(-1).id !== this.chosen) this.chosen = this.lead = null;
        break;
      }
      case 'chosen':
        this.chosen = e.life;
        this.lead = e.lead;
        break;
      case 'filed':
        l.filed = e.where;
        l.box = e.box ?? (e.where.startsWith('https://') ? null : e.where);
        break;
      case 'real':
        this.real = e;
        break;
      case 'spend':
        this.usd = e.usd;
        this.calls = e.calls;
        break;
      case 'settled':
        this.settled = true;
        break;
      case 'returned':
        this.returned = true;
        break;
    }
  }

  /**
   * A line is a computer. The likeliest answer stays on the computer it was asked on, so it keeps the line's
   * colour, and each copy starts a line of its own. Colours are handed out by row, so they run down the page in
   * order. That can only be done once every answer to the question has been born.
   */
  paint(life) {
    if (!life) return;
    this.order(life).forEach((k, i) => {
      if (k.color === null) k.color = k.custom ? this.claim(8) : i === 0 ? life.color : this.claim(this.row(k));
    });
  }

  claim(want) {
    for (let i = 0; i < 24; i++) {
      const c = (want + i) % 24;
      if (!this.used.has(c)) { this.used.add(c); return c; }
    }
    return want % 24;
  }

  /** The likeliest first, then the others, then anything the owner came up with on their own. */
  order(life) {
    return life.kids.map((k) => this.life(k)).sort((a, b) => Number(a.custom) - Number(b.custom) || b.guess.p - a.guess.p || num(a.id) - num(b.id));
  }

  /** Answers that were offered and haven't turned into versions yet. They all arrive within a moment of each other. */
  unborn(life) {
    return Math.max(0, (life.question?.options.length ?? 0) - life.kids.filter((k) => !this.life(k).custom).length);
  }

  /** How many endings to leave room for below this point. */
  weight(life) {
    if (life.question) return life.kids.reduce((n, k) => n + this.weight(this.life(k)), this.unborn(life) * 2 ** Math.max(0, this.questions - life.path.length - 1));
    if (life.done || life.state === 'trouble') return 1;
    return 2 ** Math.max(0, this.questions - life.path.length);
  }

  /** The first of those rows, counting from the top. */
  row(life) {
    if (!life.from) return 0;
    const parent = this.life(life.from);
    let at = this.row(parent);
    for (const k of this.order(parent)) { if (k.id === life.id) break; at += this.weight(k); }
    return at;
  }

  /** From the first question to wherever the answers so far lead. */
  way() {
    const out = [];
    for (let at = this.life('L0'); at; at = this.life(this.answers.get(at.id))) out.push(at);
    return out;
  }

  onWay(life) {
    for (let l = life; l?.from; l = this.life(l.from)) {
      const pick = this.answers.get(l.from);
      if (pick && pick !== l.id) return false;
    }
    return true;
  }

  /** The next question nobody has answered yet, or null. */
  open() {
    const last = this.way().at(-1);
    return last?.question && !this.answers.has(last.id) ? last : null;
  }

  finished() {
    return [...this.lives.values()].filter((l) => l.state === 'finished');
  }

  /** Lives that are, or may become, endings. */
  endings() {
    return this.life('L0') ? this.weight(this.life('L0')) : 0;
  }

  computers() {
    return new Set([...this.lives.values()].map((l) => l.seat?.computer).filter(Boolean)).size;
  }
}

const num = (id) => Number(id.slice(1));

// ---- where events come from ------------------------------------------------------------------------------------

async function post(path, key, body) {
  const audio = body instanceof Blob;
  const res = await fetch(path, {
    method: 'POST', body: audio ? body : JSON.stringify(body ?? {}),
    headers: { 'content-type': audio ? body.type || 'audio/webm' : 'application/json', ...(key ? { 'x-run-key': key } : {}) },
  }).catch(() => { throw new Error('No connection. Check it and try again.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'That didn’t work. Try again.');
  return data;
}

export const startRun = (want) => post('/api/runs', null, want);

/** A run that is happening now. */
export class Live {
  constructor(id, key) {
    this.id = id;
    this.key = key;
    this.recorded = false;
    this.skew = Infinity;
    this.n = 0;
  }

  get canAct() {
    return Boolean(this.key);
  }

  open(tell, lost) {
    this.stream = new EventSource(`/api/runs/${this.id}/events?after=${this.n}`);
    this.stream.onmessage = (m) => {
      const e = JSON.parse(m.data);
      if (e.at) this.skew = Math.min(this.skew, Date.now() - e.at);
      if (e.n) this.n = e.n;
      lost(false);
      tell(e);
    };
    this.stream.addEventListener('over', () => { this.over = true; this.stream.close(); });
    this.stream.onerror = () => {
      lost(true);
      // The browser reconnects by itself unless the hub said no. Then try again from where we were.
      if (this.stream.readyState === EventSource.CLOSED && !this.over && !this.shut) setTimeout(() => { if (!this.shut) this.open(tell, lost); }, 3000);
    };
  }

  /** The hub's clock, so that times agree with the ones it writes down. */
  now() {
    return Date.now() - (Number.isFinite(this.skew) ? this.skew : 0);
  }

  later = (life) => post(`/api/runs/${this.id}/later`, this.key, { life });
  answer = (life, answer) => post(`/api/runs/${this.id}/answer`, this.key, { life, answer });
  say = (words) => post(`/api/runs/${this.id}/say`, this.key, words instanceof Blob ? words : { text: words });
  real = () => post(`/api/runs/${this.id}/real`, this.key);
  again = (life) => post(`/api/runs/${this.id}/again`, this.key, { life });

  close() {
    this.shut = true;
    this.stream?.close();
  }
}

/**
 * Where on the tape each event is. When everything is finished the owner may sleep on it for a night, and nothing
 * happens in those hours, so they pass in a moment. The times written in the events stay as they were.
 */
export function tape(log) {
  const LULL = 2500, working = new Set(), cuts = []; // each cut: where on the tape it is, and how much was left out
  let out = 0;
  const at = log.map((e, i) => {
    const gap = i ? e.at - log[i - 1].at : 0;
    if (!working.size && gap > 2 * LULL) {
      cuts.push([log[i - 1].at - log[0].at - out + LULL, gap - LULL]);
      out += gap - LULL;
    }
    if (e.type === 'seat') working.add(e.life);
    if (['asked', 'finished', 'asleep', 'trouble'].includes(e.type)) working.delete(e.life);
    return e.at - log[0].at - out;
  });
  return { at, length: at.at(-1), cuts, real: (t) => log[0].at + t + cuts.reduce((n, [from, ms]) => (t >= from ? n + ms : n), 0) };
}

/** Fast enough to see the whole thing in a quarter of a minute, slow enough to follow. */
export const pace = (log) => Math.max(1, Math.min(20, tape(log).length / 16_000));

/** A run that has already happened, played back faster than it went. */
export class Recording {
  /** `late`: whoever answers does it now, however long ago the run was, and the times say so. */
  constructor(id, log, { speed = 1, untilAnswered = false, late = false } = {}) {
    this.id = id;
    this.recorded = true;
    this.speed = speed;
    // Take the original owner's answers out when somebody else is going to answer.
    this.log = untilAnswered ? log.filter((e) => !['answered', 'chosen', 'real', 'later', 'returned'].includes(e.type)) : log;
    this.tape = tape(this.log);
    this.i = 0;
    this.seq = 0;
    this.mine = untilAnswered;
    this.late = late;
  }

  get canAct() {
    return this.mine;
  }

  open(tell) {
    this.tell = (e) => tell({ ...e, n: ++this.seq });
    this.zero = performance.now();
    const tick = () => {
      if (this.shut) return;
      const t = this.played();
      while (this.i < this.log.length && this.tape.at[this.i] <= t) this.next();
      if (this.i < this.log.length) this.timer = setTimeout(tick, 60);
      else this.over = true;
    };
    this.picture = new Picture(this.id);
    const say = this.tell;
    this.tell = (e) => { this.picture.add({ ...e, n: this.picture.n + 1 }); say(e); };
    if (this.late) { // whoever is here came for the question, so the reading that led up to it has already gone by
      const asked = this.log.findIndex((e) => e.type === 'asked');
      while (this.i <= asked) this.next();
      if (asked > 0) this.zero -= this.tape.at[asked] / this.speed;
    }
    tick();
  }

  next() {
    const e = this.log[this.i++];
    // Whoever is watching has already said "later", so there is nothing to wait for.
    this.tell(e.type === 'asked' ? { ...e, grace: 0 } : e);
    if (e.type === 'finished') this.settle();
  }

  /** Show everything that was recorded at once. It has all happened already, and somebody is quicker than the film. */
  rush() {
    while (this.i < this.log.length) this.next();
    this.over = true;
  }

  /** How far along the tape it is. Fast until everything that was recorded has happened, and at normal speed after. */
  played() {
    const t = (performance.now() - (this.zero ?? performance.now())) * this.speed, end = this.tape.length;
    return t <= end ? t : end + (t - end) / this.speed;
  }

  /** What time it was, at this point on the tape. */
  now() {
    return this.late ? Date.now() : this.tape.real(this.played());
  }

  async later(life) {
    this.tell({ type: 'later', life, at: this.now() });
  }

  async answer(life, answer) {
    if (!this.picture.life(life)?.kids.some((k) => this.picture.life(k).answer === answer)) {
      throw new Error('This is a recording, so it only knows the answers it was given. Start a live run to say something else.');
    }
    if (this.picture.real) throw new Error('This one has already been made real.');
    this.tell({ type: 'answered', life, answer, by: 'you', at: this.now() });
    this.settle();
  }

  settle() {
    const end = this.picture.way().at(-1);
    if (this.mine && end?.state === 'finished' && this.picture.chosen !== end.id) {
      this.tell({ type: 'chosen', life: end.id, lead: this.picture.answeredAt - end.finishedAt, at: this.now() });
    }
  }

  /** One breath, for the questions that are still open. The hub does the listening, or this page does when it is on its own. */
  async say(words, start) {
    const from = start ?? this.picture.open()?.id ?? 'L0';
    const { text, heard } = await hear(this.id, from, words, (id) => {
      const l = this.picture.life(id);
      return { id, question: l.question, kids: l.kids.map((k) => ({ id: k, answer: this.picture.life(k).answer })) };
    });
    for (const h of heard) await this.answer(h.life, h.answer);
    return { text, heard };
  }

  async real() {
    const l = this.picture.life(this.picture.chosen);
    this.tell({ type: 'real', life: l.id, at: this.now(), sent: l.held.map((h) => ({ kind: h.kind, to: h.to, ok: false, note: 'This is a recording, so nothing is sent.' })) });
  }

  async again() {}

  close() {
    this.shut = true;
    clearTimeout(this.timer);
  }
}

async function hear(id, from, words, life) {
  if (!HOME) return post(`/api/runs/${id}/hear?life=${from}`, null, words instanceof Blob ? words : { text: words });
  const { match } = await import('./voice.js'); // made from hub/voice.ts by scripts/export.ts
  return { text: words, ...match(words, life(from), life) };
}

export async function fetchLog(id) {
  const res = await fetch(at(`/api/runs/${id}/log`));
  if (!res.ok) throw new Error('That run isn’t here any more.');
  return res.json();
}

export function clock(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A length of time as somebody would say it: a number and its unit. */
export function span(ms) {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 100) return [String(s), s === 1 ? 'second' : 'seconds'];
  const m = Math.round(s / 60);
  if (m < 90) return [String(m), 'minutes'];
  const h = m / 60;
  if (h >= 47.5) return [String(Math.round(h / 24)), 'days'];
  return [h < 10 ? h.toFixed(1).replace(/\.0$/, '') : String(Math.round(h)), 'hours'];
}
