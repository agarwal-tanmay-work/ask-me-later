// The hub: everything between the page and the engine. It decides who may do what, plugs the connectors into each
// run, and looks after runs from the first question to the moment their computers are given back.

import { createHash, randomInt } from 'node:crypto';
import type { Held, Question, Topic } from '../copy/types.ts';
import type { Brain } from './brains/types.ts';
import type { Computers } from './computers/types.ts';
import type { Box } from './connectors/box.ts';
import type { Deepgram } from './connectors/deepgram.ts';
import { slug, type GitHub, type Moment } from './connectors/github.ts';
import { Telegram, type AgentMail, type Exa } from './connectors/others.ts';
import type { Person, WorkOS } from './connectors/workos.ts';
import type { Ev, Sent } from './events.ts';
import { guess, type Memory } from './guess.ts';
import { demoFile, demoJob, loadPast, ownJob, type Demo } from './jobs.ts';
import { Limits, type LimitOptions } from './limits.ts';
import { No, Run, type Deps, type Job, type Life, type Policy } from './run.ts';
import type { Meta, Seal, Store } from './store.ts';
import { match, type Heard } from './voice.ts';

export type Services = {
  memory: Memory;
  box: Box | null;
  github: GitHub | null;
  deepgram: Deepgram | null;
  workos: WorkOS | null;
  mail: AgentMail | null;
  telegram: Telegram | null;
  exa: Exa | null;
};

export type HubOptions = {
  store: Store;
  seal: Seal;
  computers: Computers;
  /** Thinks for visitors. */
  brain: Brain;
  /** Thinks for the owner's own jobs. The same one, unless told otherwise. */
  ownerBrain?: Brain;
  demos: Map<string, Demo>;
  services: Services;
  limits: LimitOptions;
  /** Dollars one visitor's job may cost, and one of the owner's. */
  usdPerJob: { visitor: number; owner: number };
  graceMs: number;
  /** How long a visitor's computers are kept once nobody is using them. */
  keepMs: number;
  /** The most computers this hub may have over all its runs, asleep or awake. 0 is no limit. A small plan needs one. */
  inAll: number;
  /** How many questions a visitor's job may ask. Each one doubles the versions. The owner's always get three. */
  questions: number;
  /** This page's public address. */
  base: string;
  /** The email of the person this hub belongs to. Only they can have things really sent. */
  owner: string | null;
  /** Who decides what: a topic and the email of the person to ask. */
  people: Partial<Record<Topic, string>>;
  /** Names the agent may come across, and how to reach them. */
  contacts: Record<string, string>;
  /** Hold this computer awake while there is work going on. */
  awake?(on: boolean): void;
};

/** Whoever is on the other end of a request: this browser, the network it is on, and who they are if they signed in. */
export type Visitor = { id: string; from: string; me: Person | null };

type Going = { run: Run; meta: Meta; spent: number };

const DAY = 86_400_000;

export const MAX_QUESTIONS = 3;

export class Hub {
  readonly o: HubOptions;
  readonly limits: Limits;
  private going = new Map<string, Going>();
  private timers: NodeJS.Timeout[] = [];
  private speech = new Map<string, Promise<{ audio: Buffer; type: string }>>();
  private score = { right: 0, total: 0 };
  private pinned: Record<string, string> = {};
  /** The last real run of each demo that came out well. */
  private latest: Record<string, string> = {};
  private wasAwake = false;
  /** Runs that have been let in and don't have a computer yet. */
  private opening = 0;

  constructor(o: HubOptions) {
    this.o = o;
    this.limits = new Limits(o.limits);
  }

  // ---- opening and closing ---------------------------------------------------------------------------------

  /** Pick up every run that was still going when the hub last stopped. */
  async open() {
    const { store, services, demos } = this.o;
    this.score = (await store.note<typeof this.score>('guesses')) ?? this.score;
    this.pinned = (await store.note<Record<string, string>>('pinned')) ?? {};
    this.latest = (await store.note<Record<string, string>>('latest')) ?? {};
    // The people in the demo jobs have a past too, so that there is something to go by from the first question.
    const taught = `taught-${services.memory.kind === 'Pinecone' ? 'pinecone' : 'here'}`;
    if (!(await store.note<boolean>(taught))) {
      try {
        for (const d of demos.values()) for (const p of await loadPast(d)) await services.memory.remember(`demo-${d.key}`, p);
        await store.note(taught, true);
      } catch (e) {
        console.error(`could not store the sample decisions: ${(e as Error).message}`);
      }
    }
    for (const meta of await store.list()) {
      if (meta.closed) continue;
      const got = await store.load(meta.id);
      if (!got) continue;
      const run = Run.revive(meta.id, this.job(meta), this.policy(meta), this.deps(meta), got.log);
      this.take(run, meta);
      if (got.log.length) run.resume(); else run.start(); // it had been let in, and nothing more
    }
    this.timers.push(setInterval(() => void this.sweep().catch(complain), 60_000), setInterval(() => this.stayUp(), 5_000));
    for (const t of this.timers) t.unref();
  }

  /** Stop looking after things. Computers are left as they are, so the next hub can carry on. */
  async close() {
    for (const t of this.timers) clearInterval(t);
    // Give each version a moment to finish its step. A model can take minutes over one, and that is too long to
    // wait: the step was never taken in, so the next hub simply asks for it again.
    const halted = Promise.all([...this.going.values()].map((g) => g.run.halt()));
    await Promise.race([halted, new Promise((r) => setTimeout(r, 4000).unref())]);
    await Promise.all([...this.going.keys()].map((id) => this.o.store.flush(id)));
    await this.o.computers.close();
  }

  private stayUp() {
    const busy = [...this.going.values()].some((g) => !g.run.idle);
    if (busy || this.wasAwake) this.o.awake?.(busy);
    this.wasAwake = busy;
  }

  // ---- starting --------------------------------------------------------------------------------------------

  get busyRuns() {
    return this.opening + [...this.going.values()].filter((g) => !g.run.idle).length;
  }

  async start(v: Visitor, want: { job?: string; ask?: string; folder?: { id: string; name: string }; nobodyHome?: boolean }): Promise<{ id: string; key: string }> {
    const mine = this.isOwner(v.me);
    const demo = want.job && want.job !== 'own' ? this.o.demos.get(want.job) : null;
    if (want.job && want.job !== 'own' && !demo) throw new No('There is no such job.');
    const ask = demo ? demo.ask : (want.ask ?? '').trim().slice(0, 1200);
    if (!demo) {
      if (!this.canOwn) throw new No('Your own jobs need the real model. This hub is running a script.');
      if (ask.length < 12) throw new No('Say a little more about the job.');
    }
    if ((this.o.brain.restsUntil ?? 0) > Date.now()) throw new No('The free model has done all it does in a day, so nothing new can start just now. The jobs on the map are real, and you can answer those.');
    if (!mine) {
      const ok = this.limits.start(v.from, this.busyRuns);
      if (!ok.ok) throw new No(ok.why);
    }
    this.opening++;
    try {
      await this.makeRoom();
      return await this.launch(v, want, demo ?? null, ask, mine);
    } finally {
      this.opening--;
    }
  }

  private async launch(v: Visitor, want: { folder?: { id: string; name: string }; nobodyHome?: boolean }, demo: Demo | null, ask: string, mine: boolean) {
    const self = v.me ? `person-${hash(v.me.email)}` : `visitor-${hash(v.id)}`;
    const meta: Meta = {
      id: newId(), key: demo?.key ?? 'own', title: demo?.title ?? want.folder?.name ?? ask.split('\n')[0]!.slice(0, 80), ask, at: Date.now(), mine,
      minds: demo ? [self, `demo-${demo.key}`] : [self], ...(v.me ? { by: v.me.email } : {}), ...(want.folder ? { folder: want.folder.id } : {}),
    };
    await this.o.store.save(meta);
    const run = new Run(meta.id, this.job(meta), { ...this.policy(meta), ...(want.nobodyHome ? { graceMs: 0 } : {}) }, this.deps(meta));
    this.take(run, meta);
    run.start();
    return { id: meta.id, key: this.keyFor(meta.id) };
  }

  /**
   * On a small plan, the last job has to give its computers back before the next one can have them. The oldest one
   * that isn't working goes first. Whoever started it can still choose between its finished versions.
   */
  private async makeRoom() {
    if (!this.o.inAll) return;
    const pins = Object.values(this.pinned);
    const last = (g: Going) => g.run.log.at(-1)?.at ?? g.meta.at;
    const idle = [...this.going.values()].filter((g) => g.run.idle && g.run.computers)
      .sort((a, b) => Number(pins.includes(a.meta.id)) - Number(pins.includes(b.meta.id)) || Number(a.meta.mine) - Number(b.meta.mine) || last(a) - last(b));
    while ([...this.going.values()].reduce((n, g) => n + g.run.computers, 0) >= this.o.inAll) {
      const next = idle.shift();
      if (!next) throw new No('Every computer is busy with someone else’s job. Try again in a minute.');
      await next.run.giveBack();
    }
  }

  /** Whether people can type a job of their own. A script only knows its lines. */
  get canOwn() {
    return this.o.brain.name !== 'a script';
  }

  private job(meta: Meta): Job {
    const demo = this.o.demos.get(meta.key), questions = this.questions(meta);
    if (demo) return demoJob(demo, questions);
    const { box } = this.o.services;
    return ownJob(meta.title, meta.ask, questions, meta.folder && box ? () => box.download(meta.folder!) : undefined);
  }

  private questions = (meta: Meta) => (meta.mine ? MAX_QUESTIONS : this.o.questions);

  private policy = (meta: Meta): Policy => ({
    finishAll: !meta.mine || meta.key !== 'own', keep: 4, graceMs: this.o.graceMs, maxQuestions: this.questions(meta),
    // The demo jobs say how many things their owners want a say in. A visitor’s own job should ask at least once, or there is nothing to see.
    minQuestions: meta.key !== 'own' ? this.questions(meta) : meta.mine ? 0 : 1,
    maxOptions: meta.key !== 'own' || this.o.inAll ? 2 : 3,
    maxUsd: meta.mine ? this.o.usdPerJob.owner : this.o.usdPerJob.visitor, maxTurns: 40, maxMs: meta.mine ? 60 * 60_000 : 15 * 60_000,
  });

  private deps(meta: Meta): Deps {
    const { computers, brain, ownerBrain, services: s, store } = this.o;
    const own = meta.key === 'own';
    return {
      computers,
      brain: meta.mine && own ? (ownerBrain ?? brain) : brain,
      guess: (q) => guess(s.memory, meta.minds, q),
      who: (q) => (meta.mine && this.o.people[q.topic] ? nameOf(this.o.people[q.topic]!) : null),
      decided: (q, answer) => s.memory.remember(meta.minds[0]!, { ask: q.ask, chose: answer, means: q.options.find((o) => o.label === answer)?.means ?? '' }),
      // The demo jobs are about made-up people, so the web would only confuse things.
      ...(own && s.exa ? { lookUp: (q: string) => s.exa!.lookUp(q) } : {}),
      shelve: (life, files) => store.shelve(meta.id, life, files),
      ...(s.box || (s.github && meta.mine) ? { file: (life: Life, files: { path: string; data: Buffer }[]) => this.file(meta, life, files) } : {}),
      send: (held, life) => this.send(meta, held, life),
    };
  }

  /** Put a finished version where its owner keeps things: under its answers in Box, on a branch of its own on GitHub. */
  private async file(meta: Meta, life: Life, files: { path: string; data: Buffer }[]): Promise<{ where: string; box?: string } | null> {
    const { box, github } = this.o.services;
    const boxed = box ? box.file([...this.drawer(meta), 'Every road', ...life.path], files.length ? files : [asText(life)]) : null;
    // Strangers' jobs stay on the hub. Nobody else writes in the owner's repository.
    const branched = github && meta.mine ? github.branch(this.branchOf(meta, life), this.way(meta, life), await this.whole(meta, life)) : null;
    const got = await Promise.allSettled([branched, boxed]);
    for (const g of got) if (g.status === 'rejected') complain(g.reason as Error);
    const [branch, folder] = got.map((g) => (g.status === 'fulfilled' ? g.value : null));
    if (branch) return { where: branch, ...(folder ? { box: folder } : {}) };
    return folder ? { where: folder, box: folder } : null;
  }

  /** `bakery-x38fx/biscuit-up-top/ugly-sweater`: the job, and every answer that led there. */
  private branchOf = (meta: Meta, life: Life) => [`${meta.key === 'own' ? slug(meta.title) : meta.key}-${meta.id.slice(0, 5)}`, ...life.path.map(slug)].join('/');

  /** A commit for every moment that led to this version. The versions that share those moments share the commits. */
  private way(meta: Meta, life: Life): Moment[] {
    const run = this.going.get(meta.id)?.run;
    const asked = (l: Life) => run?.log.find((e) => e.type === 'asked' && e.life === l.id)?.at ?? meta.at;
    const lives: Life[] = [];
    for (let l: Life | undefined = life; l; l = l.from ? run?.lives.get(l.from) : undefined) lives.unshift(l);
    const out: Moment[] = [{ message: `The job: ${meta.title}\n\n${meta.ask}`, at: meta.at }];
    for (const [i, l] of lives.entries()) {
      if (l.answer !== null) out.push({ message: `Told: ${l.answer}`, at: l.startedAt ?? meta.at });
      if (l.question && i < lives.length - 1) out.push({ message: `Asked: ${l.question.ask}\n\n${l.question.why}\n\n${l.question.options.map((o) => `- ${o.label}: ${o.means}`).join('\n')}`, at: asked(l) });
    }
    out.push({ message: `Finished: ${life.done!.title}\n\n${life.done!.summary}`, at: life.finishedAt ?? Date.now() });
    return out;
  }

  private drawer = (meta: Meta) => [
    'Ask Me Later', `${meta.title}, ${new Date(meta.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} (${meta.id.slice(0, 5)})`,
  ];

  private take(run: Run, meta: Meta) {
    const g: Going = { run, meta, spent: run.spent };
    this.going.set(meta.id, g);
    run.listen((e) => {
      if (!('n' in e)) return;
      this.o.store.append(meta.id, e);
      if (e.type === 'spend') { this.limits.spend(e.usd - g.spent); g.spent = e.usd; }
      if (e.type === 'answered') this.keepScore(run, e.life, e.answer);
      if (e.type === 'chosen' || e.type === 'settled') this.noteLatest(run, meta, e.type === 'chosen');
      if (e.type === 'settled') void this.guide(run, meta).catch(complain);
      if (meta.mine) void this.tell(run, meta, e).catch(complain);
    });
    this.stayUp();
  }

  /**
   * For somebody who opens the folder in Box and has never seen the page: every version, how it came about, and what
   * is the same in all of them. Written once, when the last one is finished.
   */
  private async guide(run: Run, meta: Meta) {
    const { box } = this.o.services, done = [...run.lives.values()].filter((l) => l.state === 'finished');
    if (!box || done.length < 2) return;
    const tree = (l: Life, deep: number): string[] => {
      const pad = '    '.repeat(deep), kids = l.kids.map((k) => run.life(k));
      if (!l.question) return [`${pad}${l.done ? `${l.done.title}. ${l.done.summary}` : 'Not finished: it was the least likely.'}`];
      return [`${pad}It asked: ${l.question.ask}`, `${pad}Because: ${l.question.why}`, ...kids.flatMap((k) => [`${pad}  > ${k.answer}`, ...tree(k, deep + 1)])];
    };
    const text = [`${meta.title}`, `You asked: ${meta.ask}`, '', `${done.length} versions are finished. The way to each one, through the folders in “Every road”, is the list of answers that made it.`, '', ...tree(run.life('L0'), 0), '', `Choose one here, whenever you like: ${this.link(meta.id)}`, 'The one you choose is copied to “The road you took”. The others stay where they are.', ''].join('\r\n');
    await box.file(this.drawer(meta), [{ path: 'Start here.txt', data: Buffer.from(text) }]);
  }

  private keepScore(run: Run, lifeId: string, answer: string) {
    const kids = run.life(lifeId).kids.map((k) => run.life(k));
    const top = kids.filter((k) => !k.custom).sort((a, b) => b.guess.p - a.guess.p)[0];
    if (!top || top.guess.p < 0.55) return; // it had no real opinion
    this.score.total++;
    if (top.answer === answer) this.score.right++;
    void this.o.store.note('guesses', this.score).catch(complain);
  }

  get guesses() {
    return this.score;
  }

  // ---- who may do what -------------------------------------------------------------------------------------

  isOwner = (me: Person | null) => Boolean(me && this.o.owner && me.email === this.o.owner.toLowerCase());

  /** Whoever starts a run gets a key to it. Everyone else can only watch. */
  keyFor = (id: string) => this.o.seal.sign({ run: id }, 14 * 86_400);

  /** The person who started it, the owner, or someone a question was meant for. */
  may(id: string, v: Visitor, key: string | undefined, life?: string): boolean {
    if (this.o.seal.read<{ run: string }>(key)?.run === id) return true;
    const g = this.going.get(id);
    if (!g || !v.me) return false;
    if (g.meta.by === v.me.email || (g.meta.mine && this.isOwner(v.me))) return true;
    const topic = life ? g.run.lives.get(life)?.question?.topic : undefined;
    return Boolean(g.meta.mine && topic && this.o.people[topic]?.toLowerCase() === v.me.email);
  }

  get(id: string): Run {
    const g = this.going.get(id);
    if (!g) throw new No('That run is over, and its computers have been given back. You can still look at everything it made.');
    return g.run;
  }

  isGoing = (id: string) => this.going.has(id);

  /** Everything that happened in a run, whether it is still going or long over. */
  async log(id: string): Promise<{ meta: Meta; log: Ev[] } | null> {
    const g = this.going.get(id);
    return g ? { meta: g.meta, log: g.run.log } : this.o.store.load(id).catch(() => null);
  }

  // ---- answering -------------------------------------------------------------------------------------------

  /** The next question on the way the owner is going, or null if everything on it has been answered. */
  nextOpen(run: Run): Life | null {
    let at = run.lives.get('L0');
    while (at?.question) {
      const pick = run.answers.get(at.id);
      if (!pick) return at;
      at = run.life(pick);
    }
    return null;
  }

  /** Answer as many questions as one breath covers. */
  say(run: Run, words: string, by: string): { text: string; heard: Heard[]; open: string | null } {
    const start = this.nextOpen(run);
    if (!start) throw new No('There is nothing left to answer.');
    const asked = (id: string) => {
      const l = run.life(id);
      return { id: l.id, question: l.question, kids: l.kids.map((k) => ({ id: k, answer: run.life(k).answer })) };
    };
    const { heard, open } = match(words, asked(start.id), asked);
    for (const h of heard) run.answer(h.life, h.answer, by);
    return { text: words, heard, open };
  }

  /**
   * The same for a run that is over, such as the one on the front page. Anybody may answer that in their own browser,
   * so this only says what was heard. Nothing about the run changes.
   */
  async hear(id: string, from: string, said: string | { audio: Buffer; type: string }) {
    const got = await this.log(id);
    if (!got) throw new No('There is no such run.');
    const lives = new Map<string, { id: string; question: Question | null; kids: { id: string; answer: string | null }[] }>();
    for (const e of got.log) {
      if (e.type === 'life') { lives.set(e.life, { id: e.life, question: null, kids: [] }); if (e.from) lives.get(e.from)?.kids.push({ id: e.life, answer: e.answer }); }
      if (e.type === 'asked') lives.get(e.life)!.question = e.question;
    }
    const start = lives.get(from);
    if (!start?.question) throw new No('Nothing was asked there.');
    const text = typeof said === 'string' ? said : await this.listen({ lives }, said.audio, said.type);
    return { text, ...match(text, start, (l) => lives.get(l)!) };
  }

  /** The decisions closest in meaning to some words: what a guess would go by. Only the made-up people's, and your own. */
  recall(v: Visitor, key: string, words: string) {
    return this.o.services.memory.search([v.me ? `person-${hash(v.me.email)}` : `visitor-${hash(v.id)}`, `demo-${key}`], words, 4);
  }

  async listen(run: { lives: Map<string, { question: Question | null }> }, audio: Buffer, type: string): Promise<string> {
    const { deepgram } = this.o.services;
    if (!deepgram) throw new No('Speech isn’t connected on this hub. You can type it instead.');
    const hints = new Set<string>();
    for (const l of run.lives.values()) for (const o of l.question?.options ?? []) hints.add(o.label);
    return deepgram.listen(audio, type, [...hints]);
  }

  /** The agent asks out loud. The same words are only ever paid for once. */
  async speak(text: string) {
    const { deepgram } = this.o.services;
    if (!deepgram) throw new No('Speech isn’t connected on this hub.');
    let p = this.speech.get(text);
    if (!p) {
      p = deepgram.speak(text);
      if (this.speech.size > 200) this.speech.clear();
      this.speech.set(text, p);
      p.catch(() => this.speech.delete(text));
    }
    return p;
  }

  // ---- making it real --------------------------------------------------------------------------------------

  private async send(meta: Meta, held: Held[], life: Life): Promise<Sent[]> {
    const { mail, box, github } = this.o.services;
    const out: Sent[] = [];
    let published = false;
    for (const h of held) {
      const sent = (ok: boolean, note: string) => out.push({ kind: h.kind, to: h.to, ok, note });
      if (h.kind === 'publish' && life.done?.page && !published) {
        published = true;
        const live = github && meta.mine
          ? await github.publish(meta.key === 'own' ? slug(meta.title) : meta.key, this.branchOf(meta, life), life.done.title, await this.whole(meta, life)).catch((e: Error) => { complain(e); return null; })
          : null;
        sent(true, `Live at ${live ?? `${this.o.base}/site/${meta.id}/`}`);
        continue;
      }
      if (!meta.mine) { sent(false, 'Ready to send. This is a public demo, so it stays a draft.'); continue; }
      const address = /[\w.+-]+@[\w-]+\.[\w.]+/.exec(h.to)?.[0] ?? this.o.contacts[h.to.toLowerCase()];
      if (h.kind !== 'message' && !address) { sent(false, 'Written out for you to do. I can’t book or pay.'); continue; }
      if (!address) { sent(false, `I don’t have an address for ${h.to}, so here it is to copy.`); continue; }
      if (!mail) { sent(false, 'Add the AgentMail connector to send this from here.'); continue; }
      try {
        sent(true, `Sent from ${await mail.send(address, meta.title, h.text)}`);
      } catch (e) {
        sent(false, `It didn’t go: ${(e as Error).message.slice(0, 120)}`);
      }
    }
    // The road not taken stays in Box as well. This is a second copy of the one that was, with everything it needs.
    if (box) void box.file([...this.drawer(meta), 'The road you took'], await this.whole(meta, life)).catch(complain);
    return out;
  }

  /** A version's own files, and the pictures and styles its page leans on. */
  private async whole(meta: Meta, life: Life): Promise<{ path: string; data: Buffer }[]> {
    const out: { path: string; data: Buffer }[] = life.files.length ? [] : [asText(life)];
    for (const f of life.files) {
      const data = await this.o.store.shelf(meta.id, life.id, f.path);
      if (data) out.push({ path: f.path, data });
    }
    const page = life.done?.page && out.find((f) => f.path === life.done!.page)?.data.toString();
    const refs = new Set(page ? [...page.matchAll(/(?:src|href)="(kit\/[\w.-]+)"/g)].map((m) => m[1]!) : []);
    for (const ref of refs) { // a set grows while it is being walked, which is how a stylesheet's own pictures get in
      const data = await this.kit(meta.key, ref);
      if (!data) continue;
      out.push({ path: ref, data });
      if (ref.endsWith('.css')) for (const m of data.toString().matchAll(/url\(["']?([\w.-]+)["']?\)/g)) refs.add(`kit/${m[1]!}`);
    }
    return out;
  }

  kit = async (key: string, file: string) => {
    const demo = this.o.demos.get(key);
    return demo && file.startsWith('kit/') ? demoFile(demo, file) : null;
  };

  // ---- reaching people who aren't looking at the page --------------------------------------------------------

  private link = (id: string) => `${this.o.base}/r/${id}`;

  /** Only for the owner's own runs. */
  private async tell(run: Run, meta: Meta, e: Ev) {
    const { telegram, mail, workos } = this.o.services;
    if (e.type === 'asked') {
      const email = this.o.people[e.question.topic];
      if (email && this.first(run, e)) {
        const invited = workos?.canInvite ? await workos.invite(email).catch(() => null) : null;
        await mail?.send(email, `A question for you: ${e.question.ask}`, `${e.question.why}\n\n${e.question.options.map((o) => `${o.label}: ${o.means}`).join('\n')}\n\nAnswer here, whenever you like: ${this.link(run.id)}\n${invited === 'invited' ? 'You’ll also get an invitation to sign in, so it knows it’s you.\n' : ''}`);
      }
    }
    if (!telegram) return;
    if (e.type === 'asked' && e.life === 'L0' && !e.grace) await this.askByPhone(run, 'L0');
    if (e.type === 'later') await this.askByPhone(run, e.life);
    if (e.type === 'settled' && !run.madeReal) {
      const done = [...run.lives.values()].filter((l) => l.state === 'finished').length;
      if (done && !run.chosen) await telegram.tell(`${meta.title}: ${done} version${done === 1 ? ' is' : 's are'} finished. Answer whenever you like.`);
    }
    if (e.type === 'chosen') {
      const l = run.life(e.life);
      await telegram.tell(`${l.done!.title}\n${l.done!.summary}\n${e.lead > 0 ? `Finished ${span(e.lead)} before you answered.` : 'Finished.'}\n${this.link(run.id)}`);
    }
  }

  /** The same person only needs to hear about a topic once per job, not once per copy that asks. */
  private first = (run: Run, e: Ev & { type: 'asked' }) =>
    !run.log.some((x) => x.type === 'asked' && x.n < e.n && x.question.topic === e.question.topic);

  private async askByPhone(run: Run, lifeId: string) {
    const q = run.life(lifeId).question;
    if (!q || !this.o.services.telegram) return;
    await this.o.services.telegram.ask(`${q.ask}\n\n${q.why}\n\n${q.options.map((o) => `${o.label}: ${o.means}`).join('\n')}`,
      q.options.map((o, i) => ({ label: o.label, data: `${run.id}|${lifeId}|${i}` })), this.link(run.id));
  }

  /** A button was pressed in Telegram. */
  async tapped(update: unknown) {
    const { telegram } = this.o.services;
    const tap = Telegram.tap(update);
    if (!telegram || !tap || String(tap.chat) !== telegram.chat) return;
    const [id, lifeId, i] = tap.data.split('|');
    try {
      const g = this.going.get(id ?? '');
      if (!g?.meta.mine) throw new No('That job is over.');
      const label = g.run.life(lifeId!).question?.options[Number(i)]?.label;
      if (!label) throw new No('That answer has gone.');
      g.run.answer(lifeId!, label, 'phone');
      await telegram.heard(tap.id, label);
      const next = this.nextOpen(g.run);
      if (next?.question) await this.askByPhone(g.run, next.id);
    } catch (e) {
      await telegram.heard(tap.id, e instanceof No ? e.message : 'Something went wrong. Try the page.');
    }
  }

  // ---- while the owner is asleep -----------------------------------------------------------------------------

  /** Start every job that has been left in the Box folder since last time, and see them through to the morning. */
  async night(): Promise<string[]> {
    const { box } = this.o.services;
    if (!box) return ['Box isn’t connected, so there is nowhere to look for jobs.'];
    if (!this.o.owner) return ['Set AML_OWNER first, so I know whose jobs these are.'];
    const seen = new Set((await this.o.store.note<string[]>('jobs-seen')) ?? []);
    const jobs = (await box.items(await box.path('Ask Me Later', 'Jobs'))).filter((i) => i.type === 'folder' && !seen.has(i.id));
    const said: string[] = [];
    for (const j of jobs) {
      // Where computers are few, the jobs take turns. It has all night.
      while (this.o.inAll && this.busyRuns) await new Promise((r) => setTimeout(r, 1000));
      try {
        const files = await box.download(j.id);
        const brief = files.find((f) => /^(job|ask|brief)\.(txt|md)$/i.test(f.path));
        const ask = brief?.data.toString('utf8').trim() || `This job is called “${j.name}”. Work out from the folder what is wanted, and do it.`;
        const { id } = await this.start({ id: 'owner', from: 'here', me: { email: this.o.owner.toLowerCase(), name: 'owner' } }, { ask, folder: { id: j.id, name: j.name }, nobodyHome: true });
        seen.add(j.id);
        await this.o.store.note('jobs-seen', [...seen]);
        said.push(`Started “${j.name}”: ${this.link(id)}`);
      } catch (e) {
        said.push(`Couldn’t start “${j.name}”: ${(e as Error).message}`); // one bad folder mustn't cost the others their night
      }
    }
    return said.length ? said : ['Nothing new in Ask Me Later / Jobs.'];
  }

  /** What to say in the morning. */
  async morning(): Promise<string> {
    const waiting = [...this.going.values()].filter((g) => g.meta.mine && !g.run.madeReal && Date.now() - g.meta.at < 24 * 3_600_000);
    if (!waiting.length) return 'Nothing is waiting for you.';
    const text = waiting.map((g) => {
      const done = [...g.run.lives.values()].filter((l) => l.state === 'finished').length;
      const q = this.nextOpen(g.run)?.question;
      return `${g.meta.title}: ${done} finished version${done === 1 ? '' : 's'}.${q ? ` It’s asking: ${q.ask}` : ''}\n${this.link(g.meta.id)}`;
    }).join('\n\n');
    const { telegram, mail } = this.o.services;
    if (telegram) await telegram.tell(`Good morning.\n\n${text}`);
    else if (mail && this.o.owner) await mail.send(this.o.owner, 'While you were asleep', text);
    return text;
  }

  // ---- tidying up --------------------------------------------------------------------------------------------

  /**
   * Give back the computers nobody needs. A run stays open for days after that, because choosing a finished version
   * takes no computer at all. When it is closed for good, what it made is still on the shelf.
   */
  async sweep(now = Date.now()) {
    for (const [id, g] of this.going) {
      if (!g.run.idle || Object.values(this.pinned).includes(id)) continue;
      const quiet = now - (g.run.log.at(-1)?.at ?? g.meta.at);
      if (!g.run.returned && quiet >= (g.meta.mine ? Math.max(this.o.keepMs, 7 * DAY) : this.o.keepMs)) await g.run.giveBack();
      if (quiet < (g.meta.mine ? 30 : 8) * DAY) continue;
      this.going.delete(id);
      await g.run.stop();
      await this.o.store.flush(id);
      await this.o.store.save({ ...g.meta, closed: true });
    }
  }

  /** Stop a run where it is, and give its computers back. What it has finished stays on the shelf. */
  async drop(id: string) {
    const g = this.going.get(id);
    if (!g) throw new No('There is no such run going.');
    this.going.delete(id);
    await this.o.store.save({ ...g.meta, closed: true }); // first, so that a restart in the middle doesn't bring it back
    await g.run.stop();
    await this.o.store.flush(id);
  }

  /** Give back every computer that isn't working. */
  async rest() {
    await Promise.all([...this.going.values()].map((g) => g.run.giveBack()));
  }

  // ---- recordings ----------------------------------------------------------------------------------------------

  /** Show this run on the front page, and keep its computers so that people can visit them. */
  async pin(id: string) {
    const got = await this.log(id);
    if (!got || !this.o.demos.has(got.meta.key)) throw new No('Only a run of one of the demo jobs can go on the front page.');
    if (!got.log.some((e) => e.type === 'finished')) throw new No('That run hasn’t finished anything yet.');
    this.pinned = { ...this.pinned, [got.meta.key]: id };
    await this.o.store.note('pinned', this.pinned);
  }

  /** A rehearsal only plays until there has been something better: a real model, on real Sprites, with every version finished. */
  private noteLatest(run: Run, meta: Meta, answered: boolean) {
    const lives = [...run.lives.values()];
    const real = this.o.computers.kind === 'sprites' && this.o.brain.name !== 'a script' && this.o.demos.has(meta.key);
    if (!real || lives.some((l) => l.state === 'trouble' || l.custom) || lives.filter((l) => l.state === 'finished').length < 4) return;
    // One that has been answered shows the whole story, so it isn't replaced by one that hasn't.
    if ((!answered && this.latest[meta.key]) || this.latest[meta.key] === meta.id) return;
    this.latest = { ...this.latest, [meta.key]: meta.id };
    void this.o.store.note('latest', this.latest).catch(complain);
  }

  /** For each demo: the run to play for people who haven't started one. */
  async recordings(): Promise<Record<string, { id: string; at: number; computers: string; brain: string }>> {
    const out: Record<string, { id: string; at: number; computers: string; brain: string }> = {};
    for (const key of this.o.demos.keys()) {
      for (const id of [this.pinned[key], this.latest[key], `rec-${key}`]) {
        const got = id ? await this.log(id) : null;
        const first = got?.log[0];
        if (first?.type !== 'job') continue;
        // Something a visitor typed doesn't go on the front page unless somebody has looked at it and pinned it.
        if (id !== this.pinned[key] && got!.log.some((e) => e.type === 'life' && e.custom)) continue;
        out[key] = { id: id!, at: got!.meta.at, computers: first.computers, brain: first.brain };
        break;
      }
    }
    return out;
  }

  /** The jobs a signed-in person has given it. */
  async jobsOf(me: Person): Promise<{ id: string; title: string; at: number }[]> {
    return (await this.o.store.list()).filter((m) => m.by === me.email).slice(0, 12).map(({ id, title, at }) => ({ id, title, at }));
  }
}

const complain = (e: Error) => console.error(e.message);
const hash = (s: string) => createHash('sha256').update(s.toLowerCase()).digest('hex').slice(0, 20);
const nameOf = (email: string) => { const n = email.split('@')[0]!.split(/[.+_-]/)[0]!; return n[0]!.toUpperCase() + n.slice(1); };

/** Goes into the names of the run's Sprites, so lower case letters and digits only. Too long to guess. */
const newId = () => Array.from({ length: 12 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[randomInt(32)]).join('');

/** A plan in words, for places that only take files. */
export function asText(life: Life): { path: string; data: Buffer } {
  const d = life.done!;
  const body = d.sections.map((s) => `${s.heading}\n${s.rows.map((r) => `  ${r.a}${r.b ? `: ${r.b}` : ''}`).join('\n')}`).join('\n\n');
  const held = life.held.length ? `\n\nWritten, not sent\n${life.held.map((h) => `  ${h.kind} for ${h.to}: ${h.text}`).join('\n')}` : '';
  return { path: 'plan.txt', data: Buffer.from(`${d.title}\n${d.summary}\n\n${body}${held}\n`) };
}

export function span(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 90) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} minutes`;
  if (m >= 2850) return `${Math.round(m / 1440)} days`;
  return `${(m / 60).toFixed(m < 600 ? 1 : 0).replace(/\.0$/, '')} hours`;
}
