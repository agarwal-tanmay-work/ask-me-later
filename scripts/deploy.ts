// Puts Ask Me Later on Fly.io Sprites, through Fly.io's own command line. Safe to run again after a change.
//
//   node scripts/deploy.ts my-org --free --openrouter
//
//   --free              for the Free plan, which has room for three Sprites: the hub, and two computers for a job
//   --openrouter        give the hub a model through Fly.io's own OpenRouter connector: no key, no other account
//   --github ME/REPO    keep every version of the owner's jobs on a branch there, and merge the one that is made real
//   --owner EMAIL       whose hub this is; only they can have things really sent
//   --most N            computers per job (default 8, or 2 with --free)
//   --workos CLIENT_ID  turns on signing in (a client id is public, not a secret)
//   --telegram CHAT_ID  sends the questions to this chat
//   --timezone ZONE     for the night and morning runs (default: this computer's)
//   --source URL        the public repository, linked from the page
//   --set NAME=VALUE    any other setting from the README, as often as you like
//   --anyway            even if a job is running, which on the Free plan would cut it off
//   --dry               print every request and send none of them
//   --down              take it all away again: the hub, the seed, every copy and every grant
//
// The first time, a page opens where you approve this computer. After that `fly` remembers, and this script never
// sees a token.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { pack } from './pack.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
export const HUB = 'aml-hub', SEED = 'aml-seed', COPY = 'aml-copy';
const HOME = '/home/sprite', APP = `${HOME}/app`;

/** Everything this script asks of Fly.io. The tests hand it a pretend one. */
export type Fly = {
  /** One request to the Sprites API. */
  api(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: object): Promise<string>;
  /** One command inside a Sprite. */
  inside(name: string, line: string, show?: boolean): Promise<string>;
  /** Copy a file into a Sprite. */
  push(file: string, name: string, to: string): Promise<void>;
};

export type Options = {
  org: string; most: number; free?: boolean; openrouter?: boolean; github?: string; owner?: string; workos?: string; telegram?: string; timezone: string; source?: string;
  anyway?: boolean; set?: Record<string, string>;
};

export class FlyError extends Error {
  code: string;
  constructor(what: string, output: string) {
    super(`${what}\n${output.trim().slice(-1500)}`);
    this.code = /"code"\s*:\s*"([\w.]+)"/.exec(output)?.[1] ?? /"error"\s*:\s*"([\w.]+)"/.exec(output)?.[1] ?? '';
  }
}

/** What the hub may do to a copy, and nothing else may. The last two are for reading: the hub a mind, anybody a view. */
export const GRANTS = [
  ...['checkpoint', 'fork', 'restore', 'destroy'].map((c) => ({ id: `aml-${c}`, service: `sprite.${c}`, from: HUB })),
  { id: 'aml-mind', service: 'mind', from: HUB },
  { id: 'aml-view', service: 'view', from: 'sprite_public_internet' },
];
const grant = ({ id, service, from }: (typeof GRANTS)[number]) => ({ id, service_name: service, source: { labels_all: [from] }, target: { labels_all: [COPY] } });

/** The two services on every copy. Neither is on port 8080, because that is where a Sprite's own address leads. */
const services = (node: string) => ({
  mind: {
    endpoint: { port: 8082, protocol: 'http' }, restart: 'always', description: 'What the agent knows. For the hub only.',
    process: { argv: [node, `${HOME}/copy/copy.ts`], env: { AML_HOME: `${HOME}/life`, AML_SHELL: '1' } },
  },
  view: { endpoint: { port: 8081, protocol: 'http' }, needs: ['mind'], description: 'What this copy made. Read only.' },
});

const sprite = (name: string, rest = '') => `/v1/sprites/${name}${rest}`;

export async function deploy(o: Options, fly: Fly, say: (line: string) => void = console.log): Promise<{ base: string; ok: boolean }> {
  const { api, inside, push } = fly;
  /** Do it, unless it has been done before. */
  const once = async (first: () => Promise<string>, otherwise?: () => Promise<string>) => {
    try {
      return await first();
    } catch (e) {
      if (!(e instanceof FlyError) || !/already[_ ]?(exists|used)|taken/i.test(e.code || e.message)) throw e;
      return otherwise ? otherwise() : '';
    }
  };
  const put = async (name: string, to: string, data: string | Buffer) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'aml-')), file = path.join(dir, path.basename(to));
    try {
      await writeFile(file, data);
      await push(file, name, to);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  /** Make a Sprite, unless there is one. Asking first, because a plan that is full says so before it looks at the name. */
  const make = async (name: string, labels: string[], max_ram_gb: number) => {
    const there = await api('GET', sprite(name)).then(() => true, (e: Error) => { if (/not[_ ]found/i.test(e.message)) return false; throw e; });
    if (!there) await once(() => api('POST', '/v1/sprites', { name, labels, config: { max_cpus: 2, max_ram_gb } }));
    return there;
  };
  const up = (name: string, url: string) => inside(name, `for i in $(seq 30); do curl -fsS -m 5 ${url} && exit 0; sleep 1; done; exit 1`);

  /** Where Node is on this Sprite. Services don't get a login shell's PATH, so they need the whole address. */
  const nodeOn = async (name: string) => {
    const look = async () => {
      const said = await inside(name, `for n in node /usr/local/bin/node; do bash -lc "$n -p 'process.execPath+String.fromCharCode(32)+process.version'" 2>/dev/null; done; true`);
      return [...said.matchAll(/^(\/\S+) v(\d+)\.(\d+)/gm)].find((m) => Number(m[2]) > 22 || (m[2] === '22' && Number(m[3]) >= 18));
    };
    let at = await look();
    if (!at) {
      say(`   ${name} needs a newer Node, so it gets one from nodejs.org`);
      const dist = 'https://nodejs.org/dist/latest-v24.x';
      await inside(name, `set -e; cd /tmp; line=$(curl -fsSL ${dist}/SHASUMS256.txt | grep linux-x64.tar.gz); file=\${line##* }; curl -fsSLO ${dist}/$file; echo "$line" | sha256sum -c -; sudo tar -xzf $file -C /usr/local --strip-components=1; rm $file`);
      at = await look();
    }
    if (!at) throw new Error(`There is no Node on ${name}, and it could not be installed.`);
    return at[1]!;
  };

  const seed = async () => {
    await make(SEED, [COPY], 1);
    const node = await nodeOn(SEED);
    // On a small plan the seed does jobs itself, so there may be one on it. Whatever it was, it isn't blank.
    await inside(SEED, `rm -rf ${HOME}/life; mkdir -p ${HOME}/copy`);
    const code = readFileSync(path.join(ROOT, 'copy/copy.ts'));
    await put(SEED, `${HOME}/copy/copy.ts`, code);
    await put(SEED, `${HOME}/copy/package.json`, '{"type":"module"}\n');
    const doors = services(node);
    for (const [name, s] of Object.entries(doors)) await api('PUT', sprite(SEED, `/services/${name}`), s);
    // The first rules restart the Sprite, and everything on it with it. After that it can't reach the internet.
    await api('POST', sprite(SEED, '/policy/network'), { rules: [{ domain: '*', action: 'deny' }] });
    await api('POST', sprite(SEED, '/services/mind/restart')).catch(() => ''); // it may still be on its way up, which is as good
    await up(SEED, 'localhost:8082/health');
    // Every job starts from this moment, so it had better be a blank one.
    const mind = await up(SEED, 'localhost:8082/mind');
    if (!/"status":"blank"/.test(mind)) throw new Error(`Something is still using ${SEED}: its mind isn’t blank. Try again in a minute.`);
    // A checkpoint's name can't be used twice. This one says which program is in it, and when it was made.
    const blank = `blank-${createHash('sha256').update(code).update(JSON.stringify(doors)).digest('hex').slice(0, 8)}-${Date.now().toString(36)}`;
    await api('POST', sprite(SEED, '/checkpoint'), { id: blank });
    return blank;
  };

  const hub = async () => {
    const node = await nodeOn(HUB);
    await put(HUB, '/tmp/app.tgz', pack(ROOT, ['copy', 'hub', 'jobs', 'recordings', 'web', 'package.json', 'package-lock.json']));
    await inside(HUB, `set -e; mkdir -p ${APP} ${HOME}/data; cd ${APP}; rm -rf copy hub jobs recordings web; tar -xzf /tmp/app.tgz; PATH="${path.posix.dirname(node)}:$PATH" npm ci --omit=dev --no-audit --no-fund`);
    return node;
  };

  say('1. Two computers: one every job starts from, and one that runs the page');
  if (await make(HUB, [HUB], 2)) {
    const busy = Number(/"busy":(\d+)/.exec(await inside(HUB, 'curl -fsS -m 5 localhost:8080/api/state || true'))?.[1] ?? 0);
    if (busy && o.free && !o.anyway) throw new Error('A job is running on the hub, and this would cut it off. Wait until it has finished, or say --anyway.');
    // Here the seed does jobs too. The hub mustn't touch it while it is being made ready.
    if (o.free) await api('POST', sprite(HUB, '/services/http/stop')).catch(() => '');
  }
  const [blank, node] = await Promise.all([seed(), hub()]);

  say('2. What the hub may do to a copy, and nothing more');
  await Promise.all(GRANTS.map((g) => once(() => api('POST', '/v1/service-grants', grant(g)), () => api('PUT', `/v1/service-grants/${g.service}/${g.id}`, grant(g)))));

  if (o.openrouter) {
    say('   A model, through Fly.io’s own OpenRouter connector');
    await openrouter(fly);
  }
  if (o.github) {
    const link = await github(fly, o.github);
    say(link ? `   GitHub hasn’t said yes yet. Open this, approve it, and deploy again:\n\n   ${link}\n` : `   GitHub, for ${o.github} and nothing else`);
  }

  say('3. Its settings, and its address');
  const base = /"url"\s*:\s*"(https:[^"]+)"/.exec(await api('GET', sprite(HUB)))?.[1]?.replace(/\/$/, '') ?? `https://http--${HUB}--default--${o.org}.sprites.app`;
  const env: Record<string, string | undefined> = {
    AML_COMPUTERS: 'sprites', AML_SEED: SEED, AML_BLANK: blank, AML_ORG: o.org, AML_MOST: String(o.most), AML_LEND: o.free ? '1' : undefined, AML_BASE: base,
    AML_DATA: `${HOME}/data`, AML_OWNER: o.owner, WORKOS_CLIENT_ID: o.workos, TELEGRAM_CHAT: o.telegram, AML_SOURCE: o.source, AML_GITHUB_REPO: o.github, ...o.set,
  };
  await put(HUB, `${APP}/hub.env`, Object.entries(env).filter(([, v]) => v).map(([k, v]) => `${k}='${v}'`).join('\n') + '\n');
  await api('PUT', sprite(HUB, '/services/http'), {
    endpoint: { port: 8080, protocol: 'http' }, process: { argv: [node, '--env-file=hub.env', 'hub/main.ts'], cwd: APP }, restart: 'always', description: 'Ask Me Later',
  });
  await api('POST', sprite(HUB, '/services/http/restart'));
  await api('PUT', sprite(HUB), { url_settings: { auth: 'public' } });
  await up(HUB, 'localhost:8080/healthz');

  if (o.owner) {
    say('   Its alarm clock');
    for (const [name, expression, timeout] of [['night', '0 1 * * *', 14_400], ['morning', '30 7 * * *', 300]] as const) {
      const at = sprite(HUB, `/automations/${name}`);
      const alarm = () => api('PUT', at, {
        when: { type: 'cron', expression, timezone: o.timezone }, enabled: true,
        action: { type: 'exec', argv: ['/bin/sh', '-c', `cd ${APP} && ${node} --env-file=hub.env hub/poke.ts ${name}`], timeout, after: 'sleep_if_woken' },
      });
      // An alarm can be changed in every way but one: its time zone.
      await alarm().catch(async (e: Error) => {
        if (!/time ?zone/i.test(e.message)) throw e;
        await api('DELETE', at);
        await alarm();
      });
    }
  }

  say('4. Trying every part of it\n');
  const check = `cd ${APP} && ${node} --env-file=hub.env hub/doctor.ts`;
  let ok = true;
  const verdict = await inside(HUB, check, true).catch((e: Error) => { ok = false; return e.message; });
  // The platform names what it refuses. If that is one more right than the documentation asks for, give it and look again.
  const missing = /sprite\.(create|start|stop)\b/.exec(ok ? '' : verdict)?.[0];
  if (missing) {
    say(`\n   Fly.io wants ${missing} as well for that. Granting it, and trying again\n`);
    await once(() => api('POST', '/v1/service-grants', grant({ id: `aml-${missing.slice(7)}`, service: missing, from: HUB })));
    ok = true;
    await inside(HUB, check, true).catch(() => { ok = false; });
  }
  return { base, ok };
}

/**
 * Fly.io can lend an organization a model without anybody signing up for one: what it costs is part of what the
 * Sprites cost. It may only be used by the hub, and only to ask a model something.
 */
export async function openrouter(fly: Fly) {
  const { id } = (await connection(fly, 'openrouter'))
    ?? (JSON.parse(await fly.api('POST', '/v1/oauth/connections/provision', { provider: 'openrouter' })) as { connection: Connection }).connection;
  await onlyTheHub(fly, id, ['/v1/messages']);
}

/** The hub may write in one repository. If GitHub hasn't been asked yet, the answer is the page where a person can say yes. */
export async function github(fly: Fly, repo: string): Promise<string | null> {
  const c = await connection(fly, 'github');
  if (!c) return (JSON.parse(await fly.api('GET', '/v1/oauth/github/authorize?scopes=public_repo')) as { authorize_url: string }).authorize_url;
  await onlyTheHub(fly, c.id, ['/user', `/repos/${repo}/*`]);
  return null;
}

type Connection = { id: string; provider: string };
const connection = async ({ api }: Fly, provider: string) =>
  ((JSON.parse(await api('GET', '/v1/oauth/connections')) as { connections?: Connection[] }).connections ?? []).find((c) => c.provider === provider);
const onlyTheHub = ({ api }: Fly, id: string, allowed_endpoints: string[]) =>
  api('PUT', `/v1/oauth/connections/${id}`, { access_policy: { name_prefix: HUB, sprite_labels: [HUB], allowed_endpoints } });

/** Everything this script ever made, and every copy the hub made since. */
export async function down(fly: Fly, sure: (names: string[]) => Promise<boolean>): Promise<string[]> {
  const names = [...new Set([...(await fly.api('GET', '/v1/sprites')).matchAll(/"name"\s*:\s*"(aml-(?:hub|seed|doctor-[\w-]+|[a-z0-9]{12}-\d+))"/g)].map((m) => m[1]!))];
  if (!names.length || !(await sure(names))) return [];
  const gone = (e: Error) => { if (!/not[_ ]found/i.test(e.message)) throw e; };
  // The hub first, so that nothing makes another copy while the rest are being taken away.
  for (const n of names.sort((a, b) => Number(b === HUB) - Number(a === HUB))) await fly.api('DELETE', sprite(n)).catch(gone);
  for (const g of GRANTS) await fly.api('DELETE', `/v1/service-grants/${g.service}/${g.id}`).catch(gone);
  return names;
}

// ---- the real thing, through flyctl --------------------------------------------------------------------------

/** `all` is everything it said. `out` leaves out what was only meant for a person to read. */
type Ran = { status: number; out: string; all: string };

function program(cmd: string, args: string[], how: 'quiet' | 'show' | 'hands on' = 'quiet', cwd?: string): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: how === 'hands on' ? 'inherit' : ['ignore', 'pipe', 'pipe'] });
    let out = '', all = '';
    for (const s of [p.stdout, p.stderr]) s?.on('data', (d: Buffer) => { all += d; if (s === p.stdout) out += d; if (how === 'show') process.stdout.write(d); });
    p.on('error', (e) => reject(new Error(`${cmd} could not be started: ${e.message}`)));
    p.on('close', (status) => resolve({ status: status ?? 1, out, all }));
  });
}

/** Fly.io, as the person who is signed in to flyctl. A request that didn't get through is worth another try. */
export function throughFlyctl(bin: string, org: string): Fly {
  const tried = async (what: string, args: string[], show = false, cwd?: string) => {
    for (let i = 0; ; i++) {
      const r = await program(bin, args, show ? 'show' : 'quiet', cwd);
      // Some answers are a stream, which can begin well and still end with an error.
      const failed = r.status !== 0 || (!show && /^\s*\{"type"\s*:\s*"error"/m.test(r.out));
      if (!failed) return show ? r.all : r.out;
      if (i < 4 && !show && /timed? ?out|connection (reset|refused|closed)|EOF|temporarily|"(rate_limited|storage_busy|control_plane_unavailable|fork_source_busy|vm_not_running)"|HTTP 5\d\d|failed to connect|internal server err/i.test(r.all)) {
        await new Promise((ok) => setTimeout(ok, 2000 * 2 ** i));
        continue;
      }
      throw new FlyError(what, r.all);
    }
  };
  return {
    api: async (method, at, body) => {
      const args = ['sprites', 'api', '-o', org, at, '-X', method, '-H', 'Sprites-Api-Version: 2026-12-01'];
      if (!body) return tried(`${method} ${at}`, args);
      // In a file, because no two shells agree about quotation marks.
      const dir = await mkdtemp(path.join(tmpdir(), 'aml-'));
      try {
        await writeFile(path.join(dir, 'body.json'), JSON.stringify(body));
        return await tried(`${method} ${at}`, [...args, '-H', 'Content-Type: application/json', '--data-binary', '@body.json'], false, dir);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    inside: (name, line, show) => tried(`on ${name}: ${line}`, ['sprites', 'exec', '-o', org, '-s', name, '--no-stdin', '--no-port-forward', '--', 'bash', '-c', line], show),
    // From inside the file's own folder, because the C in C:\ looks like the name of a Sprite.
    push: async (file, name, to) => { await tried(`${to} on ${name}`, ['sprites', 'file', 'push', '-o', org, '-s', name, path.basename(file), to], false, path.dirname(file)); },
  };
}

/** Find flyctl, and make sure it knows who is asking. */
async function signIn(): Promise<string> {
  const own = path.join(homedir(), '.fly', 'bin', process.platform === 'win32' ? 'fly.exe' : 'fly');
  let bin = '';
  for (const b of ['fly', 'flyctl', own]) if (!bin && (await program(b, ['sprites', '--help']).then((r) => r.status === 0, () => false))) bin = b;
  if (!bin) throw new Error(`This needs flyctl, Fly.io’s command line, in a version that knows about Sprites. Two ways to get it:\n\n  curl -L https://fly.io/install.sh | sh\n  pwsh -Command "iwr https://fly.io/install.ps1 -useb | iex"\n${existsSync(own) ? '\nThere is one here, but it is too old: fly version upgrade\n' : ''}`);
  if ((await program(bin, ['auth', 'whoami'])).status === 0) return bin;
  console.log('   A page will open where you approve this computer.\n');
  if ((await program(bin, ['auth', 'login'], 'hands on')).status !== 0) throw new Error('Fly.io didn’t let us in. Try `fly auth login` on its own.');
  return bin;
}

const dry: Fly & { made: Set<string> } = {
  made: new Set(),
  api: async (method, at, body) => {
    console.log(`   ${method} ${at}${body ? ` ${JSON.stringify(body)}` : ''}`);
    if (method === 'GET' && !dry.made.has(at) && at.startsWith('/v1/sprites/')) { dry.made.add(at); throw new FlyError(at, 'not_found'); }
    return at.endsWith('/provision') ? '{"connection":{"id":"conn_1","provider":"openrouter"}}' : '{"authorize_url":"https://github.com/login/oauth/authorize"}';
  },
  inside: async (name, line) => { console.log(`   ${name}$ ${line}`); return line.includes('process.execPath') ? '/usr/bin/node v24.0.0' : ''; },
  push: async (file, name, to) => { console.log(`   ${path.basename(file)} to ${name}:${to}`); },
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values: v, positionals: [org] } = parseArgs({
    allowPositionals: true,
    options: {
      free: { type: 'boolean', default: false }, openrouter: { type: 'boolean', default: false }, github: { type: 'string' }, most: { type: 'string' },
      owner: { type: 'string' }, workos: { type: 'string' }, telegram: { type: 'string' }, source: { type: 'string' },
      timezone: { type: 'string', default: Intl.DateTimeFormat().resolvedOptions().timeZone.replace('Asia/Calcutta', 'Asia/Kolkata') }, set: { type: 'string', multiple: true, default: [] },
      dry: { type: 'boolean', default: false }, down: { type: 'boolean', default: false }, anyway: { type: 'boolean', default: false },
    },
  });
  const most = v.most ?? (v.free ? '2' : '8');
  if (!org || !/^[a-z0-9][a-z0-9-]*$/.test(org) || !/^\d+$/.test(most) || (v.github && !/^[\w.-]+\/[\w.-]+$/.test(v.github))) {
    console.error('Usage: npm run deploy -- YOUR-ORG [--free] [--openrouter] [--github you/repo] [--owner you@example.com] [--dry] [--down]\nYOUR-ORG is the last part of the address of your Fly.io dashboard.');
    process.exit(2);
  }
  try {
    if (!v.dry) console.log('0. Signing in to Fly.io');
    const fly = v.dry ? dry : throughFlyctl(await signIn(), org);
    if (v.down) {
      const gone = await down(fly, async (names) => {
        console.log(`\nThis deletes ${names.length} Sprites for good, with every job on them:\n\n  ${names.join('\n  ')}\n`);
        const ask = createInterface({ input: process.stdin, output: process.stdout });
        const said = await ask.question(`Type ${org} to go ahead: `);
        ask.close();
        return said.trim() === org;
      });
      console.log(gone.length ? 'All gone.' : 'Nothing was deleted.');
    } else {
      const { base, ok } = await deploy({
        org, most: Number(most), free: v.free, anyway: v.anyway, openrouter: v.openrouter, github: v.github, owner: v.owner, workos: v.workos, telegram: v.telegram, timezone: v.timezone, source: v.source,
        set: Object.fromEntries(v.set.map((s) => { const i = s.indexOf('='); return [s.slice(0, i), s.slice(i + 1)]; })),
      }, fly);
      console.log(`\n${v.dry ? 'It would be at' : ok ? 'It is up at' : 'Something above is broken, but the page is up at'} ${base}`);
      console.log(`\nTo connect more: Fly.io dashboard, ${org}, Connectors. Give each one to Sprites whose name starts with ${HUB}, and to nothing else.\nThe hub notices a new connector by itself within a minute or two.`);
      process.exitCode = ok ? 0 : 1;
    }
  } catch (e) {
    console.error(`\n${(e as Error).message}`);
    process.exitCode = 1;
  }
}
