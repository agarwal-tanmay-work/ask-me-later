// A pretend Fly.io, on this machine, for rehearsing a whole deploy.
//
// It is strict about what the real one is strict about, going by the Sprites API's own description: it knows which
// fields each request takes and refuses the rest, a name can only be used once, a service has to be declared the way
// the documentation says, a copy inherits what a copy inherits, and nothing may touch another Sprite without a grant.
// Every Sprite is a folder. Its services are real processes, started from whatever was uploaded and registered.

import { spawn, type ChildProcess } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { FlyError, HUB, type Fly } from '../scripts/deploy.ts';
import { server } from './fakes.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
export const SHELL = ['/bin/bash', 'C:/Program Files/Git/bin/bash.exe'].find((p) => existsSync(p)) ?? null;

type Service = { endpoint?: { port: number; protocol: string }; process?: { argv?: string[]; cwd?: string; env?: Record<string, string> }; needs?: string[] };
type Sprite = {
  name: string; labels: string[]; services: Map<string, Service>; policy: string | null; public: boolean;
  saves: Map<string, Map<string, Service>>; alarms: Map<string, { timezone: string; argv: string[]; cron: string; timeout: number }>;
  running: ChildProcess[]; ports: Map<number, number>;
  /** Nobody has talked to it for a while. A request wakes it, and until then it can't be restored. */
  asleep?: boolean;
};
type Grant = { service: string; from: string; to: string };

const no = (what: string, code: string, message = code) => new FlyError(what, JSON.stringify({ type: 'error', error: { code, message } }));

export async function pretendFly(t: TestContext, o: { most?: number; nodeMissing?: boolean; alsoNeeds?: string } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'aml-fly-'));
  const sprites = new Map<string, Sprite>();
  const grants = new Map<string, Grant>();
  const lines: string[] = [];
  const connections: { id: string; provider: string; connection_type: string; access_policy: object }[] = [];
  const used: { by: string; service: string; on: string }[] = [];
  let hasNode = !o.nodeMissing;

  const disk = (name: string) => path.join(root, name);
  const real = (name: string, p: string) => path.join(disk(name), p); // where a Sprite's own path is on this machine
  const get = (what: string, name: string) => { const s = sprites.get(name); if (!s) throw no(what, 'not_found', `No Sprite called ${name}.`); return s; };
  const may = (by: Sprite, service: string, on: Sprite) => {
    used.push({ by: by.name, service, on: on.name });
    return [...grants.values()].some((g) => g.service === service && by.labels.includes(g.from) && on.labels.includes(g.to));
  };

  // ---- services --------------------------------------------------------------------------------------------

  const free = () => new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); }); });

  /** Everything on a Sprite thinks it has the machine to itself. Here they share one, so each port is moved. */
  async function start(s: Sprite) {
    await stop(s);
    for (const port of [8080, 8081, 8082]) if (!s.ports.has(port)) s.ports.set(port, await free());
    for (const [name, v] of s.services) {
      if (!v.process?.argv) continue;
      for (const n of v.needs ?? []) if (!s.services.has(n)) throw no(name, 'invalid_service', `${n} does not exist`);
      const argv = v.process.argv.map((a) => (a.startsWith('/home/') ? real(s.name, a) : a));
      if (!argv[0]!.startsWith('/')) throw no(name, 'service_start_failed', `${argv[0]} is not on a service's PATH`);
      const env: Record<string, string> = {
        PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: tmpdir(), TMP: tmpdir(), HOME: real(s.name, '/home/sprite'),
        ...Object.fromEntries(Object.entries(v.process.env ?? {}).map(([k, x]) => [k, x.startsWith('/home/') ? real(s.name, x) : x])),
        ...moved(s),
      };
      const p = spawn(process.execPath, argv.slice(1), { cwd: v.process.cwd ? real(s.name, v.process.cwd) : disk(s.name), env, stdio: ['ignore', 'pipe', 'pipe'] });
      for (const out of [p.stdout, p.stderr]) out!.on('data', (d) => { s.running.length && lines.push(`${s.name}/${name}: ${d}`); });
      s.running.push(p);
      if (v.endpoint) await listening(s.ports.get(v.endpoint.port)!, p);
    }
  }
  const moved = (s: Sprite) => ({
    PORT: String(s.ports.get(8080)), AML_VIEW_PORT: String(s.ports.get(8081)), AML_MIND_PORT: String(s.ports.get(8082)),
    AML_STAY_AWAKE: 'node --version', AML_SPRITE_API: platform.url, AML_MIND_URL: `${platform.url}/from/${s.name}/mind/{name}`,
  });
  async function listening(port: number, p: ChildProcess) {
    for (let i = 0; i < 400 && p.exitCode === null; i++) {
      if (await fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false)) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw no('service', 'service_start_timeout', lines.slice(-5).join('\n'));
  }
  async function stop(s: Sprite) {
    await Promise.all(s.running.splice(0).map((p) => new Promise<void>((r) => { if (p.exitCode !== null || p.signalCode) return r(); p.on('exit', () => r()); p.kill(); })));
  }

  // ---- the socket on the hub, and the private network ------------------------------------------------------

  const wiped = { recursive: true, force: true, maxRetries: 10, retryDelay: 60 } as const;
  const home = (n: string) => real(n, '/home'), saved = (n: string, id: string) => path.join(root, '.saves', n, id);
  const blank = (name: string, labels: string[]): Sprite => ({ name, labels, services: new Map(), policy: null, public: false, saves: new Map(), alarms: new Map(), running: [], ports: new Map() });
  async function save(s: Sprite, id: string) {
    if (!/^[a-z0-9][\w.:-]*$/i.test(id)) throw no('checkpoint', 'invalid_id');
    if (s.saves.has(id)) throw no('checkpoint', 'checkpoint_already_exists');
    s.saves.set(id, structuredClone(s.services));
    await cp(home(s.name), saved(s.name, id), { recursive: true });
  }

  const platform = await server(t, async (a) => {
    const hub = sprites.get(HUB)!;
    const refuse = (status: number, code: string, message: string) => ({ status, json: { error: { code, message } } });
    let m = /^\/v1\/sprites\/([^/]+)\/control\/(checkpoint|fork|restore|destroy)$/.exec(a.path);
    if (m) {
      const [, name, action] = m as unknown as [string, string, string];
      const on = sprites.get(name);
      if (!on) return refuse(404, 'not_found', `No Sprite called ${name}.`);
      if (!may(hub, `sprite.${action}`, on)) return refuse(403, 'forbidden', `sprite.${action} is not granted on ${name}`);
      const id = a.json.checkpoint_id as string;
      if (action === 'checkpoint') await save(on, id);
      if (action === 'fork') {
        const to = a.json.new_sprite_name as string;
        if (o.alsoNeeds && !may(hub, o.alsoNeeds, on)) return refuse(403, 'forbidden', `${o.alsoNeeds} is not granted`);
        if (!on.saves.has(id)) return refuse(404, 'not_found', `No checkpoint called ${id}.`);
        if (sprites.has(to)) return refuse(409, 'already_exists', to);
        if (sprites.size >= (o.most ?? Infinity)) return refuse(402, 'dollar_trial_limit', 'Your $1 Fly.io trial is limited to 3 sprites.');
        // The files and services come from the checkpoint. The labels and the network rules are the ones it has now.
        const copy = { ...blank(to, [...on.labels]), services: structuredClone(on.saves.get(id)!), policy: on.policy };
        sprites.set(to, copy);
        await cp(saved(name, id), home(to), { recursive: true }); // it starts out stopped, and wakes when somebody calls
      }
      if (action === 'restore') {
        if (!on.saves.has(id)) return refuse(404, 'not_found', `No checkpoint called ${id}.`);
        if (on.asleep) return refuse(409, 'sprite_not_running', 'Sprite not running.');
        await stop(on);
        await rm(home(name), wiped);
        await cp(saved(name, id), home(name), { recursive: true });
        on.services = structuredClone(on.saves.get(id)!);
        await start(on);
      }
      if (action === 'destroy') { await stop(on); sprites.delete(name); await rm(disk(name), wiped); }
      return { type: 'application/x-ndjson', body: `{"type":"progress"}\n{"type":"${action}","status":"ok"}\n` };
    }
    m = /^\/from\/([^/]+)\/(\w+)\/([^/]+)(\/.*)$/.exec(a.path);
    if (m) {
      const [, from, service, name, rest] = m as unknown as [string, string, string, string, string];
      const on = sprites.get(name);
      if (!on || !may(sprites.get(from)!, service, on)) return refuse(403, 'forbidden', `${service} on ${name} is not granted to ${from}`);
      on.asleep = false;
      if (!on.running.length) await start(on);
      const port = on.ports.get(on.services.get(service)?.endpoint?.port ?? 0);
      if (!port) return refuse(404, 'public_service_not_found', service);
      const r = await fetch(`http://127.0.0.1:${port}${rest}`, { method: a.method, headers: { 'content-type': 'application/json' }, ...(a.method === 'GET' ? {} : { body: new Uint8Array(a.body) }) });
      return { status: r.status, type: r.headers.get('content-type') ?? '', body: Buffer.from(await r.arrayBuffer()) };
    }
    return refuse(404, 'not_found', a.path);
  });
  t.after(async () => { await Promise.all([...sprites.values()].map(stop)); await rm(root, wiped).catch(() => {}); });

  // ---- the API ---------------------------------------------------------------------------------------------

  type Body = Record<string, any>;
  /** Method, path, the fields it takes and what it does. Anything else in a request is refused, as the real one does. */
  const routes: [method: string, path: string, fields: string, act: (at: { name: string; second: string }, b: Body, what: string) => object | Promise<object>][] = [
    ['GET', '/v1/sprites', '', () => ({ sprites: [...sprites.values()].map((s) => ({ name: s.name })), has_more: false })],
    ['GET', '/v1/sprites/:name', '', ({ name }, _, what) => { const s = get(what, name); return { name, url: `https://${name}-x1y2.sprites.app`, url_settings: { auth: s.public ? 'public' : 'sprite' } }; }],
    ['POST', '/v1/sprites', 'name labels config', async (_, b, what) => {
      const name = String(b.name);
      if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(name) || name.includes('--')) throw no(what, 'invalid_name');
      for (const k of Object.keys(b.config ?? {})) if (!['max_cpus', 'max_ram_gb', 'max_disk_gb', 'idle_timeout_ms', 'auto_idle'].includes(k)) throw no(what, 'invalid_config', k);
      // The real one looks at the plan before it looks at the name.
      if (sprites.size >= (o.most ?? Infinity)) throw no(what, 'dollar_trial_limit');
      if (sprites.has(name)) throw no(what, 'already_exists', `${name} already exists.`);
      sprites.set(name, blank(name, b.labels ?? []));
      await mkdir(real(name, '/home/sprite'), { recursive: true });
      await mkdir(real(name, '/tmp'), { recursive: true });
      return { name };
    }],
    ['DELETE', '/v1/sprites/:name', '', async ({ name }, _, what) => { await stop(get(what, name)); sprites.delete(name); return {}; }],
    ['PUT', '/v1/sprites/:name', 'url_settings labels config spend_limit', ({ name }, b, what) => {
      const s = get(what, name);
      if (b.url_settings) {
        if (Object.keys(b).length > 1) throw no(what, 'invalid_url_settings', 'send url_settings in a request of its own');
        if (!s.services.get('http')?.process) throw no(what, 'service_not_found', 'http');
        s.public = b.url_settings.auth === 'public';
      }
      return { name };
    }],
    ['PUT', '/v1/sprites/:name/services/:second', 'endpoint process restart desired_state needs stop_signal stop_grace_ms description', async ({ name, second }, b, what) => {
      const s = get(what, name), v = b as Service;
      if (!/^[a-z0-9-]+$/.test(second) || second.includes('--') || second.startsWith('sprite')) throw no(what, 'invalid_service', second);
      if (!v.endpoint && !v.process) throw no(what, 'invalid_service', 'needs an endpoint, a process, or both');
      for (const [other, x] of s.services) if (other !== second && x.endpoint && x.endpoint.port === v.endpoint?.port) throw no(what, 'invalid_service', `port ${x.endpoint.port} is ${other}'s`);
      s.services.set(second, v);
      await start(s);
      return { name: second };
    }],
    ['POST', '/v1/sprites/:name/services/:second/restart', '', async ({ name, second }, _, what) => { const s = get(what, name); if (!s.services.has(second)) throw no(what, 'service_not_found'); await start(s); return {}; }],
    ['POST', '/v1/sprites/:name/services/:second/stop', '', async ({ name, second }, _, what) => { const s = get(what, name); if (!s.services.has(second)) throw no(what, 'service_not_found'); await stop(s); return {}; }],
    ['POST', '/v1/sprites/:name/policy/network', 'rules', async ({ name }, b, what) => {
      const s = get(what, name), first = !s.policy;
      s.policy = JSON.stringify(b.rules);
      if (first) await start(s); // the first rules restart it
      return {};
    }],
    ['POST', '/v1/sprites/:name/checkpoint', 'id comment', async ({ name }, b, what) => { await save(get(what, name), b.id); return { type: 'checkpoint', id: b.id }; }],
    ['POST', '/v1/service-grants', 'id service_name source target description', (_, b, what) => {
      if (!b.id || !b.service_name || !b.source?.labels_all?.length || !b.target?.labels_all?.length) throw no(what, 'invalid_grant');
      if (grants.has(`${b.service_name}/${b.id}`)) throw no(what, 'already_exists');
      grants.set(`${b.service_name}/${b.id}`, { service: b.service_name, from: b.source.labels_all[0], to: b.target.labels_all[0] });
      return { id: b.id };
    }],
    ['PUT', '/v1/service-grants/:name/:second', 'id service_name source target description', ({ name, second }, b, what) => {
      const g = grants.get(`${name}/${second}`);
      if (!g) throw no(what, 'not_found');
      Object.assign(g, { from: b.source.labels_all[0], to: b.target.labels_all[0] });
      return { id: second };
    }],
    ['DELETE', '/v1/service-grants/:name/:second', '', ({ name, second }, _, what) => { if (!grants.delete(`${name}/${second}`)) throw no(what, 'not_found'); return {}; }],
    ['PUT', '/v1/sprites/:name/automations/:second', 'when action enabled', ({ name, second }, b, what) => {
      const s = get(what, name), had = s.alarms.get(second), { expression, timezone = 'UTC' } = b.when, { type, argv, timeout } = b.action;
      if (!Intl.supportedValuesOf('timeZone').concat('UTC', 'Asia/Kolkata').includes(timezone)) throw no(what, 'invalid_automation', `unknown timezone ${timezone}`);
      if (had && had.timezone !== timezone) throw no(what, 'invalid_automation', `timezone cannot be changed from ${had.timezone}; delete and recreate the automation to use ${timezone}`);
      if (b.when.type !== 'cron' || expression.split(' ').length !== 5 || type !== 'exec' || timeout > 86_400) throw no(what, 'invalid_automation');
      s.alarms.set(second, { timezone, argv, cron: expression, timeout });
      return { name: second };
    }],
    ['DELETE', '/v1/sprites/:name/automations/:second', '', ({ name, second }, _, what) => { if (!get(what, name).alarms.delete(second)) throw no(what, 'not_found'); return {}; }],
    ['GET', '/v1/oauth/connections', '', () => ({ connections })],
    ['GET', '/v1/oauth/github/authorize\\?scopes=public_repo', '', () => ({ state: 's', authorize_url: 'https://github.com/login/oauth/authorize?scope=public_repo' })],
    ['POST', '/v1/oauth/connections/provision', 'provider', (_, b, what) => {
      if (b.provider !== 'openrouter') throw no(what, 'unsupported_provider');
      const connection = { id: 'conn_or1', provider: 'openrouter', connection_type: 'provisioned', access_policy: {} };
      connections.push(connection);
      return { connection };
    }],
    ['PUT', '/v1/oauth/connections/:name', 'access_policy', ({ name }, b, what) => {
      const c = connections.find((x) => x.id === name);
      if (!c) throw no(what, 'not_found');
      c.access_policy = b.access_policy;
      return { connection: c };
    }],
  ];

  const api: Fly['api'] = async (method, at, body = {}) => {
    const what = `${method} ${at}`;
    lines.push(`${what} ${JSON.stringify(body)}`);
    for (const [m, shape, fields, act] of routes) {
      const found = m === method && new RegExp(`^${shape.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`).exec(at);
      if (!found) continue;
      for (const k of Object.keys(body)) if (!fields.split(' ').includes(k)) throw no(what, 'invalid_request', `unknown field ${k}`);
      return JSON.stringify(await act({ name: '', second: '', ...found.groups }, body as Body, what));
    }
    throw no(what, 'not_found', 'no such address');
  };

  // ---- inside a Sprite -------------------------------------------------------------------------------------

  /** `C:\Users\me` is `/c/Users/me` to a shell on Windows. */
  const unix = (p: string) => p.replaceAll('\\', '/').replace(/^([A-Z]):/i, (_, d: string) => `/${d.toLowerCase()}`);

  const inside = async (name: string, line: string): Promise<string> => {
    lines.push(`${name}$ ${line}`);
    const s = get(line, name);
    if (line.includes('process.execPath')) return hasNode ? '/usr/bin/node v24.11.0\n' : name && '/usr/bin/node v18.19.1\n';
    if (line.includes('nodejs.org')) {
      if (s.policy) throw new FlyError(line, 'curl: (6) Could not resolve host: nodejs.org');
      hasNode = true;
      return 'OK';
    }
    let cmd = line;
    if (/npm ci --omit=dev/.test(cmd)) {
      cmd = cmd.replace(/PATH="[^"]*" npm ci[^;]*$/, 'true');
      await mkdir(real(name, '/home/sprite/app'), { recursive: true });
      await rm(real(name, '/home/sprite/app/node_modules'), { force: true, recursive: false }).catch(() => {});
      await symlink(path.join(ROOT, 'node_modules'), real(name, '/home/sprite/app/node_modules'), 'junction').catch(() => {});
    }
    cmd = cmd.replaceAll('/usr/bin/node', `"${unix(process.execPath)}"`).replaceAll('/home/sprite', unix(real(name, '/home/sprite'))).replaceAll('/tmp/', `${unix(real(name, '/tmp'))}/`)
      .replace(/localhost:(\d+)/g, (_, p: string) => `127.0.0.1:${s.ports.get(Number(p)) ?? 1}`);
    return new Promise((ok, bad) => {
      const p = spawn(SHELL!, ['-c', cmd], { env: { ...process.env, ...moved(s) } as Record<string, string>, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      for (const x of [p.stdout, p.stderr]) x.on('data', (d) => (out += d));
      p.on('close', (status) => (status === 0 ? ok(out) : bad(new FlyError(`on ${name}: ${line}`, out))));
    });
  };

  const push = async (file: string, name: string, to: string) => {
    lines.push(`${name}< ${to}`);
    get(to, name);
    const data = await readFile(file);
    if (!existsSync(path.dirname(real(name, to)))) throw new FlyError(to, 'No such file or directory');
    // The settings name folders. Here those folders are somewhere else.
    await writeFile(real(name, to), to.endsWith('.env') ? data.toString().replaceAll('/home/sprite', real(name, '/home/sprite')) : data);
  };

  const url = (name: string, port: number) => `http://127.0.0.1:${sprites.get(name)!.ports.get(port)}`;
  return { fly: { api, inside, push } satisfies Fly, sprites, grants, connections, lines, used, url, real };
}
