// Real computers: Fly.io Sprites.
//
// The hub is itself a Sprite. It has been granted the right to checkpoint, fork, restore and destroy Sprites that
// carry the label `aml-copy`, and to call their `mind` service. Those grants are the only reason any of this
// works, so there is no Fly token on any machine, including this one.
//
// Requests go to the platform over /.sprite/api.sock, the socket every Sprite has for talking about itself.

import { request } from 'node:http';
import { Full, Lost, Said, type Computers } from './types.ts';

const SOCKET = '/.sprite/api.sock';

export type SpritesOptions = {
  /** A prepared, sealed Sprite. Every job starts as a copy of it. */
  seed: string;
  /** The checkpoint on the seed to start from. */
  blank?: string;
  most: number;
  /** Organization slug, used to work out public addresses. Leave empty if the copies are private. */
  org?: string;
  /** Where the platform listens: the path of a socket, or an http address that leads to the same place. */
  api?: string;
  /** Where a copy's mind is. Overridden by rehearsals of a deploy. */
  mindUrl?: (name: string) => string;
  /**
   * For a plan with room for three Sprites and no more. The seed doesn't sit there as a template: it is the first
   * computer of every job, wiped before and after, so that there is room beside it for a real copy.
   *
   * A Sprite only keeps its last 100 checkpoints and every job makes a few, so the blank one has to be saved again
   * now and then, under a new name. This is where that name is written down.
   */
  lend?: { get(): Promise<string | null>; set(label: string): Promise<unknown> };
};

type Reply = { status: number; text: string; wait: number };

/** Errors come as {"error":{"code":…}}, as {"error":"…","code":…}, or as the last line of a stream. */
const codeOf = (text: string) => /"code"\s*:\s*"([\w.]+)"/.exec(text)?.[1] ?? '';

export class Sprites implements Computers {
  readonly kind = 'sprites';
  readonly most: number;
  private o: SpritesOptions;
  /** Nobody has used the seed since it was last wiped. */
  private clean = false;

  constructor(o: SpritesOptions) {
    this.o = o;
    this.most = o.most;
  }

  private send(name: string, action: string, body: object): Promise<Reply> {
    const at = this.o.api ?? SOCKET;
    const data = JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = request({
        ...(/^https?:/.test(at) ? { host: new URL(at).hostname, port: new URL(at).port || 80 } : { socketPath: at }),
        method: 'POST', path: `/v1/sprites/${encodeURIComponent(name)}/control/${action}`, timeout: 60_000,
        headers: { host: 'sprite', 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) },
      }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text, wait: Number(res.headers['retry-after']) * 1000 || 0 }));
        res.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('timed out')));
      req.on('error', reject);
      req.end(data);
    });
  }

  /**
   * Ask the platform for one thing, patiently. 409 is a Sprite that is busy being copied, 429 is the platform
   * asking us to slow down, 5xx is a bad moment. After a timeout the work may have been done anyway, so
   * "it already exists" on the next try means it worked.
   */
  private async control(name: string, action: 'checkpoint' | 'fork' | 'restore' | 'destroy', body: object): Promise<void> {
    let unsure = false;
    let last = '';
    for (let i = 0; i < 6; i++) {
      let r: Reply;
      try {
        r = await this.send(name, action, body);
      } catch (e) {
        unsure = true;
        last = (e as Error).message;
        await pause(400 * 2 ** i);
        continue;
      }
      // These answers can stream progress. The last line says how it ended.
      const bad = r.status < 300 ? (r.text.trim().split('\n').at(-1)?.match(/"type"\s*:\s*"error".*/)?.[0] ?? null) : r.text;
      if (bad === null) return;
      const code = codeOf(bad);
      last = `${r.status} ${bad.slice(0, 300)}`;

      // A checkpoint is named after the moment it is of, so if there is one already, it is this one.
      if (/already|exists|taken|in use/i.test(code || bad) && (action === 'checkpoint' || (action === 'fork' && unsure))) return;
      // Asking again soon won't make room. Whoever wanted this copy can carry on with the computers there are.
      // On a small plan the last job's copy may still be on its way out, so it is worth asking again before long.
      if (r.status === 402 || code === 'free_plan_limit') throw new Full(`${action} ${name}: ${last}`, this.o.lend ? 20_000 : 10 * 60_000);
      if (code === 'org_limit_exceeded' || (r.status === 429 && action === 'fork' && r.wait > 5000)) throw new Full(`${action} ${name}: ${last}`, Math.min(r.wait || 30_000, 120_000));

      const again = r.status < 300 || [409, 429, 500, 502, 503, 504].includes(r.status) || bad.includes('internal_error');
      if (!again) throw new Lost(`${action} ${name}: ${last}`);
      unsure ||= r.status >= 500;
      await pause(Math.max(400 * 2 ** i, Math.min(r.wait, 60_000)));
    }
    throw new Lost(`${action} ${name}: gave up after 6 tries. ${last}`);
  }

  async first(name: string) {
    if (this.o.lend) {
      // The self-check is another program, and uses the same Sprite. Whatever it left behind is not this job's.
      if (!this.clean || (await this.ask<{ status: string }>(this.o.seed, 'GET', '/mind')).status !== 'blank') await this.wipe();
      this.clean = false;
      return this.o.seed;
    }
    await this.copy(this.o.seed, this.o.blank ?? 'blank', name);
    return name;
  }

  /** Put the seed back to the moment before its first job, and keep that moment from being the oldest one it has. */
  private async wipe() {
    const { seed, blank = 'blank', lend } = this.o;
    const newest = await lend!.get();
    await this.wake(seed);
    // One that was made for an older version of the copies' program is no use any more.
    await this.control(seed, 'restore', { checkpoint_id: newest?.startsWith(blank) ? newest : blank });
    await this.ask(seed, 'GET', '/health');
    const label = `${blank}.${Date.now().toString(36)}`;
    await this.control(seed, 'checkpoint', { checkpoint_id: label });
    await lend!.set(label);
    this.clean = true;
  }

  save = (name: string, label: string) => this.control(name, 'checkpoint', { checkpoint_id: label });

  /**
   * A Sprite falls asleep after 30 quiet seconds, and one that is asleep can't be restored. Trying is worse than
   * useless: the platform says "Sprite not running" and then takes more than a minute to get it going again. Any
   * request wakes it, so it gets one first.
   */
  private wake = (name: string) => this.ask(name, 'GET', '/health');

  async rewind(name: string, label: string) {
    await this.wake(name);
    await this.control(name, 'restore', { checkpoint_id: label });
  }

  async copy(from: string, label: string, to: string) {
    await this.wake(from);
    await this.control(from, 'fork', { checkpoint_id: label, new_sprite_name: to });
    await this.ask(to, 'GET', '/health'); // a new copy starts out stopped and wakes on its first request
  }

  async destroy(name: string) {
    if (name === this.o.seed) return this.wipe();
    await this.control(name, 'destroy', {}).catch((e: Error) => {
      if (!/ 404 /.test(e.message)) throw e;
    });
  }

  private mind = (name: string) => this.o.mindUrl?.(name) ?? `http://mind--${name}.sprite.internal`;

  private async fetch(name: string, path: string, init: RequestInit): Promise<Response> {
    let last = '', wait = 0;
    for (let i = 0; i < 5; i++) {
      try {
        const res = await fetch(this.mind(name) + path, { ...init, signal: AbortSignal.timeout(90_000) });
        // Sent by the platform, not by the copy: it is still waking up, or has to wait its turn to.
        if (![429, 502, 503, 504].includes(res.status)) return res;
        last = `${res.status} ${(await res.text()).slice(0, 200)}`;
        wait = Number(res.headers.get('retry-after')) * 1000 || 0;
      } catch (e) {
        last = (e as Error).message;
      }
      await pause(Math.max(500 * 2 ** i, Math.min(wait, 30_000)));
    }
    throw new Lost(`${name} did not answer. ${last}`);
  }

  // Repeating a request is safe: a mind ignores a turn it has already taken in.
  async ask<T>(name: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this.fetch(name, path, {
      method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const raw = await res.text();
    let data: (T & { error?: string }) | null = null;
    try { data = JSON.parse(raw) as T & { error?: string }; } catch { /* said below */ }
    if (!res.ok) throw new Said(res.status, data?.error ?? raw.slice(0, 200));
    if (!data) throw new Lost(`${name} said something that is not JSON.`);
    return data;
  }

  async file(name: string, path: string) {
    const res = await this.fetch(name, `/file/${encodeURIComponent(path)}`, {});
    if (!res.ok) throw new Said(res.status, `No ${path} on ${name}.`);
    return Buffer.from(await res.arrayBuffer());
  }

  address = (name: string) => (this.o.org ? `https://view--${name}--default--${this.o.org}.sprites.app/` : null);

  async close() { /* Sprites put themselves to sleep. */ }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms + Math.random() * ms * 0.3));
