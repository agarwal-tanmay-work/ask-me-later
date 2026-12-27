// Every connector, through a stand-in for the gateway that refuses any request carrying a credential.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { Box } from '../hub/connectors/box.ts';
import { Deepgram } from '../hub/connectors/deepgram.ts';
import { ServiceError, call, discover, offers, pick } from '../hub/connectors/gateway.ts';
import { AgentMail, Exa, Telegram } from '../hub/connectors/others.ts';
import { Pinecone } from '../hub/connectors/pinecone.ts';
import { WorkOS } from '../hub/connectors/workos.ts';
import { FileMemory, guess } from '../hub/guess.ts';
import type { Question } from '../copy/types.ts';
import { gateway, server } from './fakes.ts';

const f = (p: string, s: string) => ({ path: p, data: Buffer.from(s) });

describe('connectors', { concurrency: 8 }, () => {

test('the gateway’s list is understood, and custom ones are found by name', async (t) => {
  const g = await server(t, () => ({ json: { connections: [
    { provider: 'box', gateway_base_url: 'http://sprite.internal/v1/gateway/box/' },
    { provider: 'custom_api', name: 'my workos', gateway_base_url: 'http://sprite.internal/v1/gateway/custom_api/abc' },
    { name: 'half an entry' },
  ] } }));
  const found = await discover(g.url);
  assert.equal(found.length, 2);
  assert.equal(pick(found, 'box'), 'http://sprite.internal/v1/gateway/box');
  assert.equal(pick(found, 'workos'), 'http://sprite.internal/v1/gateway/custom_api/abc');
  assert.equal(pick(found, 'deepgram'), null);
});

test('what isn’t connected yet comes with the page in the dashboard that connects it', async (t) => {
  const g = await server(t, () => ({ json: {
    connections: [{ provider: 'box', gateway_base_url: 'http://sprite.internal/v1/gateway/box/1' }],
    restricted: [{ provider: 'pinecone', display_name: 'Pinecone', manage_url: 'https://fly.io/dashboard/acme/connectors/1', access_reason: 'no rule matches' }],
    available: [{ provider: 'claude', display_name: 'Claude', setup_url: 'https://fly.io/dashboard/acme/connectors/new?provider=claude&prefix=aml-hub' }, { provider: 'odd', setup_url: 'javascript:alert(1)' }],
  } }));
  assert.deepEqual(await offers(g.url), [
    { provider: 'pinecone', name: 'Pinecone', why: 'not allowed yet', link: 'https://fly.io/dashboard/acme/connectors/1' },
    { provider: 'claude', name: 'Claude', why: 'not connected yet', link: 'https://fly.io/dashboard/acme/connectors/new?provider=claude&prefix=aml-hub' },
  ]);
});

test('off a Sprite there is no gateway, and that is not an error', async () => {
  assert.deepEqual(await discover('http://127.0.0.1:1/'), []);
  assert.deepEqual(await offers('http://127.0.0.1:1/'), []);
});

test('a service having a bad moment gets two more chances, and a refusal gets none', async (t) => {
  let n = 0;
  const g = await server(t, (a) => (a.path === '/no' ? { status: 403, json: { error: 'no' } } : n++ < 2 ? { status: 503, json: {} } : { json: { ok: true } }));
  assert.equal((await call('X', `${g.url}/yes`)).status, 200);
  assert.equal(n, 3);
  await assert.rejects(call('X', `${g.url}/no`), (e: Error) => e instanceof ServiceError && e.status === 403);
  assert.equal(g.asked.filter((a) => a.path === '/no').length, 1);
});

test('Box: the folder a version is in is the list of answers that made it', async (t) => {
  const g = await gateway(t);
  const box = new Box(pick(g.found, 'box')!);
  const where = ['Ask Me Later', 'A site, Dec 27', 'Every road'];
  // Eight versions finish at once. Each folder must still be made only once.
  await Promise.all(['A', 'B'].flatMap((a) => ['C', 'D'].flatMap((b) => ['E', 'F'].map((c) => box.file([...where, a, b, c], [f('index.html', a + b + c), f('notes/x.md', 'n')])))));
  assert.equal(g.boxPaths().length, 16);
  assert.ok(g.boxPaths().includes('Ask Me Later/A site, Dec 27/Every road/A/D/E/index.html'));
  assert.ok(g.boxPaths().includes('Ask Me Later/A site, Dec 27/Every road/B/C/F/notes/x.md'));
  assert.equal([...g.box.folders.values()].filter((x) => x.name === 'A').length, 1);
});

test('Box: a second hub, or a second try, finds what is already there', async (t) => {
  const g = await gateway(t);
  const base = pick(g.found, 'box')!;
  await new Box(base).file(['One', 'Two'], [f('a.txt', 'first')]);
  await new Box(base).file(['One', 'Two'], [f('a.txt', 'second')]);
  assert.deepEqual(g.boxPaths(), ['One/Two/a.txt']);
  assert.equal([...g.box.files.values()][0]!.data.toString(), 'first', 'and never writes over it');
});

test('Box: awkward names are made safe, and bytes survive the trip', async (t) => {
  const g = await gateway(t);
  const box = new Box(pick(g.found, 'box')!);
  const data = Buffer.from(Array.from({ length: 512 }, (_, i) => i % 256));
  await box.file(['Yes/No', ' Rosa’s \u0007'], [{ path: 'a.bin', data }]);
  assert.deepEqual(g.boxPaths(), ['Yes-No/Rosa’s/a.bin']);
  const [back] = await box.download(await box.path('Yes-No', 'Rosa’s'));
  assert.deepEqual(back!.data, data);
});

const Q: Question = { ask: 'Should Biscuit be the star?', why: 'x', topic: 'taste', options: [{ label: 'Biscuit stars', means: 'The dog gets the top' }, { label: 'Bread first', means: 'The baking leads' }] };

test('Pinecone: makes its index once, and only looks at the right person’s past', async (t) => {
  const g = await gateway(t);
  const m = new Pinecone(pick(g.found, 'pinecone')!);
  await Promise.all([
    m.remember('ana', { ask: 'The dog or the bread on the flyer?', chose: 'Biscuit', means: 'The dog, on top' }),
    m.remember('ben', { ask: 'The dog or the bread on the flyer?', chose: 'Bread', means: 'The baking leads, bread first' }),
  ]);
  assert.equal(g.asked.filter((a) => a.path.endsWith('create-for-model')).length, 1);
  const ana = await guess(m, ['ana'], Q), ben = await guess(m, ['ben'], Q), nobody = await guess(m, ['cy'], Q);
  assert.ok(ana[0]!.p > ana[1]!.p, 'Ana likes the dog');
  assert.ok(ben[1]!.p > ben[0]!.p, 'Ben likes bread');
  assert.deepEqual(nobody, [{ p: 0.5, because: null }, { p: 0.5, because: null }]);
});

test('Pinecone: the same decision twice is one memory', async (t) => {
  const g = await gateway(t);
  const m = new Pinecone(pick(g.found, 'pinecone')!);
  for (let i = 0; i < 2; i++) await m.remember('ana', { ask: 'a', chose: 'b', means: 'c' });
  assert.equal(g.pine.records.length, 1);
});

test('guesses never rule anything out, always add up, and give a reason only when there is one', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'aml-mem-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const m = new FileMemory(dir);
  await m.remember('ana', { ask: 'Biscuit on the flyer, or the bread?', chose: 'Biscuit', means: 'The dog, edge to edge.' });
  const g = await guess(m, ['ana'], Q);
  assert.ok(Math.abs(g[0]!.p + g[1]!.p - 1) < 0.01);
  assert.ok(g[1]!.p >= 0.08);
  assert.match(g[0]!.because!, /you chose “Biscuit”/);
  assert.equal(g[1]!.because, null);
  const other = await guess(m, ['ana'], { ...Q, ask: 'Which train?', options: [{ label: '9:10', means: 'early' }, { label: '14:35', means: 'late' }] });
  assert.ok(other.every((x) => x.because === null), 'an unrelated past is no reason');
  const again = await guess(new FileMemory(dir), ['ana'], Q);
  assert.deepEqual(again, g, 'and it remembers after a restart');
});

test('Deepgram: listens with the answers as hints, and speaks', async (t) => {
  const g = await gateway(t);
  const d = new Deepgram(pick(g.found, 'deepgram')!);
  g.hear(' Biscuit stars. ');
  assert.equal(await d.listen(Buffer.from('audio'), 'audio/webm', ['Biscuit stars', 'Bread first']), 'Biscuit stars.');
  const a = g.asked.at(-1)!;
  assert.match(a.path, /model=nova-3/);
  assert.match(a.path, /keyterm=Biscuit\+stars/);
  assert.equal(a.headers['content-type'], 'audio/webm');
  assert.equal(a.body.toString(), 'audio');
  const s = await d.speak('Which one?');
  assert.equal(s.type, 'audio/mpeg');
  assert.equal(s.audio.toString(), 'audio of: Which one?');
});

test('WorkOS: signing in uses PKCE and no secret, once per try', async (t) => {
  const g = await gateway(t);
  const w = new WorkOS({ clientId: 'client_1', gateway: null, api: `${g.url}/workos` });
  const to = new URL(w.start('https://x/auth/callback', '/r/abc'));
  assert.equal(to.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(to.searchParams.get('client_secret'), null);
  const state = to.searchParams.get('state')!;
  assert.deepEqual(await w.finish('good-code', state), { person: { email: 'sam@example.com', name: 'Sam' }, back: '/r/abc' });
  await assert.rejects(w.finish('good-code', state), /expired/);
  await assert.rejects(w.finish('good-code', 'made-up'), /expired/);
});

test('WorkOS: inviting goes through the connector, because that needs the key', async (t) => {
  const g = await gateway(t);
  assert.equal(new WorkOS({ clientId: 'c', gateway: null }).canInvite, false);
  assert.equal(await new WorkOS({ clientId: 'c', gateway: pick(g.found, 'workos') }).invite('sam@example.com'), 'invited');
  assert.deepEqual(g.sent, [{ via: 'workos', to: 'sam@example.com' }]);
});

test('AgentMail finds its own address and sends from it', async (t) => {
  const g = await gateway(t);
  const m = new AgentMail(pick(g.found, 'agentmail')!);
  assert.equal(await m.send('ines@example.com', 'Monday', 'Could we?'), 'later@agentmail.to');
  assert.deepEqual(g.sent, [{ via: 'mail', from: 'later@agentmail.to', to: ['ines@example.com'], subject: 'Monday', text: 'Could we?' }]);
});

test('Telegram: questions become buttons, and anything that isn’t a button press is ignored', async (t) => {
  const g = await gateway(t);
  await new Telegram(pick(g.found, 'telegram')!, '7').ask('Tea or coffee?', [{ label: 'Tea', data: 'r|L0|0' }], 'https://x/r/r');
  assert.equal(g.told[0].method, 'sendMessage');
  assert.deepEqual(g.told[0].reply_markup.inline_keyboard[0], [{ text: 'Tea', callback_data: 'r|L0|0' }]);
  assert.deepEqual(Telegram.tap({ callback_query: { id: 'q', data: 'r|L0|0', message: { chat: { id: 7 } } } }), { id: 'q', data: 'r|L0|0', chat: 7 });
  for (const u of [null, {}, { message: { text: 'hi' } }, { callback_query: { id: 'q' } }]) assert.equal(Telegram.tap(u), null);
});

test('Exa: what it finds is passed on as plain text with its address', async (t) => {
  const g = await gateway(t);
  assert.equal(await new Exa(pick(g.found, 'exa')!).lookUp('is Rosa’s open'), 'Opening hours\nhttps://example.com\nOpen until six.');
});

});
