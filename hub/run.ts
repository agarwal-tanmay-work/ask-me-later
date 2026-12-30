// One job, and every way it could turn out.
//
// A "life" is one version of the job. The first life starts with nothing but the job. When it stops at a
// question, its computer is saved, and a new life begins for each answer. The likeliest answer carries on
// where it is; the others get a copy of the computer. If there are no more computers to be had, a life waits
// until one is free and rewinds it to the right moment. Either way the results are the same.
//
// The owner can answer at any time, in any order, and can change their mind until they make a version real.
//
// Words used here:
//   box       a computer this run is using
//   seat      how a life gets its box: first, stayed, copied or rewound
//   saved     where to go back to: a box and the label of a checkpoint on it

import type { ActOut, BeginIn, Done, FileInfo, Held, Mind, Question } from '../copy/types.ts';
import { Declined, type Brain } from './brains/types.ts';
import { Full, type Computers } from './computers/types.ts';
import type { Ev, EventBody, Guess, Sent, Whisper } from './events.ts';

export type Policy = {
  /** Finish every version even after the owner has answered, so they can look around. */
  finishAll: boolean;
  /** Otherwise, work on at most this many of the likeliest versions at each step. */
  keep: number;
  /** How long to wait at the first question for an owner who happens to be there. */
  graceMs: number;
  /** The owner wants a say in this many things, so it can't hand the job in before it has asked. */
  minQuestions: number;
  maxQuestions: number;
  /** How many answers it may offer at a time. Every extra one multiplies the versions. */
  maxOptions: number;
  maxUsd: number;
  maxTurns: number;
  maxMs: number;
};

export type Job = {
  key: string;
  title: string;
  /** What the owner asked for, in their words. */
  ask: string;
  system: string;
  /** The first message and the files to put on the first computer. */
  begin(): Promise<BeginIn>;
};

export type Deps = {
  computers: Computers;
  brain: Brain;
  /** How likely is each answer, going by what this owner chose before? */
  guess(q: Question): Promise<Guess[]>;
  /** Who should answer this one, if not the owner. */
  who?(q: Question): string | null;
  /** The owner has decided. Remember it, so the next guess is better. */
  decided?(q: Question, answer: string): Promise<void>;
  lookUp?(query: string): Promise<string>;
  /** Keep the finished files where the page can show them without waking the copy. */
  shelve(life: string, files: { path: string; data: Buffer }[]): Promise<void>;
  /** File a finished version somewhere the owner keeps things. Returns where. */
  file?(life: Life, files: { path: string; data: Buffer }[]): Promise<{ where: string; box?: string } | null>;
  /** Actually do what was only written down. */
  send(held: Held[], life: Life): Promise<Sent[]>;
  /** Somewhere to complain when a version is given up on. */
  grumble?(text: string, e: Error): void;
};

export type Life = {
  id: string;
  from: string | null;
  answer: string | null;
  custom: boolean;
  guess: Guess;
  /** Every answer that led here, oldest first. */
  path: string[];
  /** How likely this whole path is. */
  odds: number;
  state: 'waiting' | 'working' | 'asked' | 'finished' | 'asleep' | 'trouble';
  box: string | null;
  saved: { box: string; label: string } | null;
  question: Question | null;
  kids: string[];
  done: Done | null;
  held: Held[];
  files: FileInfo[];
  startedAt: number | null;
  finishedAt: number | null;
  /** The owner is being given a moment to answer before the copying starts. */
  hold: boolean;
  pause: boolean;
  tries: number;
};

type Box = { name: string; at: string | null; busy: boolean; next: string | null };
type Seat = { how: 'first' | 'stayed' | 'copied' | 'rewound'; box: string; from: { box: string; label: string } | null };

export class No extends Error {}

export class Run {
  readonly id: string;
  readonly job: Job;
  readonly policy: Policy;
  readonly lives = new Map<string, Life>();
  readonly log: Ev[] = [];
  /** life that asked → life that got the owner's answer */
  readonly answers = new Map<string, string>();
  chosen: string | null = null;
  madeReal: string | null = null;
  /** Its computers have been given back. Every version that was finished can still be chosen. */
  returned = false;
  spent = 0;
  calls = 0;

  private deps: Deps;
  private boxes = new Map<string, Box>();
  private boxCount = 0;
  private busy = 0;
  private over = false;
  private halted = false;
  private settled = false;
  private answeredAt = 0;
  /** Until then there is no room for another computer, and it makes do with the ones it has. */
  private crowded = 0;
  private born = Date.now();
  private leftovers: string[] = [];
  private timers = new Set<NodeJS.Timeout>();
  private ears = new Set<(e: Ev | Whisper) => void>();

  constructor(id: string, job: Job, policy: Policy, deps: Deps) {
    this.id = id;
    this.job = job;
    this.policy = policy;
    this.deps = deps;
  }

  // ---- telling people ------------------------------------------------------------------------------------

  listen(ear: (e: Ev | Whisper) => void): () => void {
    this.ears.add(ear);
    return () => this.ears.delete(ear);
  }

  private say(e: EventBody) {
    const ev = { ...e, n: this.log.length + 1, at: Date.now() } as Ev;
    this.log.push(ev);
    for (const ear of this.ears) ear(ev);
  }

  private whisper(w: Whisper) {
    for (const ear of this.ears) ear(w);
  }

  // ---- what the owner can do -----------------------------------------------------------------------------

  start() {
    const { computers, brain } = this.deps;
    this.say({
      type: 'job', key: this.job.key, title: this.job.title, ask: this.job.ask, computers: computers.kind, brain: brain.name,
      most: computers.most, finishAll: this.policy.finishAll, questions: this.policy.maxQuestions,
    });
    this.birth(null, null, { p: 1, because: null }, false);
    this.pump();
  }

  /** "Ask me later." Don't wait for me: live out every answer. */
  later(lifeId: string) {
    const life = this.life(lifeId);
    if (life.state !== 'asked' || !life.hold) return;
    this.say({ type: 'later', life: life.id });
    this.release(life);
  }

  /** The owner answers a question, or answers it differently than before. */
  answer(lifeId: string, said: string, by: string): Life {
    const life = this.life(lifeId);
    if (this.madeReal) throw new No('This one has already been made real.');
    if (!life.question) throw new No('Nothing was asked there.');
    const text = said.trim().slice(0, 200);
    if (!text) throw new No('Say something.');
    const same = (a: string | null) => a?.toLowerCase() === text.toLowerCase();
    let kid = life.kids.map((k) => this.life(k)).find((k) => same(k.answer));
    if (this.returned && kid?.state !== 'finished' && kid?.state !== 'asked') {
      throw new No('Its computers have been given back, so it can only go with a version it has already finished.');
    }
    if (!kid) {
      if (life.kids.length >= 6) throw new No('That is enough answers for one question.');
      kid = this.birth(life, text, { p: 1, because: null }, true); // not one of the options, so nobody saw it coming
    }
    if (this.answers.get(life.id) === kid.id) return kid;
    this.answers.set(life.id, kid.id);
    this.answeredAt = Date.now();
    this.say({ type: 'answered', life: life.id, answer: kid.answer!, by });
    void this.deps.decided?.(life.question, kid.answer!).catch(() => {});

    const box = life.saved && this.boxes.get(life.saved.box);
    if (box && box.at === life.id && !box.busy && kid.state === 'waiting') box.next = kid.id;
    for (const l of this.lives.values()) if (l.state === 'trouble' && this.onPath(l) && l.path.length) { l.state = 'waiting'; l.tries = 0; }
    this.reconsider();
    this.release(life);
    this.settle();
    return kid;
  }

  /** Do, once, everything the chosen version had only written down. */
  async makeReal(): Promise<Sent[]> {
    if (this.madeReal) throw new No('This one has already been made real.');
    if (!this.chosen) throw new No('Answer the questions first, so there is one version to make real.');
    const life = this.life(this.chosen);
    this.madeReal = life.id; // before anything is sent, so a second click can never send it twice
    // A page is made to be put up, whether or not the agent remembered to write that down.
    const held = life.done?.page && !life.held.some((h) => h.kind === 'publish') ? [...life.held, { kind: 'publish' as const, to: 'the web', text: `Put ${life.done.page} up.` }] : life.held;
    const sent = held.length ? await this.deps.send(held, life) : [];
    this.say({ type: 'real', life: life.id, sent });
    return sent;
  }

  /** Try a version again after it ran into trouble. */
  again(lifeId: string) {
    const life = this.life(lifeId);
    if (life.state !== 'trouble' || this.returned) return;
    life.state = 'waiting';
    life.tries = 0;
    this.crowded = 0;
    this.pump();
  }

  /** Nothing is being worked on. */
  get quiet() {
    return this.busy === 0;
  }

  /** Nothing is being worked on, and nothing will be until the owner says something. */
  get idle() {
    return this.settled && this.busy === 0;
  }

  /** The hub is closing. Put the pen down between two steps and leave every computer as it is, for revive(). */
  async halt() {
    this.halted = this.over = true;
    for (const t of this.timers) clearTimeout(t);
    while (this.busy) await new Promise((r) => setTimeout(r, 20));
  }

  /** Finish with this run and give back its computers. What it made stays on the shelf. */
  async stop() {
    this.over = true;
    for (const t of this.timers) clearTimeout(t);
    while (this.busy) await new Promise((r) => setTimeout(r, 20));
    await this.empty();
  }

  /** Give its computers back but stay open. Choosing between finished versions, or changing your mind, needs none. */
  async giveBack() {
    if (this.returned || !this.idle) return;
    this.returned = true;
    this.say({ type: 'returned' });
    await this.empty();
  }

  private async empty() {
    const names = [...this.boxes.keys()];
    this.boxes.clear();
    for (const l of this.lives.values()) l.box = l.saved = null;
    await Promise.allSettled(names.map((b) => this.deps.computers.destroy(b)));
  }

  /** How many computers it has at the moment, awake or asleep. */
  get computers() {
    return this.boxes.size;
  }

  // ---- lives ---------------------------------------------------------------------------------------------

  life(id: string): Life {
    const l = this.lives.get(id);
    if (!l) throw new No('No such version.');
    return l;
  }

  private birth(from: Life | null, answer: string | null, guess: Guess, custom: boolean): Life {
    const life: Life = {
      id: `L${this.lives.size}`, from: from?.id ?? null, answer, custom, guess,
      path: from && answer !== null ? [...from.path, answer] : [], odds: (from?.odds ?? 1) * guess.p,
      state: 'waiting', box: null, saved: null, question: null, kids: [], done: null, held: [], files: [],
      startedAt: null, finishedAt: null, hold: false, pause: false, tries: 0,
    };
    this.lives.set(life.id, life);
    from?.kids.push(life.id);
    this.say({ type: 'life', life: life.id, from: life.from, answer, custom, guess });
    return life;
  }

  /** Does this life agree with everything the owner has said so far? */
  private onPath(life: Life): boolean {
    for (let l: Life | undefined = life; l?.from; l = this.lives.get(l.from)) {
      const pick = this.answers.get(l.from);
      if (pick && pick !== l.id) return false;
    }
    return true;
  }

  /** Is this life worth working on right now? */
  private wanted(life: Life): boolean {
    if (life.from && this.life(life.from).hold) return false;
    const on = this.onPath(life);
    if (life.from && this.answers.get(life.from) === life.id && on) return true;
    if (this.spent >= this.policy.maxUsd) return false;
    if (this.policy.finishAll) return true;
    if (!on) return false;
    const level = [...this.lives.values()].filter((l) => l.path.length === life.path.length && this.onPath(l));
    return level.filter((l) => l.odds > life.odds || (l.odds === life.odds && num(l) < num(life))).length < this.policy.keep;
  }

  /** Something changed. Rest the versions that no longer matter, and wake the ones that do again. */
  private reconsider() {
    for (const l of this.lives.values()) {
      if (l.state === 'working') l.pause = !this.wanted(l);
      if (l.state === 'asleep' && this.wanted(l)) l.state = 'waiting';
    }
  }

  private release(life: Life) {
    life.hold = false;
    this.promise(life);
    this.pump();
  }

  /** The likeliest next life stays where the question was asked, which saves a copy. */
  private promise(life: Life) {
    const box = life.saved && this.boxes.get(life.saved.box);
    if (!box || box.at !== life.id || box.busy) return;
    const kids = life.kids.map((k) => this.life(k)).filter((k) => k.state === 'waiting' && this.wanted(k));
    const pick = this.answers.get(life.id);
    kids.sort((a, b) => Number(b.id === pick) - Number(a.id === pick) || b.odds - a.odds || num(a) - num(b));
    box.next = kids[0]?.id ?? null;
  }

  // ---- computers -----------------------------------------------------------------------------------------

  private seatFor(life: Life): Seat | null {
    const mine = life.box ? this.boxes.get(life.box) : undefined;
    if (mine && mine.at === life.id && !mine.busy) return { how: 'stayed', box: mine.name, from: null };
    const parent = life.from ? this.life(life.from) : null;
    const back = life.saved ?? parent?.saved ?? null;
    const room = this.boxes.size < this.deps.computers.most && Date.now() >= this.crowded;
    if (!back) return room && !parent ? { how: 'first', box: this.newBox(), from: null } : null;
    const box = this.boxes.get(back.box);
    if (box && !box.busy && box.next === life.id && !life.saved) return { how: 'stayed', box: box.name, from: null };
    if (box && room) return { how: 'copied', box: this.newBox(), from: back };
    if (box && !box.busy && !box.next) return { how: 'rewound', box: box.name, from: back };
    return null;
  }

  /** What a saved moment is called. A computer may be used by one job after another, and no two may use the same name. */
  private label = (what: string, life: string) => `${this.id}-${what}-${life}`;
  private boxName = (i: number) => `aml-${this.id}-${i}`;
  private newBox = () => this.boxName(this.boxCount);

  /** Start as many lives as there are computers for, most promising first. */
  private pump() {
    if (this.over || this.returned) return;
    for (;;) {
      const ready = [...this.lives.values()].filter((l) => l.state === 'waiting' && this.wanted(l));
      ready.sort((a, b) => Number(this.picked(b)) - Number(this.picked(a)) || b.odds - a.odds || num(a) - num(b));
      let found: { life: Life; seat: Seat } | null = null;
      for (const life of ready) {
        const seat = this.seatFor(life);
        if (seat) { found = { life, seat }; break; }
      }
      if (!found) break;
      this.settled = false;
      this.sit(found.life, found.seat);
    }
    if (this.busy || this.settled || [...this.lives.values()].some((l) => l.hold)) return;
    if (this.crowded > Date.now() && [...this.lives.values()].some((l) => l.state === 'waiting' && this.wanted(l))) {
      const t = setTimeout(() => { this.timers.delete(t); this.pump(); }, this.crowded - Date.now());
      this.timers.add(t);
      return;
    }
    this.settled = true;
    this.say({ type: 'settled' });
  }

  private picked = (l: Life) => l.path.length > 0 && this.answers.size > 0 && this.onPath(l) && [...this.answers.values()].some((id) => id === l.id);

  private sit(life: Life, seat: Seat) {
    let box = this.boxes.get(seat.box);
    if (!box) {
      box = { name: seat.box, at: null, busy: true, next: null };
      this.boxes.set(seat.box, box);
      this.boxCount++;
    }
    // Whoever was on it before, unless they have moved to another one in the meantime.
    const was = box.at ? this.lives.get(box.at) : null;
    const before = was && was.id !== life.id && was.id !== life.from && was.box === box.name ? was : null;
    box.busy = true;
    box.next = null;
    box.at = life.id;
    if (before) before.box = null; // it finished or fell asleep here, and its saved moment is still on this box
    life.state = 'working';
    life.pause = false;
    life.startedAt ??= Date.now();
    this.busy++;
    void this.live(life, seat, before?.id ?? null)
      .catch((e: Error) => this.trouble(life, e))
      .finally(() => {
        box.busy = false;
        this.busy--;
        if (life.state === 'asked') this.promise(life);
        this.pump();
        this.settle();
      });
  }

  // ---- one life, from where it starts to where it stops ---------------------------------------------------

  private async live(life: Life, seat: Seat, displaced: string | null) {
    const { computers: c, brain } = this.deps;
    const began = performance.now();
    try {
      if (seat.how === 'first') {
        const name = await c.first(seat.box);
        if (name !== seat.box) { // a computer that was here already, and goes by a name of its own
          const box = this.boxes.get(seat.box)!;
          this.boxes.delete(seat.box);
          this.boxes.set((box.name = seat.box = name), box);
        }
      }
      if (seat.how === 'copied') await c.copy(seat.from!.box, seat.from!.label, seat.box);
      if (seat.how === 'rewound') await c.rewind(seat.from!.box, seat.from!.label);
    } catch (e) {
      if (seat.how === 'rewound') this.boxes.get(seat.box)!.at = null; // who knows what is on it now
      else { // it never came to be, so it must not take up a place
        this.boxes.delete(seat.box);
        void c.destroy(seat.box).catch(() => {});
      }
      throw e;
    }
    life.box = seat.box;
    this.say({
      type: 'seat', life: life.id, computer: seat.box, how: seat.how, ms: Math.round(performance.now() - began), url: c.address(seat.box), displaced,
    });

    let mind = await c.ask<Mind>(seat.box, 'GET', '/mind');
    if (!fits(mind, life)) {
      // After a crash the log can be a step behind the computers. Don't guess: go back to a saved moment instead.
      life.box = null;
      this.boxes.get(seat.box)!.at = null;
      throw new Error(`${seat.box} is not at the moment ${life.id} starts from`);
    }
    if (mind.status === 'blank') {
      await c.ask(seat.box, 'POST', '/begin', await this.job.begin());
      mind = await c.ask<Mind>(seat.box, 'GET', '/mind');
    }
    if (mind.status === 'asked' && mind.answers.length < life.path.length) {
      await c.ask(seat.box, 'POST', '/answer', { turn: mind.turn, answer: life.answer });
      mind = await c.ask<Mind>(seat.box, 'GET', '/mind');
    }

    for (let early = 0; ; ) {
      if (mind.status === 'asked') return this.asked(life, mind.open!.question);
      if (mind.status === 'finished') return this.finished(life, mind);
      if (this.halted) return;
      if (life.pause || this.over) return this.nap(life);
      if (mind.turn >= this.policy.maxTurns) throw new Stuck('It went round in circles, so I stopped it.');
      if (Date.now() - this.born > this.policy.maxMs) throw new Stuck('It ran out of time.');
      if (this.spent >= this.policy.maxUsd * (this.onPath(life) ? 1.5 : 1)) throw new Stuck('The budget for this job is used up.');

      const reply = await brain.think({
        job: this.job.key, system: this.job.system, messages: mind.messages, canLookUp: Boolean(this.deps.lookUp),
        onWriting: (file, bytes) => this.whisper({ type: 'writing', life: life.id, file, bytes }),
      });
      this.spent += reply.usd;
      this.calls++;
      this.say({ type: 'spend', usd: Number(this.spent.toFixed(5)), calls: this.calls });

      const given: Record<string, string> = {};
      for (const b of reply.content) {
        if (b.type !== 'tool_use') continue;
        if (b.name === 'ask_owner' && life.path.length >= this.policy.maxQuestions) given[String(b.id)] = OUT_OF_QUESTIONS;
        else if (b.name === 'ask_owner' && tooMany(b.input, this.policy.maxOptions)) given[String(b.id)] = `Offer ${this.policy.maxOptions} answers and no more. Pick the ${this.policy.maxOptions} that would turn out most different, and ask again.`;
        if (b.name === 'finish' && life.path.length < this.policy.minQuestions && early++ < 3) given[String(b.id)] = NOT_YET;
        if (b.name !== 'look_up' || !this.deps.lookUp) continue;
        const query = String((b.input as { query?: unknown })?.query ?? '').slice(0, 300);
        given[String(b.id)] = await this.deps.lookUp(query).catch(() => 'Nothing came back. Carry on without it.');
      }
      const out = await c.ask<ActOut>(seat.box, 'POST', '/act', { turn: mind.turn, content: reply.content, given });
      for (const s of out.steps) if (s.kind !== 'ask' && s.kind !== 'finish') this.say({ type: 'step', life: life.id, ...s });
      mind = await c.ask<Mind>(seat.box, 'GET', '/mind');
    }
  }

  private async asked(life: Life, question: Question) {
    const box = life.box!;
    const label = this.label('asked', life.id);
    if (!life.saved) await this.deps.computers.save(box, label);
    life.saved = { box, label };
    const guesses = await this.deps.guess(question).catch(() => question.options.map(() => ({ p: 1 / question.options.length, because: null })));
    // From here to the end nothing waits. Nobody can answer a question before there is a version for each answer.
    life.question = question;
    const grace = life.path.length === 0 ? this.policy.graceMs : 0;
    life.state = 'asked';
    life.hold = grace > 0;
    this.say({ type: 'asked', life: life.id, question, grace, who: this.deps.who?.(question) ?? null });
    question.options.forEach((o, i) => this.birth(life, o.label, guesses[i] ?? { p: 0.1, because: null }, false));
    this.reconsider();
    if (grace) {
      const t = setTimeout(() => {
        this.timers.delete(t);
        if (life.hold) this.later(life.id);
      }, grace);
      this.timers.add(t);
    }
  }

  private async finished(life: Life, mind: Mind) {
    const { computers: c } = this.deps;
    const box = life.box!;
    const all = await c.ask<FileInfo[]>(box, 'GET', '/files');
    life.files = all.filter((f) => mind.made.includes(f.path));
    const files = await Promise.all(life.files.map(async (f) => ({ path: f.path, data: await c.file(box, f.path) })));
    await this.deps.shelve(life.id, files);
    const label = this.label('done', life.id);
    await c.save(box, label).catch(() => {}); // so it can be woken again after its computer has been rewound
    life.saved = { box, label };
    life.done = mind.done;
    life.held = mind.held;
    life.finishedAt = Date.now();
    life.state = 'finished';
    this.say({ type: 'finished', life: life.id, done: mind.done!, held: mind.held, files: life.files, took: life.finishedAt - (life.startedAt ?? life.finishedAt) });
    void this.deps.file?.(life, files).then((got) => { if (got) this.say({ type: 'filed', life: life.id, ...got }); }).catch(() => {});
  }

  /** The owner went another way. Keep this version exactly as it is, in case they come back to it. */
  private async nap(life: Life) {
    const label = this.label('nap', `${life.id}-${this.log.length}`);
    await this.deps.computers.save(life.box!, label);
    life.saved = { box: life.box!, label };
    life.state = 'asleep';
    this.say({ type: 'asleep', life: life.id });
    if (this.wanted(life) && !this.over) life.state = 'waiting'; // they changed their mind back while it was dozing off
  }

  private trouble(life: Life, e: Error) {
    if (e instanceof Full && this.boxes.size && !this.over) {
      // No room for another computer. Nothing went wrong with this version: it takes its turn on one there is.
      this.crowded = Math.max(this.crowded, Date.now() + e.ms);
      life.state = 'waiting';
      return;
    }
    const final = e instanceof Stuck || e instanceof Declined || e instanceof Full;
    const again = !final && life.tries < 2 && !this.over;
    if (!again) (this.deps.grumble ?? console.error)(`[${this.id}/${life.id}] ${e.message}`, e);
    else if (!this.deps.grumble) console.error(`[${this.id}/${life.id}] trying again: ${e.message.slice(0, 300)}`);
    life.state = again ? 'waiting' : 'trouble';
    life.tries++;
    this.say({ type: 'trouble', life: life.id, again, text: e instanceof Full ? 'There is no room for another computer right now. Try again in a minute.' : final ? e.message : again ? 'Hit a snag. Trying again.' : 'It could not get past a problem.' });
  }

  /** Follow the owner's answers to where they lead. If that version is finished, that's the one. */
  private end(): Life | null {
    let at = this.lives.get('L0');
    while (at?.question) {
      const pick = this.answers.get(at.id);
      if (!pick) break;
      at = this.life(pick);
    }
    return at?.state === 'finished' ? at : null;
  }

  private settle() {
    const end = this.end();
    if ((end?.id ?? null) === this.chosen) return;
    this.chosen = end?.id ?? null;
    if (end) this.say({ type: 'chosen', life: end.id, lead: this.answeredAt - end.finishedAt! });
  }

  // ---- after the hub has been restarted --------------------------------------------------------------------

  /** Put a run back together from its events and carry on. The minds are safe on their own computers. */
  static revive(id: string, job: Job, policy: Policy, deps: Deps, log: Ev[]): Run {
    const run = new Run(id, job, policy, deps);
    run.log.push(...log);
    run.born = Date.now();
    for (const e of log) {
      if (e.type === 'life') {
        const from = e.from ? run.life(e.from) : null;
        run.lives.set(e.life, {
          id: e.life, from: e.from, answer: e.answer, custom: e.custom, guess: e.guess,
          path: from && e.answer !== null ? [...from.path, e.answer] : [], odds: (from?.odds ?? 1) * e.guess.p,
          state: 'waiting', box: null, saved: null, question: null, kids: [], done: null, held: [], files: [],
          startedAt: null, finishedAt: null, hold: false, pause: false, tries: 0,
        });
        from?.kids.push(e.life);
      } else if (e.type === 'seat') {
        const l = run.life(e.life);
        if (e.displaced) run.life(e.displaced).box = null;
        if (!run.boxes.has(e.computer)) run.boxCount++;
        run.boxes.set(e.computer, { name: e.computer, at: l.id, busy: false, next: null });
        l.box = e.computer;
        l.startedAt ??= e.at;
        l.state = 'working';
      } else if (e.type === 'asked') {
        const l = run.life(e.life);
        l.question = e.question;
        l.saved = { box: l.box!, label: run.label('asked', l.id) };
        l.state = 'asked';
      } else if (e.type === 'finished') {
        const l = run.life(e.life);
        Object.assign(l, { done: e.done, held: e.held, files: e.files, finishedAt: e.at, state: 'finished', saved: { box: l.box!, label: run.label('done', l.id) } });
      } else if (e.type === 'trouble' && !e.again) run.life(e.life).state = 'trouble';
      else if (e.type === 'answered') {
        const l = run.life(e.life);
        const kid = l.kids.map((k) => run.life(k)).find((k) => k.answer === e.answer);
        if (kid) run.answers.set(l.id, kid.id);
        run.answeredAt = e.at;
      } else if (e.type === 'real') run.madeReal = e.life;
      else if (e.type === 'spend') { run.spent = e.usd; run.calls = e.calls; }
      else if (e.type === 'returned') run.returned = true;
      // Whether there was anything left to do, so that a restart doesn't announce the same ending twice.
      if (e.type === 'settled') run.settled = true;
      else if (e.type === 'seat' || e.type === 'answered') run.settled = false;
    }
    // Worked out from the answers, and not from the last time it was said: they may have changed their mind since.
    run.chosen = run.end()?.id ?? null;
    if (run.returned) {
      run.settled = true;
      run.boxes.clear();
      for (const l of run.lives.values()) l.box = l.saved = null;
      return run;
    }
    // The old hub may have died while a copy was being made. Never reuse a name it might have taken.
    run.leftovers = Array.from({ length: deps.computers.most }, (_, i) => run.boxName(run.boxCount + i));
    run.boxCount += deps.computers.most;
    // Anything that was working, or dozing, picks up where its own computer says it was.
    for (const l of run.lives.values()) if (l.state === 'working') l.state = 'waiting';
    for (const l of run.lives.values()) if (l.state === 'asked') run.promise(l);
    return run;
  }

  /** Carry on after revive(). */
  resume() {
    for (const name of this.leftovers) void this.deps.computers.destroy(name).catch(() => {});
    this.leftovers = [];
    // The last few lines may never have reached the disk. Whatever should have been born by now is born again.
    if (!this.lives.size) this.birth(null, null, { p: 1, because: null }, false);
    for (const l of [...this.lives.values()]) {
      const missing = l.question?.options.filter((o) => !l.kids.some((k) => this.life(k).answer === o.label)) ?? [];
      for (const o of missing) this.birth(l, o.label, { p: 1 / l.question!.options.length, because: null }, false);
      if (missing.length && !this.returned) this.promise(l);
    }
    this.pump();
  }
}

const NOT_YET =
  'Not finished yet. The owner wanted a say in this job, and there is still something you haven’t asked. Think about what you found in the files that is really their choice: their taste, their money, their time, or other people. Ask that one now with ask_owner, then change the work to fit the answer.';

const OUT_OF_QUESTIONS =
  'You have used all your questions for this job. Decide this one yourself, going by what the owner has already said, and carry on.';

const tooMany = (input: unknown, most: number) => {
  const { options } = (input ?? {}) as { options?: unknown };
  return Array.isArray(options) && options.length > most;
};

/** Is this mind where this version begins, or somewhere along its own way? Anything else is somebody else's life. */
function fits(mind: Mind, life: Life): boolean {
  const told = mind.answers.map((a) => a.answer);
  if (told.some((a, i) => a !== life.path[i])) return false;
  return told.length === life.path.length || (mind.status === 'asked' && told.length === life.path.length - 1);
}

/** A version that should not be tried again on its own. */
class Stuck extends Error {}

const num = (l: Life) => Number(l.id.slice(1));
