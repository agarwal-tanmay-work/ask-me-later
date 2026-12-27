// Stand-in computers: a folder each, with the same copy.ts inside that runs on a real Sprite.
// Used by the tests and by rehearsal mode. The page always says so when these are in use.

import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { startCopy, type RunningCopy } from '../../copy/copy.ts';
import { Lost, Said, type Computers } from './types.ts';

type Box = { dir: string; up: RunningCopy | null };

/** Windows can hold on to a file for a moment after it is closed. */
const GONE = { recursive: true, force: true, maxRetries: 8, retryDelay: 40 } as const;

export class Folders implements Computers {
  readonly kind = 'folders';
  readonly most: number;
  private root: string;
  private boxes = new Map<string, Box>();
  /** Tests set this to make a computer die at a chosen moment. */
  onAsk: ((name: string, path: string) => Promise<void> | void) | null = null;

  constructor(root: string, most = 8) {
    this.root = root;
    this.most = most;
  }

  /** After a restart: find the folders that were left behind. Like a Sprite, each one wakes when it is next needed. */
  async open() {
    for (const name of await readdir(this.root).catch(() => [] as string[])) {
      const dir = path.join(this.root, name);
      if (!this.boxes.has(name) && (await stat(path.join(dir, 'life')).catch(() => null))) this.boxes.set(name, { dir, up: null });
    }
  }

  private box(name: string): Box {
    const b = this.boxes.get(name);
    if (!b) throw new Lost(`There is no computer called ${name}.`);
    return b;
  }

  private home = (b: Box) => path.join(b.dir, 'life');
  private saved = (b: Box, label: string) => path.join(b.dir, 'saves', label);

  private async start(name: string, b: Box) {
    b.up = await startCopy({ home: this.home(b), name, flush: false });
  }

  private async stop(b: Box) {
    await b.up?.close();
    b.up = null;
  }

  async first(name: string) {
    const b: Box = { dir: path.join(this.root, name), up: null };
    await rm(b.dir, GONE);
    await mkdir(this.home(b), { recursive: true });
    this.boxes.set(name, b);
    await this.start(name, b);
    return name;
  }

  async save(name: string, label: string) {
    const b = this.box(name);
    await cp(this.home(b), this.saved(b, label), { recursive: true });
  }

  async copy(from: string, label: string, to: string) {
    const src = this.saved(this.box(from), label);
    const b: Box = { dir: path.join(this.root, to), up: null };
    await rm(b.dir, GONE);
    await cp(src, this.home(b), { recursive: true });
    this.boxes.set(to, b);
    await this.start(to, b);
  }

  async rewind(name: string, label: string) {
    const b = this.box(name);
    await this.stop(b);
    await rm(this.home(b), GONE);
    await cp(this.saved(b, label), this.home(b), { recursive: true });
    await this.start(name, b);
  }

  async destroy(name: string) {
    const b = this.boxes.get(name);
    if (!b) return;
    this.boxes.delete(name);
    await this.stop(b);
    await rm(b.dir, GONE);
  }

  /** Pull the plug without warning, then switch it back on. The disk is all that survives, as on a real machine. */
  async powerCut(name: string) {
    const b = this.box(name);
    await this.stop(b);
    await this.start(name, b);
  }

  async ask<T>(name: string, method: 'GET' | 'POST', p: string, body?: unknown): Promise<T> {
    await this.onAsk?.(name, p);
    const res = await this.fetch(name, p, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = (await res.json()) as T & { error?: string };
    if (!res.ok) throw new Said(res.status, data.error ?? `status ${res.status}`);
    return data;
  }

  async file(name: string, p: string) {
    const res = await this.fetch(name, `/file/${encodeURIComponent(p)}`, {});
    if (!res.ok) throw new Said(res.status, `No ${p} on ${name}.`);
    return Buffer.from(await res.arrayBuffer());
  }

  private async fetch(name: string, p: string, init: RequestInit) {
    const b = this.box(name);
    if (!b.up) await this.start(name, b);
    return fetch(`http://127.0.0.1:${b.up!.port}${p}`, init).catch((e: Error) => {
      throw new Lost(`${name} did not answer: ${e.message}`);
    });
  }

  address(name: string) {
    const up = this.boxes.get(name)?.up;
    return up ? `http://127.0.0.1:${up.viewPort}/` : null;
  }

  async close() {
    await Promise.all([...this.boxes.values()].map((b) => this.stop(b)));
  }
}
