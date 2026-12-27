// Where jobs come from: the three demo folders in this repository, a sentence somebody typed, or a Box folder.

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Past } from './guess.ts';
import { systemPrompt } from './mind.ts';
import type { Job } from './run.ts';

export type Demo = {
  key: string; title: string; blurb: string; ask: string; today: string; page: boolean; more: string; dir: string;
  /** What is in the folder, for people who want to look before they start it. */
  files: string[];
};

const FILES = 'files';

export async function loadDemos(dir: string): Promise<Map<string, Demo>> {
  const out = new Map<string, Demo>();
  for (const key of ['bakery', 'dinner', 'flight']) {
    const at = path.join(dir, key);
    const files = (await list(path.join(at, FILES))).filter((f) => !f.startsWith('kit/')).sort();
    out.set(key, { ...(JSON.parse(await readFile(path.join(at, 'job.json'), 'utf8')) as Omit<Demo, 'key' | 'dir' | 'files'>), key, dir: at, files });
  }
  return out;
}

export const loadPast = async (d: Demo) => JSON.parse(await readFile(path.join(d.dir, 'past.json'), 'utf8')) as Past[];

async function list(dir: string): Promise<string[]> {
  const all = await readdir(dir, { recursive: true, withFileTypes: true });
  return all.filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/'));
}

/** One of the files a demo hands the agent, or nothing if there is no such file. */
export async function demoFile(d: Demo, file: string): Promise<Buffer | null> {
  const root = path.join(d.dir, FILES);
  const full = path.resolve(root, file);
  return full.startsWith(root + path.sep) ? readFile(full).catch(() => null) : null;
}

/** The people in the demo jobs know what they want to be asked about, more or less, and say so. */
const wantsASay = (n: number) =>
  `I want a say in ${['', 'one decision', 'two decisions', 'three decisions'][n]}. ${n === 1 ? 'Ask me when you reach it' : 'Ask me about each one when you reach it, one at a time, and do something with the answer before you ask the next'}. Each question should come from something you found in the folder, with the numbers, and give me two answers that turn out so different I could tell them apart at a glance. Save them for the big choices. The small print is up to you.`;

export const demoJob = (d: Demo, maxQuestions: number): Job => ({
  key: d.key, title: d.title, ask: d.ask, system: systemPrompt(maxQuestions),
  begin: async () => ({
    messages: [{ role: 'user', content: `${d.ask}\n\n${d.more}\n\n${wantsASay(maxQuestions)}\n\nToday is ${d.today}.` }],
    files: await Promise.all((await list(path.join(d.dir, FILES))).map(async (p) => ({ path: p, base64: (await readFile(path.join(d.dir, FILES, p))).toString('base64') }))),
  }),
});

export function ownJob(title: string, ask: string, maxQuestions: number, files?: () => Promise<{ path: string; data: Buffer }[]>): Job {
  return {
    key: 'own', title, ask, system: systemPrompt(maxQuestions),
    begin: async () => {
      const got = (await files?.()) ?? [];
      const today = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      const folder = got.length ? 'Everything you need is in the folder.' : 'There are no files for this one, so work from what is written here. Where you have to assume something, say so in the work.';
      return {
        messages: [{ role: 'user', content: `${ask}\n\n${folder} If the job is to make a web page, write one self-contained index.html with its styles inside it, no scripts and nothing loaded from elsewhere, and give it as the page when you finish. Otherwise hand it in as sections.\n\nToday is ${today}.` }],
        files: got.map((f) => ({ path: f.path, base64: f.data.toString('base64') })),
      };
    },
  };
}
