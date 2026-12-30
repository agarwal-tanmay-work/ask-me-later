// Reads the settings, sees what is connected, and puts the hub together.
//
// Everything is optional. With nothing connected you get a rehearsal: folders for computers and a script for a
// model, and a page that says so. Each thing you add replaces a stand-in with the real one.

import { exec } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Topic } from '../copy/types.ts';
import { script as bakery } from '../jobs/bakery/script.ts';
import { script as dinner } from '../jobs/dinner/script.ts';
import { script as flight } from '../jobs/flight/script.ts';
import { Claude } from './brains/claude.ts';
import { Gemini } from './brains/gemini.ts';
import { Relay } from './brains/relay.ts';
import { Scripted } from './brains/script.ts';
import type { Brain } from './brains/types.ts';
import { Folders } from './computers/folders.ts';
import { Sprites } from './computers/sprites.ts';
import type { Computers } from './computers/types.ts';
import { Box } from './connectors/box.ts';
import { Deepgram } from './connectors/deepgram.ts';
import { discover, pick, type Found } from './connectors/gateway.ts';
import { GitHub } from './connectors/github.ts';
import { AgentMail, Exa, Telegram } from './connectors/others.ts';
import { Pinecone } from './connectors/pinecone.ts';
import { WorkOS } from './connectors/workos.ts';
import { FileMemory } from './guess.ts';
import { Hub } from './hub.ts';
import { loadDemos } from './jobs.ts';
import { Seal, Store } from './store.ts';
import type { WebOptions } from './web.ts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOCKET = '/.sprite/api.sock';

export type Env = Record<string, string | undefined>;

export type Ready = {
  hub: Hub;
  web: WebOptions;
  found: Found[];
  /** One line on each part, for the log and the doctor. */
  report: { part: string; real: boolean; note: string }[];
  telegram: Telegram | null;
};

const num = (v: string | undefined, or: number) => (v !== undefined && Number.isFinite(Number(v)) && v !== '' ? Number(v) : or);
const list = (v: string | undefined) => (v ?? '').split(/[\s,]+/).filter(Boolean);
const parse = <T>(name: string, v: string | undefined, or: T): T => {
  if (!v) return or;
  try { return JSON.parse(v) as T; } catch { throw new Error(`${name} is not valid JSON: ${v.slice(0, 80)}`); }
};

export async function setup(env: Env, over: { found?: Found[]; pace?: number } = {}): Promise<Ready> {
  const data = path.resolve(env.AML_DATA ?? path.join(ROOT, 'data'));
  const store = new Store(data, path.join(ROOT, 'recordings'));
  const seal = await Seal.open(data);
  const demos = await loadDemos(path.join(ROOT, 'jobs'));
  const found = over.found ?? (await discover());
  const report: Ready['report'] = [];
  const base = (env.AML_BASE ?? `http://localhost:${env.PORT ?? 8080}`).replace(/\/+$/, '');

  // Computers
  const real = env.AML_COMPUTERS ? env.AML_COMPUTERS === 'sprites' : existsSync(SOCKET) && Boolean(env.AML_SEED);
  const most = Math.max(1, num(env.AML_MOST, 8));
  // The Free plan has room for three Sprites: the hub, the seed, and one more. So the seed does jobs too.
  const lend = env.AML_LEND === '1';
  // With so few computers to go round, runs take turns: the next one starts when the last has let go of them.
  const inAll = num(env.AML_IN_ALL, most === 1 || lend ? most : 0);
  let computers: Computers;
  if (real) {
    computers = new Sprites({
      seed: env.AML_SEED ?? 'aml-seed', most, blank: env.AML_BLANK ?? 'blank', ...(env.AML_ORG ? { org: env.AML_ORG } : {}),
      ...(lend ? { lend: { get: () => store.note<string>('blank'), set: (label: string) => store.note('blank', label) } } : {}),
      ...(env.AML_SPRITE_API ? { api: env.AML_SPRITE_API } : {}), ...(env.AML_MIND_URL ? { mindUrl: (name) => env.AML_MIND_URL!.replace('{name}', name) } : {}),
    });
    report.push({ part: 'Computers', real: true, note: `Sprites, up to ${most} at once, ${lend ? 'starting on' : 'copied from'} ${env.AML_SEED ?? 'aml-seed'}` });
  } else {
    const folders = new Folders(path.join(data, 'computers'), most);
    await folders.open();
    computers = folders;
    report.push({ part: 'Computers', real: false, note: 'Folders on this machine, standing in for Sprites' });
  }

  // The model
  const own = pick(found, 'claude') ?? pick(found, 'anthropic');
  // Fly.io's own OpenRouter connector needs no key and no account. Its bill is part of the one for the Sprites.
  const router = own ? null : pick(found, 'openrouter');
  const gateway = own ?? router;
  const geminiAt = pick(found, 'gemini');
  const canThink = Boolean(gateway || geminiAt || env.ANTHROPIC_API_KEY) && env.AML_BRAIN !== 'script';
  const claude = (model: string, effort: 'low' | 'medium' | 'high') => new Claude({ model, effort, shell: real, ...(gateway ? { gateway } : {}), router: Boolean(router), spares: list(env.AML_SPARE_MODELS) });
  const model = env.AML_MODEL ?? 'claude-haiku-5-5';
  const effort = (['low', 'medium', 'high'] as const).find((e) => e === env.AML_EFFORT) ?? 'medium';
  const ownerModel = env.AML_OWNER_MODEL ?? 'claude-opus-5-6';
  const gemini = geminiAt ? new Gemini({ gateway: geminiAt, model: env.AML_GEMINI_MODEL ?? 'gemini-flash-lite-latest', shell: real }) : null;
  const first = gateway || env.ANTHROPIC_API_KEY ? claude(model, effort) : null;
  const brain: Brain = canThink ? new Relay(...([first, gemini].filter(Boolean) as unknown as [Brain, ...Brain[]])) : new Scripted({ bakery, dinner, flight }, over.pace ?? num(env.AML_PACE, 1500));
  const via = router ? 'through the OpenRouter connector' : gateway ? 'through the connector' : 'with the key in this environment';
  report.push({ part: 'Model', real: canThink, note: canThink ? `${model === ownerModel ? model : `${model} for visitors, ${ownerModel} for you`}, ${via}` : 'A script, standing in for Claude' });

  // Everything else
  const at = (name: string) => pick(found, name);
  const pineconeAt = at('pinecone'), boxAt = at('box'), deepgramAt = at('deepgram'), mailAt = at('agentmail'), exaAt = at('exa'), telegramAt = at('telegram');
  const githubAt = /^[\w.-]+\/[\w.-]+$/.test(env.AML_GITHUB_REPO ?? '') ? at('github') : null;
  const clientId = env.WORKOS_CLIENT_ID;
  const telegram = telegramAt && env.TELEGRAM_CHAT ? new Telegram(telegramAt, env.TELEGRAM_CHAT) : null;
  const services = {
    memory: pineconeAt ? new Pinecone(pineconeAt) : new FileMemory(path.join(data, 'memory')),
    box: boxAt ? new Box(boxAt) : null,
    github: githubAt ? new GitHub(githubAt, env.AML_GITHUB_REPO!) : null,
    deepgram: deepgramAt ? new Deepgram(deepgramAt) : null,
    workos: clientId ? new WorkOS({ clientId, gateway: at('workos') }) : null,
    mail: mailAt ? new AgentMail(mailAt, env.AGENTMAIL_INBOX) : null,
    exa: exaAt ? new Exa(exaAt) : null,
    telegram,
  };
  const does: [string, string, boolean, string][] = [
    [router ? 'OpenRouter' : 'Claude', router ? 'Brings the model that thinks, for every version' : 'Does the thinking, for every version', canThink, ''],
    ['Gemini', 'Takes over the thinking when the free model has done its share for the day', Boolean(geminiAt), 'When the first model is used up, jobs wait until tomorrow'],
    ['GitHub', 'Keeps every version on a branch of its own, and merges the one you make real', Boolean(githubAt), 'Versions stay on this hub'],
    ['Pinecone', 'Remembers what you decided before, and guesses which way you’ll go', Boolean(pineconeAt), 'Guesses come from a small file on this machine instead'],
    ['Box', 'Holds your jobs, and files every version under the answers that made it', Boolean(boxAt), 'Versions stay on this machine only'],
    ['Deepgram', 'Asks out loud, and hears all your answers in one breath', Boolean(deepgramAt), 'Answers can be typed instead'],
    ['WorkOS', 'Knows who you are, and sends each question to the right person', Boolean(clientId), 'Nobody can sign in'],
    ['AgentMail', 'Sends the messages of the one version you make real', Boolean(mailAt), 'Messages stay as drafts'],
    ['Telegram', 'Puts the questions on your phone, as buttons', Boolean(telegram), 'Questions are only on the page'],
    ['Exa', 'Looks up facts your files don’t have', Boolean(exaAt), 'It works from the files alone'],
  ];
  for (const [part, note, on, without] of does.slice(1)) report.push({ part, real: on, note: on ? note : without });

  const hub = new Hub({
    store, seal, computers, brain, demos, services, base,
    ...(canThink && first && ownerModel !== model ? { ownerBrain: claude(ownerModel, 'high') } : {}),
    limits: { perHour: num(env.AML_PER_HOUR, 6), perDay: num(env.AML_PER_DAY, 300), atOnce: num(env.AML_AT_ONCE, inAll ? Math.max(1, Math.floor(inAll / most)) : 6), usdPerDay: num(env.AML_USD_PER_DAY, 5) },
    usdPerJob: { visitor: num(env.AML_USD_PER_JOB, 0.3), owner: num(env.AML_OWNER_USD_PER_JOB, 5) },
    graceMs: num(env.AML_GRACE_SECONDS, 45) * 1000, keepMs: num(env.AML_KEEP_HOURS, 3) * 3_600_000, inAll,
    questions: Math.max(1, Math.min(3, num(env.AML_QUESTIONS, 3))),
    owner: env.AML_OWNER?.toLowerCase() ?? null,
    people: parse<Partial<Record<Topic, string>>>('AML_PEOPLE', env.AML_PEOPLE, {}),
    contacts: Object.fromEntries(Object.entries(parse<Record<string, string>>('AML_CONTACTS', env.AML_CONTACTS, {})).map(([k, v]) => [k.toLowerCase(), v])),
    ...(real ? { awake } : {}),
  });

  return {
    hub, found, report, telegram,
    web: {
      hub, dir: path.join(ROOT, 'web'), connectors: does.map(([name, d, on]) => ({ name, does: d, on })),
      inside: seal.secret('inside'), telegramSecret: seal.secret('telegram'),
      ...(/^https:\/\//.test(env.AML_FILM ?? '') ? { film: env.AML_FILM! } : {}),
      ...(env.AML_SOURCE ? { source: env.AML_SOURCE } : {}),
      ...(/^https:\/\/([\w-]+\.)?box\.com\//.test(env.AML_BOX_LINK ?? '') ? { boxLink: env.AML_BOX_LINK! } : {}),
    },
  };
}

let lease = 0;

/** A Sprite goes to sleep when nobody is connected to it. While copies are working, somebody has to stay up. */
function awake(on: boolean) {
  if (!on || Date.now() - lease < 90_000) return; // a lease that isn't renewed runs out by itself
  lease = Date.now();
  stayAwake().catch((e: Error) => console.error(`keep-awake: ${e.message.split('\n')[0]}`));
}

/** A service isn't started from a login shell, so it may not know where the Sprite's own tools are. A login shell does. */
export const stayAwake = () => new Promise<void>((ok, no) => {
  exec(process.env.AML_STAY_AWAKE ?? "bash -lc 'sprite-env keep-awake --for 3m'", (e, out, err) => (e ? no(new Error(err.trim() || e.message)) : ok()));
});
