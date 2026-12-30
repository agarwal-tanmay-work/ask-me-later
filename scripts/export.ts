// Makes a copy of a hub's page that is only files, so there is still something to see when the hub isn't there.
//
//   node scripts/export.ts https://YOUR-HUB.sprites.app ../site https://YOU.github.io/ask-me-later
//
// The last one is where the copy will live. It's only for the picture that goes with a link to it.
// It has the runs on the front page, everything they made, and the files they started from. Put it anywhere that
// serves files, such as GitHub Pages. When somebody opens it, it looks for the hub first and goes there if it's up.

import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import type { Ev } from '../hub/events.ts';

const [hub = '', out = '', lives = ''] = process.argv.slice(2);
if (!/^https?:\/\//.test(hub) || !out) { console.error('Usage: node scripts/export.ts https://YOUR-HUB.sprites.app FOLDER [WHERE-IT-WILL-LIVE]'); process.exit(2); }
const home = hub.replace(/\/+$/, ''), root = path.resolve(import.meta.dirname, '..');

const get = async (p: string) => { const r = await fetch(home + p); if (!r.ok) throw new Error(`${p} answered ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
/** The hub lets one visitor do only so many costly things a minute. */
async function slowly(p: string) {
  for (let i = 0; ; i++) try { return await get(p); } catch (e) { if (i > 8 || !/429/.test((e as Error).message)) throw e; await new Promise((r) => setTimeout(r, 8000)); }
}
const put = async (p: string, data: Buffer | string) => { const to = path.join(out, p); await mkdir(path.dirname(to), { recursive: true }); await writeFile(to, data); };

type State = { voice: boolean; demos: { key: string; files: string[] }[]; recordings: Record<string, { id: string }> } & Record<string, unknown>;
const state = JSON.parse((await get('/api/state')).toString()) as State;
await cp(path.join(root, 'web'), out, { recursive: true });
await put('state.json', JSON.stringify({ ...state, own: false, voice: false, spoken: state.voice, busy: 0, login: false, me: null }));

let files = 0;
for (const { id } of Object.values(state.recordings)) {
  const text = await get(`/api/runs/${id}/log`);
  await put(`runs/${id}/log.json`, text);
  for (const e of (JSON.parse(text.toString()) as { log: Ev[] }).log) {
    // Every question, already read out loud, so the copy can still ask.
    if (e.type === 'asked' && state.voice) await put(`runs/${id}/${e.life}.mp3`, await slowly(`/api/runs/${id}/speak?life=${e.life}`));
    if (e.type !== 'finished' || !e.done.page) continue;
    // The page, and then whatever it leans on, and whatever that leans on.
    const want = new Set([e.done.page]);
    for (const f of want) {
      const data = await get(`/life/${id}/${e.life}/${f}`).catch(() => null);
      if (!data) continue;
      await put(`life/${id}/${e.life}/${f}`, data);
      files++;
      const near = path.posix.dirname(f) === '.' ? '' : `${path.posix.dirname(f)}/`;
      if (f.endsWith('.html')) for (const m of data.toString().matchAll(/(?:src|href)="((?!\w+:|#|\/)[\w./-]+)"/g)) want.add(near + m[1]!);
      if (f.endsWith('.css')) for (const m of data.toString().matchAll(/url\(["']?((?!\w+:)[\w./-]+)["']?\)/g)) want.add(near + m[1]!);
    }
  }
}
// What its memory answers to the three questions the page suggests, and the part that understands a sentence.
const asks = [...(await readFile(path.join(root, 'web/partners.js'), 'utf8')).match(/const ASK = \[(.*)\];/)![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
for (const [i, q] of asks.entries()) await put(`memory/${i}.json`, await slowly(`/api/memory?job=bakery&q=${encodeURIComponent(q)}`));
await put('voice.js', stripTypeScriptTypes(await readFile(path.join(root, 'hub/voice.ts'), 'utf8')));
for (const d of state.demos) for (const f of d.files) await put(`given/${d.key}/${f}`, await get(`/given/${d.key}/${f}`));

const page = (await readFile(path.join(root, 'web/index.html'), 'utf8'))
  .replace('<html lang="en">', `<html lang="en" data-home="${home}">`)
  .replace(/(href|src)="\/(?!\/)([^"]*)"/g, (_, a: string, p: string) => `${a}="./${p}"`)
  .replace('content="/og.png"', `content="${(lives || home).replace(/\/+$/, '')}/og.png"`);
await put('index.html', page);
const css = await readFile(path.join(root, 'web/app.css'), 'utf8');
await put('app.css', css.replace(/url\("\/(?!\/)/g, 'url("./'));
await put('.nojekyll', '');
console.log(`${Object.keys(state.recordings).length} runs and ${files} files from ${home} are in ${out}`);
