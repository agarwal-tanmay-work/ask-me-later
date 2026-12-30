// The web server: turns requests into calls on the hub, and nothing else.
//
// No framework. It is short enough to read in one sitting, which matters for something that faces the internet and
// spends money.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { ServiceError } from './connectors/gateway.ts';
import type { Person } from './connectors/workos.ts';
import type { Ev, Whisper } from './events.ts';
import { span, type Hub, type Visitor } from './hub.ts';
import { Brake } from './limits.ts';
import { No } from './run.ts';

export type WebOptions = {
  hub: Hub;
  /** The folder with the page in it. */
  dir: string;
  /** What to tell the page about each connector. */
  connectors: { name: string; does: string; on: boolean }[];
  /** Guards the doors that only this computer's own alarm clock may use. */
  inside: string;
  telegramSecret?: string;
  source?: string;
  /** The owner's shared Box folder, for anybody who wants to see the real thing. */
  boxLink?: string;
  film?: string;
};

class Stop extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8',
};

/** Our own page. It loads nothing from anywhere else, and only shows frames from here and from the copies. */
const PAGE_POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self' data:", "media-src 'self' blob:",
  "connect-src 'self'", "frame-src 'self'", "manifest-src 'self'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'self'",
].join('; ');

/** Pages a model wrote. They can look like anything. They can't run scripts, send anything or act as part of this site. */
const WORK_POLICY = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

const DAY = 86_400;

export async function serve(o: WebOptions, port: number, host = '0.0.0.0'): Promise<{ server: Server; port: number; close(): Promise<void> }> {
  const { hub } = o;
  const statics = await loadStatics(o.dir);
  // Sites that show a picture beside a link want its whole address, and only this hub knows what that is.
  const front = statics.get('/index.html');
  if (front) front.data = Buffer.from(front.data.toString().replace('content="/og.png"', `content="${hub.o.base}/og.png"`));
  const small = new Brake(90, 60_000);
  const costly = new Brake(12, 60_000);
  const watching = new Set<ServerResponse>();

  // ---- who is asking -----------------------------------------------------------------------------------------

  function visitor(req: IncomingMessage, res: ServerResponse): Visitor {
    const jar = cookies(req);
    let id = /^[\w-]{16,40}$/.test(jar.aml_v ?? '') ? jar.aml_v! : '';
    if (!id) {
      id = randomBytes(15).toString('base64url');
      setCookie(res, req, 'aml_v', id, 90 * DAY);
    }
    // Only believe the platform's word about addresses when the request really came through the platform. If it
    // doesn't say, go by the browser: counting everybody as one visitor would shut the page after six people.
    const said = outside(req) ? one(req.headers['fly-client-ip'] ?? req.headers['x-forwarded-for']) ?? `browser-${id}` : null;
    return { id, from: said ?? req.socket.remoteAddress ?? 'somewhere', me: hub.o.seal.read<Person>(jar.aml_me) };
  }

  const home = new URL(hub.o.base).host;

  /** Another site can make a visitor's browser send a request here, but it can't hide where that came from. */
  function sameSite(req: IncomingMessage) {
    // Browsers write this one themselves and no page can change it, so where there is one it settles the matter.
    const site = one(req.headers['sec-fetch-site']);
    if (site) { if (site === 'same-origin' || site === 'none') return; throw new Stop(403, 'That came from another site.'); }
    const { origin } = req.headers;
    if (!origin) return; // not a browser
    const from = URL.canParse(origin) ? new URL(origin).host : '';
    if (![req.headers.host, one(req.headers['x-forwarded-host']), home].includes(from)) throw new Stop(403, 'That came from another site.');
  }

  function inside(req: IncomingMessage) {
    const got = Buffer.from(String(req.headers['x-inside'] ?? ''));
    const want = Buffer.from(o.inside);
    if (outside(req) || got.length !== want.length || !timingSafeEqual(got, want)) throw new Stop(404, 'Nothing here.');
  }

  // ---- routes --------------------------------------------------------------------------------------------------

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://hub');
    const p = url.pathname;
    const get = req.method === 'GET' || req.method === 'HEAD';

    if (get && p === '/healthz') { res.setHeader('access-control-allow-origin', '*'); return json(res, 200, { ok: true }); } // the copy of this page that is only files looks here
    if (get && (p === '/' || /^\/r\/[\w-]{1,40}$/.test(p))) {
      visitor(req, res);
      return file(req, res, statics.get('/index.html')!, { 'content-security-policy': PAGE_POLICY });
    }
    if (get && statics.has(p) && p !== '/index.html') return file(req, res, statics.get(p)!);

    const work = /^\/(life|site)\/([\w-]{1,40})(?:\/(L\d+))?\/(.*)$/.exec(p);
    if (get && work) return made(req, res, work[1] === 'site', work[2]!, work[3] ?? null, decodeURIComponent(work[4]!));
    const given = /^\/given\/(\w+)\/(.+)$/.exec(p);
    if (get && given) return handed(req, res, given[1]!, decodeURIComponent(given[2]!));

    if (p.startsWith('/auth/') && get) return auth(req, res, p, url);
    if (p === '/telegram' && req.method === 'POST') return telegram(req, res);
    if (p.startsWith('/inside/') && req.method === 'POST') return alarm(req, res, p);
    if (p.startsWith('/api/')) return api(req, res, p.slice(5), url, get);
    throw new Stop(404, 'There is nothing at that address.');
  }

  async function api(req: IncomingMessage, res: ServerResponse, p: string, url: URL, get: boolean) {
    const v = visitor(req, res);
    if (get && p === 'state') return json(res, 200, await state(v));
    const at = /^runs\/([\w-]{1,40})(?:\/(\w+))?$/.exec(p);

    if (get && at?.[2] === 'events') return watch(req, res, at[1]!, Number(url.searchParams.get('after') ?? req.headers['last-event-id'] ?? 0));
    if (get && at?.[2] === 'log') {
      const got = await hub.log(at[1]!);
      if (!got) throw new Stop(404, 'There is no such run.');
      return json(res, 200, { id: at[1], at: got.meta.at, going: hub.isGoing(at[1]!), log: got.log });
    }
    if (get && at?.[2] === 'speak') {
      if (!costly.ok(v.from)) throw new Stop(429, 'Give it a moment.');
      const life = url.searchParams.get('life') ?? 'L0';
      const q = ((await hub.log(at[1]!))?.log.find((e) => e.type === 'asked' && e.life === life) as (Ev & { type: 'asked' }) | undefined)?.question;
      const done = q ? null : ((await hub.log(at[1]!))?.log.find((e) => e.type === 'finished' && e.life === life) as (Ev & { type: 'finished' }) | undefined);
      if (!q && !done) throw new Stop(404, 'Nothing was asked there.');
      const { audio, type } = await hub.speak(q ? `${q.ask} ${q.options.map((x) => x.label).join(', or ')}?` : `Good news. That one is already done. I finished it ${span(Date.now() - done!.at)} ago.`);
      res.writeHead(200, { 'content-type': type, 'content-length': audio.length, 'cache-control': 'private, max-age=3600' });
      return res.end(audio);
    }

    if (get && p === 'memory') {
      if (!costly.ok(v.from)) throw new Stop(429, 'Give it a moment.');
      const words = (url.searchParams.get('q') ?? '').trim().slice(0, 200), key = url.searchParams.get('job') ?? '';
      if (!words || !hub.o.demos.has(key)) throw new Stop(422, 'Type something it might remember.');
      return json(res, 200, { kind: hub.o.services.memory.kind, found: await hub.recall(v, key, words) });
    }

    if (req.method !== 'POST') throw new Stop(get ? 404 : 405, 'There is nothing at that address.');
    sameSite(req);
    if (!small.ok(v.from)) throw new Stop(429, 'That’s a lot of clicking. Give it a moment.');

    if (p === 'runs') {
      const b = await body<{ job?: unknown; ask?: unknown }>(req);
      return json(res, 201, await hub.start(v, { ...(typeof b.job === 'string' ? { job: b.job } : {}), ...(typeof b.ask === 'string' ? { ask: b.ask } : {}) }));
    }
    if (!at?.[2]) throw new Stop(404, 'There is nothing at that address.');
    const [, id, what] = at as unknown as [string, string, string];
    const key = one(req.headers['x-run-key']);
    const by = v.me?.name ?? 'you';

    if (what === 'say') {
      if (!costly.ok(v.from)) throw new Stop(429, 'Give it a moment.');
      allowed(id, v, key); // one breath can answer several questions, so being asked one of them isn't enough
      const type = String(req.headers['content-type'] ?? '');
      const words = type.startsWith('audio/') ? await hub.listen(hub.get(id), await raw(req, 4_000_000), type) : String((await body<{ text?: unknown }>(req)).text ?? '').slice(0, 400);
      if (!words.trim()) throw new Stop(422, 'I didn’t catch anything. Try again, or type it.');
      return json(res, 200, hub.say(hub.get(id), words, by));
    }

    if (what === 'hear') {
      if (!costly.ok(v.from)) throw new Stop(429, 'Give it a moment.');
      const type = String(req.headers['content-type'] ?? ''), from = url.searchParams.get('life') ?? 'L0';
      const said = type.startsWith('audio/') ? { audio: await raw(req, 4_000_000), type } : String((await body<{ text?: unknown }>(req)).text ?? '').slice(0, 400);
      return json(res, 200, await hub.hear(id, from, said));
    }

    const b = await body<{ life?: unknown; answer?: unknown }>(req);
    const life = typeof b.life === 'string' ? b.life : 'L0';
    // Somebody who was asked one question may answer that question. Nothing else on this run is theirs to do.
    allowed(id, v, key, what === 'answer' ? life : undefined);
    const run = hub.get(id);
    if (what === 'later') { run.later(life); return json(res, 200, { ok: true }); }
    if (what === 'answer') return json(res, 200, { life: run.answer(life, String(b.answer ?? ''), by).id });
    if (what === 'again') { run.again(life); return json(res, 200, { ok: true }); }
    if (what === 'real') return json(res, 200, { sent: await run.makeReal() });
    if (what === 'pin') {
      if (!hub.isOwner(v.me)) throw new Stop(403, 'Only the owner can do that.');
      await hub.pin(id);
      return json(res, 200, { ok: true });
    }
    throw new Stop(404, 'There is nothing at that address.');
  }

  function allowed(id: string, v: Visitor, key: string | undefined, life?: string) {
    hub.get(id);
    if (!hub.may(id, v, key, life)) throw new Stop(403, 'You can watch this one. Only the person who started it can answer.');
  }

  async function state(v: Visitor) {
    const { services: s, computers, brain } = hub.o;
    if (!hub.busyRuns) void brain.wake?.();
    return {
      computers: computers.kind, most: computers.most, brain: brain.name, own: hub.canOwn, voice: Boolean(s.deepgram), memory: s.memory.kind,
      demos: [...hub.o.demos.values()].map(({ key, title, blurb, ask, files, page }) => ({ key, title, blurb, ask, files, page })),
      recordings: await hub.recordings(), connectors: o.connectors, guesses: hub.guesses, source: o.source ?? null, box: o.boxLink ?? null, film: o.film ?? null,
      rests: brain.restsUntil ?? 0, busy: hub.busyRuns, limits: hub.o.limits,
      login: Boolean(s.workos), me: v.me ? { name: v.me.name, email: v.me.email, owner: hub.isOwner(v.me), jobs: await hub.jobsOf(v.me) } : null,
    };
  }

  // ---- watching ------------------------------------------------------------------------------------------------

  /** Everything that has happened, then everything that happens. A page that drops off asks for what it missed. */
  async function watch(req: IncomingMessage, res: ServerResponse, id: string, after: number) {
    const got = await hub.log(id);
    if (!got) throw new Stop(404, 'There is no such run.');
    if (watching.size > 400) throw new Stop(503, 'Too many people are watching. Try again in a minute.');
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    const tell = (e: Ev | Whisper) => { res.write(`${'n' in e ? `id: ${e.n}\n` : ''}data: ${JSON.stringify(e)}\n\n`); };
    res.write('retry: 1500\n\n');
    for (const e of got.log) if (e.n > after) tell(e);
    if (!hub.isGoing(id)) return res.end('event: over\ndata: {}\n\n');
    const stop = hub.get(id).listen(tell);
    const beat = setInterval(() => res.write(': still here\n\n'), 15_000);
    watching.add(res);
    req.on('close', () => { stop(); clearInterval(beat); watching.delete(res); });
  }

  // ---- what the agent made ---------------------------------------------------------------------------------------

  async function made(req: IncomingMessage, res: ServerResponse, site: boolean, id: string, life: string | null, name: string) {
    const got = await hub.log(id);
    if (!got) throw new Stop(404, 'There is no such run.');
    if (site) {
      const real = got.log.findLast((e) => e.type === 'real');
      if (!real) throw new Stop(404, 'Nothing has been published here.');
      life = real.life;
    }
    if (!life) throw new Stop(404, 'Which version?');
    const done = got.log.findLast((e) => e.type === 'finished' && e.life === life) as (Ev & { type: 'finished' }) | undefined;
    if (!done) throw new Stop(404, 'That version isn’t finished.');
    const want = name || done.done.page;
    if (!want) throw new Stop(404, 'That version is a plan, not a page.');
    const data = done.files.some((f) => f.path === want) ? await hub.o.store.shelf(id, life, want) : await hub.kit(got.meta.key, want);
    if (!data) throw new Stop(404, 'That version has no such file.');
    // Its pages live in a sandbox with no origin of its own, so its fonts count as coming from another site.
    send(req, res, data, want, { 'content-security-policy': WORK_POLICY, 'access-control-allow-origin': '*', 'cache-control': name ? 'public, max-age=300' : 'no-cache' });
  }

  /** The files a demo starts with, so anyone can check what the agent was really given. */
  async function handed(req: IncomingMessage, res: ServerResponse, key: string, name: string) {
    const demo = hub.o.demos.get(key);
    const { demoFile } = await import('./jobs.ts');
    const data = demo?.files.includes(name) ? await demoFile(demo, name) : null;
    if (!data) throw new Stop(404, 'There is no such file.');
    send(req, res, data, name.replace(/\.\w+$/, '.txt'), { 'cache-control': 'public, max-age=300' });
  }

  // ---- signing in ------------------------------------------------------------------------------------------------

  async function auth(req: IncomingMessage, res: ServerResponse, p: string, url: URL) {
    const { workos } = hub.o.services;
    const back = /^\/(?!\/)[\w/-]*$/.test(url.searchParams.get('back') ?? '') ? url.searchParams.get('back')! : '/';
    if (p === '/auth/out') { setCookie(res, req, 'aml_me', '', 0); return go(res, back); }
    if (!workos) throw new Stop(404, 'Signing in isn’t set up on this hub.');
    if (p === '/auth/in') {
      const to = workos.start(`${hub.o.base}/auth/callback`, back);
      setCookie(res, req, 'aml_state', new URL(to).searchParams.get('state')!, 600);
      return go(res, to);
    }
    if (p === '/auth/callback') {
      const state = url.searchParams.get('state') ?? '';
      // The browser that finishes signing in has to be the one that started.
      if (!state || cookies(req).aml_state !== state) throw new Stop(400, 'That sign-in was started somewhere else. Go back and try again.');
      setCookie(res, req, 'aml_state', '', 0);
      const code = url.searchParams.get('code');
      if (!code) return go(res, '/');
      const { person, back: to } = await workos.finish(code, state);
      setCookie(res, req, 'aml_me', hub.o.seal.sign(person, 14 * DAY), 14 * DAY);
      return go(res, to);
    }
    throw new Stop(404, 'There is nothing at that address.');
  }

  // ---- the phone and the alarm clock --------------------------------------------------------------------------------

  async function telegram(req: IncomingMessage, res: ServerResponse) {
    const got = Buffer.from(String(req.headers['x-telegram-bot-api-secret-token'] ?? ''));
    const want = Buffer.from(o.telegramSecret ?? '');
    if (!want.length || got.length !== want.length || !timingSafeEqual(got, want)) throw new Stop(404, 'Nothing here.');
    const update = await body<unknown>(req);
    json(res, 200, { ok: true });
    await hub.tapped(update).catch((e: Error) => console.error(`telegram: ${e.message}`));
  }

  /** The caller stays connected until the work is done, and that is what keeps this Sprite awake for it. */
  async function alarm(req: IncomingMessage, res: ServerResponse, p: string) {
    inside(req);
    if (p === '/inside/night') {
      const said = await hub.night();
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.write(`${said.join('\n')}\n`);
      while (hub.busyRuns && !res.destroyed) { res.write('.'); await new Promise((r) => setTimeout(r, 2000)); }
      return res.end('\nEverything is settled.\n');
    }
    if (p === '/inside/morning') return json(res, 200, { said: await hub.morning() });
    if (p === '/inside/sweep') { await hub.sweep(); return json(res, 200, { ok: true }); }
    if (p === '/inside/rest') { await hub.rest(); return json(res, 200, { ok: true }); }
    if (p === '/inside/stop') { await hub.drop(String((await body<{ id: unknown }>(req)).id)); return json(res, 200, { ok: true }); }
    if (p === '/inside/start') return json(res, 201, await hub.start({ id: 'inside', from: 'inside', me: hub.o.owner ? { email: hub.o.owner.toLowerCase(), name: 'owner' } : null }, await body(req)));
    if (p === '/inside/pin') { await hub.pin(String((await body<{ id: unknown }>(req)).id)); return json(res, 200, { ok: true }); }
    throw new Stop(404, 'Nothing here.');
  }

  // ---- listening ---------------------------------------------------------------------------------------------------

  const server = createServer((req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
    handle(req, res).catch((e: Error) => {
      const [status, text] = e instanceof Stop ? [e.status, e.message] : e instanceof No ? [409, e.message]
        : e instanceof URIError ? [400, 'That address doesn’t make sense.']
        : e instanceof ServiceError ? [502, 'One of the connected services didn’t answer. Try again.'] : [500, 'Something broke. It has been written down.'];
      if (status >= 500) console.error(e);
      if (res.headersSent) return res.destroy();
      if (req.headers.accept?.includes('text/html') && !req.url?.startsWith('/api/')) {
        res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
        return res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${status}</title><body style="font:18px/1.5 system-ui;max-width:32rem;margin:20vh auto;padding:0 24px"><h1 style="font-size:28px">${text}</h1><p><a href="/">Back to the start</a></p></body></html>`);
      }
      json(res, status, { error: text });
    });
  });
  server.requestTimeout = 60_000;
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(port, host, ok); });
  return {
    server, port: (server.address() as { port: number }).port,
    close: () => new Promise((r) => { for (const w of watching) w.destroy(); server.close(() => r()); server.closeAllConnections(); }),
  };
}

// ---- small things ----------------------------------------------------------------------------------------------------

type Static = { data: Buffer; type: string; tag: string; path: string };

/** The page is small, so it is read once and kept. Its files are named only by us, so nothing else can be asked for. */
async function loadStatics(dir: string): Promise<Map<string, Static>> {
  const out = new Map<string, Static>();
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const full = path.join(e.parentPath, e.name);
    const data = await readFile(full);
    const at = `/${path.relative(dir, full).replaceAll('\\', '/')}`;
    out.set(at, { data, path: at, type: TYPES[path.extname(e.name)] ?? 'application/octet-stream', tag: `"${createHash('sha256').update(data).digest('hex').slice(0, 20)}"` });
  }
  return out;
}

function file(req: IncomingMessage, res: ServerResponse, f: Static, extra: Record<string, string> = {}) {
  const head = { ...extra, etag: f.tag, 'cache-control': f.type.startsWith('font/') ? 'public, max-age=31536000, immutable' : 'no-cache' };
  if (req.headers['if-none-match'] === f.tag) { res.writeHead(304, head); return res.end(); }
  res.writeHead(200, { ...head, 'content-type': f.type, 'content-length': f.data.length });
  res.end(req.method === 'HEAD' ? undefined : f.data);
}

function send(req: IncomingMessage, res: ServerResponse, data: Buffer, name: string, extra: Record<string, string>) {
  res.writeHead(200, { ...extra, 'content-type': TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream', 'content-length': data.length });
  res.end(req.method === 'HEAD' ? undefined : data);
}

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

function go(res: ServerResponse, to: string) {
  res.writeHead(303, { location: to, 'cache-control': 'no-store' });
  res.end();
}

/**
 * Did this come in from the internet, through Fly.io? The platform writes these headers on every such request and
 * throws away any that a caller sends. Which ones depends on the address: a Sprite's short one leaves out the last.
 */
const outside = (req: IncomingMessage) => ['x-sprite-org-id', 'x-sprite-ref', 'x-sprite-id', 'x-sprite-public-internet'].some((h) => req.headers[h] !== undefined);

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.split(',')[0]?.trim();

function cookies(req: IncomingMessage): Record<string, string> {
  return Object.fromEntries((req.headers.cookie ?? '').split(/; */).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
}

function setCookie(res: ServerResponse, req: IncomingMessage, name: string, value: string, seconds: number) {
  const secure = outside(req) || one(req.headers['x-forwarded-proto']) === 'https' ? '; Secure' : '';
  const had = res.getHeader('set-cookie');
  res.setHeader('set-cookie', [...(Array.isArray(had) ? had : had ? [String(had)] : []), `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure}`]);
}

async function raw(req: IncomingMessage, most: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    n += c.length;
    if (n > most) throw new Stop(413, 'That’s too long.');
    parts.push(c);
  }
  return Buffer.concat(parts);
}

async function body<T>(req: IncomingMessage): Promise<T> {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new Stop(415, 'Send JSON.');
  try {
    const v = JSON.parse((await raw(req, 64_000)).toString('utf8')) as T;
    if (typeof v === 'object' && v !== null) return v;
  } catch (e) {
    if (e instanceof Stop) throw e;
  }
  throw new Stop(400, 'That is not JSON.');
}
