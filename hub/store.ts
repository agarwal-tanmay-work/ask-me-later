// What the hub keeps on its own disk: each run's events, and the files its versions finished with.
//
// A run that is over is a recording. The repository ships a few in ../recordings, laid out exactly the same way,
// so there is something to watch before anybody has started anything. Their ids begin with `rec-`.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Ev } from './events.ts';

export type Meta = {
  id: string;
  /** Which demo this is, or `own`. */
  key: string;
  title: string;
  ask: string;
  at: number;
  /** Started by the owner of this hub, so it may send things. */
  mine: boolean;
  /** Whose past decisions to go by, the person's own first. */
  minds: string[];
  /** Who started it, if they were signed in. */
  by?: string;
  /** The Box folder the files came from. */
  folder?: string;
  /** Its computers have been given back. */
  closed?: boolean;
};

export class Store {
  readonly dir: string;
  private shipped: string | null;
  private lines = new Map<string, Promise<unknown>>();

  constructor(dir: string, shipped?: string) {
    this.dir = path.resolve(dir);
    this.shipped = shipped ? path.resolve(shipped) : null;
  }

  private run = (id: string) => (id.startsWith('rec-') && this.shipped ? path.join(this.shipped, plain(id.slice(4))) : path.join(this.dir, 'runs', plain(id)));

  async save(meta: Meta) {
    await mkdir(this.run(meta.id), { recursive: true });
    await writeFile(path.join(this.run(meta.id), 'meta.json'), JSON.stringify(meta));
  }

  /** Written in order, one at a time, without holding up the run. */
  append(id: string, ev: Ev) {
    const next = (this.lines.get(id) ?? Promise.resolve()).then(() => appendFile(path.join(this.run(id), 'events.jsonl'), JSON.stringify(ev) + '\n'));
    this.lines.set(id, next.catch((e: Error) => console.error(`could not save an event of ${id}: ${e.message}`)));
  }

  flush = (id: string) => this.lines.get(id) ?? Promise.resolve();

  async load(id: string): Promise<{ meta: Meta; log: Ev[] } | null> {
    try {
      const meta = JSON.parse(await readFile(path.join(this.run(id), 'meta.json'), 'utf8')) as Meta;
      const text = await readFile(path.join(this.run(id), 'events.jsonl'), 'utf8').catch(() => '');
      const log: Ev[] = [];
      for (const l of text.split('\n')) {
        if (!l) continue;
        try { log.push(JSON.parse(l) as Ev); } catch { break; } // the last line may have been cut off by a crash
      }
      return { meta, log };
    } catch {
      return null;
    }
  }

  async list(): Promise<Meta[]> {
    const ids = await readdir(path.join(this.dir, 'runs')).catch(() => [] as string[]);
    const all = await Promise.all(ids.map((id) => readFile(path.join(this.run(id), 'meta.json'), 'utf8').then((t) => JSON.parse(t) as Meta).catch(() => null)));
    return all.filter((m): m is Meta => m !== null).sort((a, b) => b.at - a.at);
  }

  async shelve(id: string, life: string, files: { path: string; data: Buffer }[]) {
    for (const f of files) {
      const to = this.on(id, life, f.path);
      await mkdir(path.dirname(to), { recursive: true });
      await writeFile(to, f.data);
    }
  }

  shelf = (id: string, life: string, file: string) => readFile(this.on(id, life, file)).catch(() => null);

  private on(id: string, life: string, file: string) {
    const root = path.join(this.run(id), 'shelf', plain(life));
    const full = path.resolve(root, file.replace(/^\/+/, ''));
    if (full !== root && !full.startsWith(root + path.sep)) throw new Error('outside the shelf');
    return full;
  }

  remove = (id: string) => rm(this.run(id), { recursive: true, force: true });

  /** Small facts that should survive a restart, such as which Box folders are done. */
  async note<T>(name: string, value?: T): Promise<T | null> {
    const file = path.join(this.dir, `${plain(name)}.json`);
    if (value !== undefined) {
      await mkdir(this.dir, { recursive: true });
      await writeFile(file, JSON.stringify(value));
      return value;
    }
    return readFile(file, 'utf8').then((t) => JSON.parse(t) as T).catch(() => null);
  }
}

const plain = (s: string) => {
  if (!/^[\w-]{1,80}$/.test(s)) throw new Error('bad name');
  return s;
};

/** Signs small tokens: who is signed in, and which question a link is for. The secret never leaves this disk. */
export class Seal {
  private key: Buffer;

  private constructor(key: Buffer) {
    this.key = key;
  }

  static async open(dir: string): Promise<Seal> {
    const file = path.join(dir, 'seal.key');
    try {
      return new Seal(await readFile(file));
    } catch {
      const key = randomBytes(32);
      await mkdir(dir, { recursive: true });
      await writeFile(file, key, { mode: 0o600 });
      return new Seal(key);
    }
  }

  private mark = (body: string) => createHmac('sha256', this.key).update(body).digest('base64url');

  /** A password for one particular door. Always the same on this disk, and no use anywhere else. */
  secret = (door: string) => this.mark(`door:${door}`);

  sign(data: object, seconds: number): string {
    const body = Buffer.from(JSON.stringify({ ...data, exp: Math.floor(Date.now() / 1000) + seconds })).toString('base64url');
    return `${body}.${this.mark(body)}`;
  }

  read<T>(token: string | undefined): T | null {
    const [body, mark] = (token ?? '').split('.');
    if (!body || !mark) return null;
    const want = Buffer.from(this.mark(body));
    const got = Buffer.from(mark);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    const data = JSON.parse(Buffer.from(body, 'base64url').toString()) as T & { exp: number };
    return data.exp > Date.now() / 1000 ? data : null;
  }
}
