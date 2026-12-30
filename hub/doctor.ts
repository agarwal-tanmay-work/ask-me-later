// Tries every part once and says what is real, what is a stand-in and what is broken.  node hub/doctor.ts

import type { Mind } from '../copy/types.ts';
import { offers } from './connectors/gateway.ts';
import { setup, stayAwake } from './setup.ts';

const { hub, report, web, found } = await setup(process.env);
const { computers: c, services: s, brain } = hub.o;
let broken = 0;
for (const r of report) console.log(`${r.real ? 'real     ' : 'stand-in '} ${r.part.padEnd(10)} ${r.note}`);
console.log();

async function check(what: string, f: () => Promise<unknown>) {
  const t = performance.now();
  try {
    const said = await f();
    console.log(`works      ${what}, ${Math.round(performance.now() - t)} ms${typeof said === 'string' ? `: ${said}` : ''}`);
  } catch (e) {
    broken++;
    console.log(`BROKEN     ${what}: ${(e as Error).message.slice(0, 300)}`);
  }
}

// One computer, the way a job uses it: a mind on it, a moment saved, a copy that goes its own way, and a rewind.
const now = Date.now().toString(36), here = `here-${now}`, b = `aml-doctor-${now}-copy`;
let a = `aml-doctor-${now}`;
const mind = (n: string) => c.ask<Mind>(n, 'GET', '/mind');
const told = async (n: string, words: string) => {
  await c.ask(n, 'POST', '/act', { turn: (await mind(n)).turn, content: [{ type: 'tool_use', id: 't', name: 'write_file', input: { path: 'note.txt', text: words } }] });
  return (await c.file(n, 'note.txt')).toString();
};
const must = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
// Where there are few computers to be had, the last job may still be holding them. Ask the hub to let go.
const hubAt = `http://127.0.0.1:${process.env.PORT ?? 8080}`;
if (hub.o.inAll) await fetch(`${hubAt}/inside/rest`, { method: 'POST', headers: { 'x-inside': web.inside } }).catch(() => {});
const busy = hub.o.inAll ? await fetch(`${hubAt}/api/state`).then((r) => r.json() as Promise<{ busy: number }>).then((s) => s.busy, () => 0) : 0;
if (busy) console.log('skipped    Making computers: a job is using all there are');
else {
  await check('Making a computer', async () => { a = await c.first(a); must((await mind(a)).status === 'blank', 'it is not blank'); return a; });
  await check('Giving it a mind', () => c.ask(a, 'POST', '/begin', { messages: [{ role: 'user', content: 'A test.' }], files: [] }));
  await check('Saving the moment', () => c.save(a, here));
  if (c.most > 1) {
    await check('Copying it', () => c.copy(a, here, b));
    await check('The two going different ways', async () => {
      await Promise.all([told(a, 'left'), told(b, 'right')]);
      const [x, y] = await Promise.all([a, b].map(async (n) => (await c.file(n, 'note.txt')).toString()));
      must(x === 'left' && y === 'right', `one says “${x}” and the other “${y}”`);
    });
  } else await check('Going one way', () => told(a, 'left'));
  await check('Rewinding it', async () => {
    await c.rewind(a, here);
    must((await mind(a)).turn === 0, 'it remembers what happened after the moment');
    must((await told(a, 'the other way')) === 'the other way', 'it did not carry on');
  });
  await check(c.most > 1 ? 'Giving both back' : 'Giving it back', () => Promise.all([c.destroy(a), c.most > 1 && c.destroy(b)]));
}
if (c.kind === 'sprites') await check('Staying awake while there is work', stayAwake);
if (brain.name !== 'a script') await check(`Asking ${brain.name}`, async () => (await brain.think({ job: 'own', system: 'Use the finish tool at once.', messages: [{ role: 'user', content: 'Finish with a title and one section.' }], canLookUp: false })).content.map((x) => x.name ?? x.type).join(', '));
if (s.box) await check('Box', async () => `${(await s.box!.items('0')).length} things in the top folder`);
if (s.memory.kind === 'Pinecone') await check('Pinecone', () => s.memory.nearest(['doctor'], { ask: 'Tea or coffee?', chose: 'Tea', means: 'hot' }));
if (s.deepgram) await check('Deepgram', async () => `${(await s.deepgram!.speak('Hello.')).audio.length} bytes of speech`);
if (s.exa) await check('Exa', async () => { await s.exa!.lookUp('Fly.io Sprites'); });
const wanted = ['claude', 'anthropic', 'pinecone', 'box', 'deepgram', 'gemini', 'agentmail', 'exa', 'custom_api'];
const more = (await offers()).filter((o) => wanted.includes(o.provider.toLowerCase()) && !found.some((f) => f.provider.toLowerCase() === o.provider.toLowerCase()));
if (more.length) console.log(`\nTo connect more, open these. Allow only Sprites whose name starts with ${process.env.SPRITE_NAME ?? 'aml-hub'}.\n${more.map((o) => `  ${o.name.padEnd(12)} ${o.why.padEnd(18)} ${o.link}`).join('\n')}`);
await hub.close();
console.log(broken ? `\n${broken} broken.` : '\nEverything that is connected works.');
process.exit(broken ? 1 : 0);
