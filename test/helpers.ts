import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import type { Block, Held, Msg } from '../copy/types.ts';
import type { Brain, Thought } from '../hub/brains/types.ts';
import { Folders } from '../hub/computers/folders.ts';
import type { Ev, Sent } from '../hub/events.ts';
import { Run, type Deps, type Job, type Policy } from '../hub/run.ts';

let calls = 0;
export const use = (name: string, input: unknown): Block => ({ type: 'tool_use', id: `t${++calls}`, name, input });

/** How many replies this mind has given, and what the owner has told it. Like a real model, it only sees messages. */
export function look(messages: Msg[]) {
  const said: string[] = [];
  let turns = 0;
  for (const m of messages) {
    if (m.role === 'assistant') turns++;
    if (m.role !== 'user' || typeof m.content === 'string') continue;
    for (const b of m.content) {
      const hit = /^The owner (?:chose: (.*?)\. \(|said something else: (.*)$)/s.exec(String(b.content ?? ''));
      if (hit) said.push(hit[1] ?? hit[2]!);
    }
  }
  return { turns, said };
}

/** A small, exact stand-in for a model: groundwork, then a question, then work, `depth` times over. */
export class Puppet implements Brain {
  readonly name = 'puppet';
  thoughts = 0;
  depth: number;
  usd: number;
  /** Tests hook this to misbehave at a chosen moment. */
  before: ((t: Thought) => Promise<Block[] | void> | Block[] | void) | null = null;

  constructor(depth = 3, usd = 0.001) {
    this.depth = depth;
    this.usd = usd;
  }

  async think(t: Thought) {
    this.thoughts++;
    const odd = await this.before?.(t);
    if (odd) return { content: odd, usd: this.usd };
    const { turns, said } = look(t.messages);
    const path = said.join('+') || 'start';
    // Each stretch between questions takes two replies: write something, then ask or finish.
    if (turns % 2 === 0) return { content: [use('write_file', { path: `part-${said.length}.txt`, text: `${path} #${said.length}` })], usd: this.usd };
    if (said.length < this.depth) {
      return {
        content: [use('ask_owner', {
          ask: `Question ${said.length + 1} after ${path}?`, why: 'Because of what I found.', topic: 'taste',
          options: [{ label: `A${said.length + 1}`, means: 'the first way' }, { label: `B${said.length + 1}`, means: 'the second way' }],
        })],
        usd: this.usd,
      };
    }
    return {
      content: [
        use('hold_action', { kind: 'message', to: 'Asha', text: `about ${path}` }),
        use('finish', { title: `Plan ${path}`, summary: 'Done.', sections: [{ kind: 'list', heading: 'Path', rows: said.map((s) => ({ a: s, b: '' })) }] }),
      ],
      usd: this.usd,
    };
  }
}

export const job: Job = {
  key: 'test', title: 'A test', ask: 'Do the thing', system: 'Be good.',
  begin: async () => ({ messages: [{ role: 'user', content: 'Do the thing' }], files: [{ path: 'notes/owner.md', base64: Buffer.from('private').toString('base64') }] }),
};

export const policy = (over: Partial<Policy> = {}): Policy => ({
  finishAll: true, keep: 4, graceMs: 0, minQuestions: 0, maxQuestions: 3, maxOptions: 3, maxUsd: 1, maxTurns: 40, maxMs: 60_000, ...over,
});

export type Rig = { run: Run; computers: Folders; brain: Puppet; sent: Held[]; shelf: Map<string, string>; of(...answers: string[]): string };

export async function rig(t: TestContext, o: { id?: string; most?: number; depth?: number; policy?: Partial<Policy>; deps?: Partial<Deps>; brain?: Puppet } = {}): Promise<Rig> {
  const dir = await mkdtemp(path.join(tmpdir(), 'aml-'));
  const computers = new Folders(dir, o.most ?? 8);
  const brain = o.brain ?? new Puppet(o.depth ?? 3);
  const sent: Held[] = [];
  const shelf = new Map<string, string>();
  const run = new Run(o.id ?? 't1', job, policy(o.policy), {
    computers, brain,
    guess: async (q) => q.options.map((_, i) => ({ p: i === 0 ? 0.7 : 0.3, because: null })),
    shelve: async (life, files) => { for (const f of files) shelf.set(`${life}/${f.path}`, f.data.toString()); },
    send: async (held): Promise<Sent[]> => { sent.push(...held); return held.map((h) => ({ kind: h.kind, to: h.to, ok: true, note: 'sent' })); },
    grumble: () => {},
    ...o.deps,
  });
  t.after(async () => {
    await run.stop();
    await computers.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const of = (...answers: string[]) => {
    const l = [...run.lives.values()].find((x) => x.path.join('|') === answers.join('|'));
    if (!l) throw new Error(`no life for ${answers.join(' > ')}`);
    return l.id;
  };
  return { run, computers, brain, sent, shelf, of };
}

export function until(run: Run, what: string, test: () => boolean, ms = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (test()) return resolve();
    const end = (f: () => void) => { clearInterval(every); clearTimeout(t); f(); };
    const every = setInterval(() => { if (test()) end(resolve); }, 10);
    const t = setTimeout(() => end(() => reject(new Error(`waited too long for: ${what}\n${tell(run)}`))), ms);
  });
}

export const settled = (run: Run) => until(run, 'the run to settle', () => run.idle);
export const finished = (run: Run) => [...run.lives.values()].filter((l) => l.state === 'finished');
export const events = <T extends Ev['type']>(run: Run, type: T) => run.log.filter((e): e is Extract<Ev, { type: T }> => e.type === type);
const tell = (run: Run) => [...run.lives.values()].map((l) => `${l.id} ${l.state} ${l.path.join('>')} on ${l.box}`).join('\n');
