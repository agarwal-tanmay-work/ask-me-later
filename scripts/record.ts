// Makes the recordings that ship with the repository, by doing what a visitor does: start a job, say "later", wait
// until everything is finished, then answer. Needs a hub to be running.
//
//   node scripts/record.ts http://localhost:8787 path/to/its/data

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Ev } from '../hub/events.ts';
import type { Meta } from '../hub/store.ts';

const [hub = 'http://localhost:8080', data = 'data'] = process.argv.slice(2);
const answers: Record<string, string[]> = {
  bakery: ['The five', 'Biscuit stars', 'Ugly sweater'],
  dinner: ['Asha collects it', 'Let her start', 'Skip the cheese'],
  flight: ['Take the 6:40', 'Lena stays over', 'Lunch with Mira'],
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const post = async (p: string, body: object, key = '') => {
  const res = await fetch(hub + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-run-key': key }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${p}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<{ id: string; key: string; life: string }>;
};
const log = async (id: string) => ((await (await fetch(`${hub}/api/runs/${id}/log`)).json()) as { log: Ev[] }).log;

await Promise.all(Object.entries(answers).map(async ([job, said]) => {
  const { id, key } = await post('/api/runs', { job });
  const until = async (test: (l: Ev[]) => boolean) => { for (let i = 0; i < 1500; i++) { const l = await log(id); if (test(l)) return l; await wait(400); } throw new Error(`${job} took too long`); };
  await until((l) => l.some((e) => e.type === 'asked'));
  await wait(2500);
  await post(`/api/runs/${id}/later`, { life: 'L0' }, key);
  await until((l) => l.findLast((e) => e.type !== 'filed')?.type === 'settled');
  await wait(4000);
  let life = 'L0';
  for (const a of said) { life = (await post(`/api/runs/${id}/answer`, { life, answer: a }, key)).life; await wait(900); }
  await wait(1200);

  const to = path.join(import.meta.dirname, '..', 'recordings', job);
  await rm(to, { recursive: true, force: true });
  await mkdir(to, { recursive: true });
  const from = path.join(data, 'runs', id);
  const events = (await readFile(path.join(from, 'events.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as Ev);
  // Addresses on this machine mean nothing to anybody else.
  const clean = events.map((e) => (e.type === 'seat' && !e.url?.startsWith('https:') ? { ...e, url: null } : e));
  await writeFile(path.join(to, 'events.jsonl'), clean.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const meta = JSON.parse(await readFile(path.join(from, 'meta.json'), 'utf8')) as Meta;
  await writeFile(path.join(to, 'meta.json'), JSON.stringify({ ...meta, id: `rec-${job}`, minds: [], closed: true }));
  await cp(path.join(from, 'shelf'), path.join(to, 'shelf'), { recursive: true });
  console.log(`${job}: ${clean.length} events, ${((clean.at(-1)!.at - clean[0]!.at) / 1000).toFixed(0)} s`);
}));
