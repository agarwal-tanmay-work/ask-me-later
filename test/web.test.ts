// The whole hub over HTTP, the way a visitor, an owner, a stranger and an attacker would use it.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { describe, test, type TestContext } from 'node:test';
import type { Found } from '../hub/connectors/gateway.ts';
import { WorkOS } from '../hub/connectors/workos.ts';
import type { Ev } from '../hub/events.ts';
import { setup, type Env } from '../hub/setup.ts';
import { serve } from '../hub/web.ts';
import { gateway, server } from './fakes.ts';

type Up = Awaited<ReturnType<typeof hub>>;

async function hub(t: TestContext, env: Env = {}, found: Found[] = [], dir?: string, workosApi?: string) {
  const data = dir ?? (await mkdtemp(path.join(tmpdir(), 'aml-web-')));
  const r = await setup({ AML_DATA: data, AML_GRACE_SECONDS: '0', AML_BRAIN: 'script', ...env }, { found, pace: 0 });
  if (workosApi) r.hub.o.services.workos = new WorkOS({ clientId: 'client_1', gateway: found.find((f) => f.name === 'workos')?.base ?? null, api: workosApi });
  await r.hub.open();
  const site = await serve(r.web, 0, '127.0.0.1');
  const url = `http://127.0.0.1:${site.port}`;
  let shut = false;
  const close = async () => { if (shut) return; shut = true; await site.close(); await r.hub.close(); };
  t.after(async () => { await close(); if (!dir) await rm(data, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 }).catch(() => {}); });

  const post = async (p: string, body: unknown = {}, headers: Record<string, string> = {}) => {
    const res = await fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: body instanceof Uint8Array ? new Uint8Array(body) : typeof body === 'string' ? body : JSON.stringify(body) });
    return { status: res.status, data: (await res.json()) as any };
  };
  const log = async (id: string) => ((await (await fetch(`${url}/api/runs/${id}/log`)).json()) as { log: Ev[] }).log;
  const until = async (id: string, test: (l: Ev[]) => boolean) => {
    for (let i = 0; i < 1500; i++) { const l = await log(id); if (test(l)) return l; await new Promise((x) => setTimeout(x, 15)); }
    throw new Error('waited too long');
  };
  /** Nothing left to work on. Filing in Box carries on after that, so those events don't count. */
  const settled = (id: string) => until(id, (l) => l.findLast((e) => e.type !== 'filed')?.type === 'settled');
  /** Start a job and wait until everything on it is finished. */
  const whole = async (job = 'dinner', headers = {}) => { const { data } = await post('/api/runs', { job }, headers); await settled(data.id); return data as { id: string; key: string }; };
  const answer = async (id: string, key: string, ...said: string[]) => { let life = 'L0'; for (const a of said) { const r = await post(`/api/runs/${id}/answer`, { life, answer: a }, { 'x-run-key': key }); assert.equal(r.status, 200, JSON.stringify(r.data)); life = r.data.life; } return life; };
  return { ...r, url, data, close, post, log, until, settled, whole, answer, get: (p: string, init?: RequestInit) => fetch(url + p, { redirect: 'manual', ...init }) };
}
const of = <T extends Ev['type']>(l: Ev[], type: T) => l.filter((e): e is Extract<Ev, { type: T }> => e.type === type);

describe('the hub over HTTP', { concurrency: 4 }, () => {

test('a visitor: start, finish everything, answer, make it real, once', async (t) => {
  const h = await hub(t);
  const { id, key } = await h.whole();
  assert.equal(of(await h.log(id), 'finished').length, 8);
  await h.answer(id, key, 'Asha collects it', 'Let her start', 'Go over');
  const chosen = of(await h.log(id), 'chosen').at(-1)!;
  assert.ok(chosen.lead > 0);
  const [a, b] = await Promise.all([h.post(`/api/runs/${id}/real`, {}, { 'x-run-key': key }), h.post(`/api/runs/${id}/real`, {}, { 'x-run-key': key })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409], 'two clicks, one result');
  const [real] = of(await h.log(id), 'real');
  assert.ok(real!.sent.length && real!.sent.every((s) => !s.ok && /draft/.test(s.note)), 'a demo sends nothing, and says so');
});

test('a page that is made real is published, and only then', async (t) => {
  const h = await hub(t);
  const { id, key } = await h.whole('bakery');
  assert.equal((await h.get(`/site/${id}/`)).status, 404);
  await h.answer(id, key, 'All 23', 'Bread first', 'Ugly sweater');
  await h.post(`/api/runs/${id}/real`, {}, { 'x-run-key': key });
  const page = await h.get(`/site/${id}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Everything we bake/);
  for (const p of ['kit/kit.css', 'kit/loaf.svg', 'kit/bakery.woff2']) assert.equal((await h.get(`/site/${id}/${p}`)).status, 200, p);
  const css = page.headers.get('content-security-policy')!;
  assert.match(css, /^sandbox;/);
  assert.match(css, /default-src 'none'/);
});

test('strangers can watch and can’t answer', async (t) => {
  const h = await hub(t);
  const { id } = await h.whole();
  assert.equal((await h.get(`/api/runs/${id}/log`)).status, 200);
  const other = await h.whole('flight');
  for (const key of ['', 'nonsense', other.key]) {
    for (const [what, body] of [['answer', { life: 'L0', answer: 'x' }], ['later', { life: 'L0' }], ['real', {}], ['again', {}], ['say', { text: 'Asha' }]] as const) {
      assert.equal((await h.post(`/api/runs/${id}/${what}`, body, key ? { 'x-run-key': key } : {})).status, 403, `${what} with ${key.slice(0, 8)}`);
    }
  }
  assert.equal(of(await h.log(id), 'answered').length, 0);
});

test('another website can’t use a visitor’s browser to do anything', async (t) => {
  const h = await hub(t);
  assert.equal((await h.post('/api/runs', { job: 'dinner' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await h.post('/api/runs', { job: 'dinner' }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await h.post('/api/runs', { job: 'dinner' }, { 'content-type': 'text/plain' })).status, 415, 'a plain form can’t send JSON');
  assert.equal((await h.post('/api/runs', { job: 'dinner' }, { origin: h.url, 'sec-fetch-site': 'same-origin' })).status, 201);
});

test('a proxy that renames the host doesn’t lock the page out of its own hub', async (t) => {
  const h = await hub(t, { AML_BASE: 'https://aml-hub-x1y2.sprites.app' });
  const page = { origin: 'https://aml-hub-x1y2.sprites.app' };
  assert.equal((await h.post('/api/runs', { job: 'dinner' }, page)).status, 201, 'the address it is known by');
  assert.equal((await h.post('/api/runs', { job: 'dinner' }, { origin: 'https://elsewhere.example', 'sec-fetch-site': 'same-origin' })).status, 201, 'the browser says it is ours');
  for (const origin of ['null', 'https://aml-hub-x1y2.sprites.app.evil.example', 'nonsense']) assert.equal((await h.post('/api/runs', { job: 'dinner' }, { origin })).status, 403, origin);
});

test('behind Fly.io every visitor is counted on their own, whichever address they came by', async (t) => {
  const h = await hub(t, { AML_PER_HOUR: '1' });
  const start = (headers: Record<string, string>) => h.post('/api/runs', { job: 'dinner' }, headers).then((r) => r.status);
  // A Sprite's short address and its long one put different headers on a request.
  const short = (ip: string) => ({ 'x-sprite-id': 's1', 'x-sprite-org-id': 'o1', 'fly-client-ip': ip });
  const long = (ip: string) => ({ 'x-sprite-public-internet': 'true', 'x-sprite-name': 'aml-hub', 'x-sprite-org-id': 'o1', 'fly-client-ip': ip });
  assert.equal(await start(short('203.0.113.1')), 201);
  assert.equal(await start(short('203.0.113.2')), 201, 'somebody else');
  assert.equal(await start(long('203.0.113.1')), 409, 'the same person again');
  // If the platform didn't say where a request came from, two browsers must still not count as one.
  assert.equal(await start({ 'x-sprite-id': 's1', cookie: `aml_v=${'a'.repeat(20)}` }), 201);
  assert.equal(await start({ 'x-sprite-id': 's1', cookie: `aml_v=${'b'.repeat(20)}` }), 201);
  assert.equal(await start({ 'x-sprite-id': 's1', cookie: `aml_v=${'a'.repeat(20)}` }), 409);
  // Not through Fly.io: an address in a header is only a claim.
  assert.equal(await start({ 'fly-client-ip': '203.0.113.9' }), 201);
  assert.equal(await start({ 'fly-client-ip': '203.0.113.10' }), 409);
  const cookie = (await h.get('/', { headers: { 'x-sprite-id': 's1' } })).headers.get('set-cookie')!;
  assert.match(cookie, /; Secure/);
});

test('when its computers have been given back, a job can still be answered', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'aml-web-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 }).catch(() => {}));
  const h = await hub(t, {}, [], dir);
  const { id, key } = await h.whole('dinner');
  await h.hub.sweep(Date.now() + 4 * 3_600_000);
  assert.equal(of(await h.log(id), 'returned').length, 1);
  assert.equal(h.hub.get(id).computers, 0);
  const own = await h.post(`/api/runs/${id}/answer`, { life: 'L0', answer: 'Order one online' }, { 'x-run-key': key });
  assert.equal(own.status, 409);
  assert.match(own.data.error, /given back/);
  await h.answer(id, key, 'Asha collects it', 'Let her start', 'Go over');
  await h.close();
  const b = await hub(t, {}, [], dir); // and after a restart too
  await b.answer(id, key, 'I’ll bake it', 'That morning', 'Leave it');
  assert.equal(of(await b.log(id), 'chosen').length, 2);
  assert.equal((await b.post(`/api/runs/${id}/real`, {}, { 'x-run-key': key })).status, 200);
  assert.equal(b.hub.busyRuns, 0);
  await b.hub.sweep(Date.now() + 9 * 86_400_000);
  assert.equal(b.hub.isGoing(id), false, 'after a week or so it is closed');
  assert.equal((await b.get(`/api/runs/${id}/log`)).status, 200, 'and can still be looked at');
});

test('with one computer for everybody, jobs take turns and nobody loses their answers', async (t) => {
  const h = await hub(t, { AML_MOST: '1' });
  const a = await h.whole('dinner');
  assert.equal(h.hub.get(a.id).computers, 1);
  const b = await h.post('/api/runs', { job: 'dinner' });
  assert.equal(b.status, 201);
  assert.equal(h.hub.get(a.id).computers, 0, 'the first one let go');
  const c = await h.post('/api/runs', { job: 'dinner' });
  assert.equal(c.status, 409);
  assert.match(c.data.error, /Try again in a minute/);
  await h.answer(a.id, a.key, 'Asha collects it', 'Wait for me', 'Skip the cheese');
  await h.settled(b.data.id);
  assert.equal(of(await h.log(b.data.id), 'finished').length, 8);
});

test('watching: everything so far, then what happens next, and only what was missed after a drop', async (t) => {
  const h = await hub(t);
  const { id, key } = await h.whole();
  const last = (await h.log(id)).at(-1)!.n;
  const stop = new AbortController();
  const res = await h.get(`/api/runs/${id}/events`, { signal: stop.signal, headers: { 'last-event-id': String(last - 1) } });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const reader = res.body!.getReader();
  let text = '';
  const more = async (want: RegExp) => { while (!want.test(text)) text += Buffer.from((await reader.read()).value!).toString(); };
  await more(/"type":"settled"/);
  assert.equal(text.match(/^data:/gm)!.length, 1, 'only the one that was missed');
  await h.answer(id, key, 'I’ll bake it');
  await more(/"type":"answered"/);
  assert.match(text, new RegExp(`id: ${last + 1}\\n`));
  stop.abort();
});

test('one breath answers all three, and an unclear one says where it stopped', async (t) => {
  const h = await hub(t);
  const { id, key } = await h.whole('bakery');
  const say = (text: string) => h.post(`/api/runs/${id}/say`, { text }, { 'x-run-key': key });
  const first = await say('the five');
  assert.equal(first.data.heard.length, 1);
  assert.ok(first.data.open);
  const rest = await say('Biscuit stars, and yes to the sweater');
  assert.deepEqual(rest.data.heard.map((x: { answer: string }) => x.answer), ['Biscuit stars', 'Ugly sweater']);
  assert.equal(of(await h.log(id), 'chosen').length, 1);
  assert.equal((await say('and again')).status, 409);
});

test('your own answer goes back to the moment it asked, and gets finished too', async (t) => {
  const h = await hub(t);
  const { id, key } = await h.whole();
  await h.answer(id, key, 'Buy one at the station');
  const l = await h.settled(id);
  const mine = of(l, 'life').find((e) => e.custom)!;
  assert.equal(mine.answer, 'Buy one at the station');
  const seat = of(l, 'seat').find((e) => e.life === mine.life)!;
  assert.equal(seat.how, 'rewound', 'all eight computers were in use, so one was taken back');
  assert.ok(of(l, 'seat').length > 15);
});

test('limits: so many an hour, so many at once, and the reason in words', async (t) => {
  const h = await hub(t, { AML_PER_HOUR: '2' });
  await h.whole(); await h.whole();
  const third = await h.post('/api/runs', { job: 'dinner' });
  assert.equal(third.status, 409);
  assert.match(third.data.error, /2 live runs this hour/);
  const broke = await hub(t, { AML_USD_PER_DAY: '0' });
  assert.match((await broke.post('/api/runs', { job: 'dinner' })).data.error, /budget/);
});

test('a script can’t do a job it has no lines for, and the page is told so', async (t) => {
  const h = await hub(t);
  assert.equal(((await (await h.get('/api/state')).json()) as any).own, false);
  assert.match((await h.post('/api/runs', { job: 'own', ask: 'Plan a birthday for my dad' })).data.error, /real model/);
  assert.equal((await h.post('/api/runs', { job: 'nope' })).status, 409);
});

test('only what a version made can be fetched', async (t) => {
  const h = await hub(t);
  const { id } = await h.whole('bakery');
  const l = await h.log(id);
  const life = of(l, 'finished')[0]!.life;
  assert.equal((await h.get(`/life/${id}/${life}/index.html`)).status, 200);
  for (const p of [`/life/${id}/${life}/about.txt`, `/life/${id}/${life}/sales-oct-to-dec.csv`, `/life/${id}/${life}/..%2f..%2fmeta.json`, `/life/${id}/${life}/%2e%2e/%2e%2e/meta.json`,
    `/life/${id}/L0/index.html`, `/life/${id}/L99/index.html`, `/life/nope/L7/index.html`, `/given/bakery/..%2fjob.json`, `/given/bakery/kit%2fkit.css`, '/..%2fpackage.json', '/data/seal.key', '/.env']) {
    assert.ok([400, 404].includes((await h.get(p)).status), p);
  }
  assert.match(await (await h.get('/given/bakery/about.txt')).text(), /Hollis Street/);
});

test('the page itself can load nothing from anywhere else', async (t) => {
  const h = await hub(t);
  const res = await h.get('/');
  const policy = res.headers.get('content-security-policy')!;
  assert.match(policy, /default-src 'none'/);
  assert.doesNotMatch(policy, /unsafe|https:|\*/);
  const picture = /property="og:image" content="([^"]+)"/.exec(await res.text())![1]!;
  assert.match(picture, /^http:\/\/localhost:\d+\/og\.png$/, 'a whole address, for the sites that show it');
  assert.equal((await h.get('/og.png')).headers.get('content-type'), 'image/png');
  assert.match(res.headers.get('set-cookie')!, /aml_v=[\w-]+; Path=\/; HttpOnly; SameSite=Lax/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  const again = await h.get('/app.js', { headers: { 'if-none-match': (await h.get('/app.js')).headers.get('etag')! } });
  assert.equal(again.status, 304);
});

test('recordings that ship with it can be played and looked into', async (t) => {
  const h = await hub(t);
  const { recordings } = (await (await h.get('/api/state')).json()) as any;
  assert.deepEqual(Object.keys(recordings), ['bakery', 'dinner', 'flight']);
  const l = await h.log(recordings.bakery.id);
  const life = of(l, 'chosen').at(-1)!.life;
  assert.equal((await h.get(`/life/${recordings.bakery.id}/${life}/index.html`)).status, 200);
  assert.equal((await h.post(`/api/runs/${recordings.bakery.id}/answer`, { life: 'L0', answer: 'x' })).status, 409);
});

test('the front page swaps a rehearsal for the last real run, but never shows what a visitor typed', async (t) => {
  const h = await hub(t);
  const showing = async () => ((await (await h.get('/api/state')).json()) as any).recordings.dinner as { id: string; computers: string };
  await h.whole();
  assert.equal((await showing()).id, 'rec-dinner', 'one rehearsal doesn’t replace another');
  // From here on, as if Sprites and a model were connected.
  Object.assign(h.hub.o.computers, { kind: 'sprites' });
  Object.assign(h.hub.o.brain, { name: 'claude-haiku-5-5' });
  const a = await h.whole(), b = await h.whole();
  assert.deepEqual([(await showing()).id, (await showing()).computers], [a.id, 'sprites']);
  await h.answer(b.id, b.key, 'Asha collects it', 'Let her start', 'Go over');
  assert.equal((await showing()).id, b.id, 'one that has been answered is better');
  await h.answer(b.id, b.key, 'Something rude');
  assert.equal((await showing()).id, 'rec-dinner');
  await h.hub.pin(a.id);
  assert.equal((await showing()).id, a.id, 'and a pinned one stays');
});

test('a restarted hub carries on, and the key still works', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'aml-web-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 }).catch(() => {}));
  const a = await hub(t, {}, [], dir);
  const { data } = await a.post('/api/runs', { job: 'dinner' });
  await a.until(data.id, (l) => of(l, 'asked').length >= 2); // stop it in the middle of things
  await a.close();
  const b = await hub(t, {}, [], dir);
  await b.settled(data.id);
  assert.equal(of(await b.log(data.id), 'finished').length, 8);
  await b.answer(data.id, data.key, 'Asha collects it', 'Wait for me', 'Skip the cheese');
  assert.equal(of(await b.log(data.id), 'chosen').length, 1);
});

test('the doors for its own alarm clock are shut to everyone else', async (t) => {
  const h = await hub(t);
  for (const door of ['night', 'morning', 'sweep', 'rest', 'start', 'pin']) {
    assert.equal((await h.post(`/inside/${door}`)).status, 404, door);
    assert.equal((await h.post(`/inside/${door}`, {}, { 'x-inside': 'guess' })).status, 404);
    assert.equal((await h.post(`/inside/${door}`, {}, { 'x-inside': h.web.inside, 'x-sprite-public-internet': 'true' })).status, 404, 'even with the word, not from outside');
    assert.equal((await h.post(`/inside/${door}`, {}, { 'x-inside': h.web.inside, 'x-sprite-id': 's1' })).status, 404, 'nor by the short address');
  }
  assert.equal((await h.post('/inside/sweep', {}, { 'x-inside': h.web.inside })).status, 200);
});

test('nonsense gets an answer in words and breaks nothing', async (t) => {
  const h = await hub(t);
  assert.equal((await h.post('/api/runs', 'not json')).status, 400);
  assert.equal((await h.post('/api/runs', { job: 'x'.repeat(70_000) })).status, 413);
  for (const p of ['/api/runs/%00/log', '/api/runs/../../log', '/%E0%A4%A', '/life/x/L0/%E0%A4%A', '/api/nope']) assert.ok([400, 404].includes((await h.get(p)).status), p);
  assert.match(await (await h.get('/nope', { headers: { accept: 'text/html' } })).text(), /Back to the start/);
  assert.equal((await h.get('/healthz')).status, 200);
});

// ---- with everything connected ----------------------------------------------------------------------------------------

const OWNER = 'sam@example.com';
const everything = async (t: TestContext, env: Env = {}) => {
  const g = await gateway(t);
  const h = await hub(t, { AML_OWNER: OWNER, TELEGRAM_CHAT: '7', AML_CONTACTS: '{"Asha":"asha@example.com"}', ...env }, g.found, undefined, `${g.url}/workos`);
  return { g, h };
};
/** Go through the sign-in the way a browser does. */
async function signIn(h: Up) {
  const go = await h.get('/auth/in?back=/');
  const to = new URL(go.headers.get('location')!);
  const cookie = go.headers.get('set-cookie')!.split(';')[0]!;
  const back = await h.get(`/auth/callback?code=good-code&state=${to.searchParams.get('state')}`, { headers: { cookie } });
  assert.equal(back.status, 303);
  return back.headers.getSetCookie().find((c) => c.startsWith('aml_me='))!.split(';')[0]!;
}

test('signing in works, and only for the browser that started it', async (t) => {
  const { h } = await everything(t);
  const cookie = await signIn(h);
  const { me } = (await (await h.get('/api/state', { headers: { cookie } })).json()) as any;
  assert.deepEqual({ ...me, jobs: null }, { name: 'Sam', email: OWNER, owner: true, jobs: null });
  const go = await h.get('/auth/in');
  const state = new URL(go.headers.get('location')!).searchParams.get('state');
  assert.equal((await h.get(`/auth/callback?code=good-code&state=${state}`)).status, 400, 'no cookie, no sign-in');
  assert.equal((await h.get('/auth/in?back=//evil.example')).headers.get('location')!.includes('evil'), false);
  assert.equal(((await (await h.get('/api/state', { headers: { cookie: `${cookie}x` } })).json()) as any).me, null, 'a changed cookie is nobody');
});

test('the owner’s job: messages go to people, once, from the version that was picked', async (t) => {
  const { g, h } = await everything(t);
  const cookie = await signIn(h);
  const { id } = await h.whole('dinner', { cookie });
  assert.equal(g.sent.length, 0, 'eight finished versions, and not one message');
  let life = 'L0';
  for (const a of ['Asha collects it', 'Wait for me', 'Skip the cheese']) life = (await h.post(`/api/runs/${id}/answer`, { life, answer: a }, { cookie })).data.life;
  assert.equal(g.sent.length, 0);
  const { data } = await h.post(`/api/runs/${id}/real`, {}, { cookie });
  assert.deepEqual(g.sent.map((s) => [s.via, s.to]), [['mail', ['asha@example.com']]]);
  assert.match(g.sent[0].text, /pick up the cake/);
  assert.match(data.sent.find((s: { to: string }) => s.to === 'Rosa’s Cakes').note, /can’t book or pay/);
});

test('Box ends up holding every road, and the one that was taken', async (t) => {
  const { g, h } = await everything(t);
  const { id, key } = await h.whole('bakery');
  await h.answer(id, key, 'The five', 'Biscuit stars', 'Keep it clean');
  await h.post(`/api/runs/${id}/real`, {}, { 'x-run-key': key });
  for (let i = 0; i < 300 && g.boxPaths().filter((p) => p.includes('The road you took')).length < 5; i++) await new Promise((r) => setTimeout(r, 20));
  const paths = g.boxPaths();
  assert.equal(paths.filter((p) => /Every road\/.*\/index\.html$/.test(p)).length, 8);
  assert.ok(paths.some((p) => /^Ask Me Later\/A website for my bakery, .*\/Every road\/All 23\/Bread first\/Ugly sweater\/index\.html$/.test(p)));
  assert.ok(paths.some((p) => /The road you took\/index\.html$/.test(p)));
  assert.ok(paths.some((p) => /The road you took\/kit\/kit\.css$/.test(p)), 'with its styles, so it opens properly');
  const guide = [...g.box.files.values()].filter((f) => f.name === 'Start here.txt');
  assert.equal(guide.length, 1, 'and one page that explains the folders');
  const said = guide[0]!.data.toString();
  assert.match(said, /8 versions are finished/);
  assert.equal(said.match(/It asked: /g)!.length, 7);
  assert.match(said, /> The five\r\n {4}It asked: Should Biscuit be the star\?/);
});

test('Pinecone: what somebody chose changes what is guessed next time', async (t) => {
  const { g, h } = await everything(t);
  const first = await h.whole('dinner');
  await h.answer(first.id, first.key, 'I’ll bake it');
  for (let i = 0; i < 100 && !g.pine.records.some((r) => r.who.startsWith('visitor-')); i++) await new Promise((r) => setTimeout(r, 20));
  const mine = g.pine.records.filter((r) => r.who.startsWith('visitor-'));
  assert.deepEqual(mine.map((r) => [r.ask, r.chose]), [['Who gets the cake?', 'I’ll bake it']]);
  assert.ok(g.pine.records.some((r) => r.who === 'demo-dinner'), 'and the sample past was stored too');
});

test('the phone: a button press answers, the next question follows, and other chats are ignored', async (t) => {
  const { g, h } = await everything(t);
  const cookie = await signIn(h);
  const { id } = await h.whole('dinner', { cookie });
  const secret = { 'x-telegram-bot-api-secret-token': h.web.telegramSecret! };
  const press = (data: string, chat = 7) => h.post('/telegram', { callback_query: { id: 'q', data, message: { chat: { id: chat } } } }, secret);
  const asked = () => g.told.filter((m) => m.method === 'sendMessage' && m.reply_markup);
  assert.equal(asked().length, 1);
  await press(asked()[0].reply_markup.inline_keyboard[0][0].callback_data, 8);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(of(await h.log(id), 'answered').length, 0);
  for (let i = 0; i < 3; i++) {
    const n = asked().length;
    await press(asked().at(-1).reply_markup.inline_keyboard[0][0].callback_data);
    for (let j = 0; j < 100 && i < 2 && asked().length === n; j++) await new Promise((r) => setTimeout(r, 20));
  }
  await h.until(id, (l) => of(l, 'chosen').length === 1);
  assert.deepEqual(of(await h.log(id), 'answered').map((e) => e.by), ['phone', 'phone', 'phone']);
  assert.equal((await h.post('/telegram', {}, { 'x-telegram-bot-api-secret-token': 'wrong' })).status, 404);
});

test('a question for somebody else: they are asked once, and can answer only that', async (t) => {
  const { g, h } = await everything(t, { AML_OWNER: 'boss@example.com', AML_PEOPLE: `{"people":"${OWNER}"}` });
  // Started by the hub's owner, from inside.
  const { data } = await h.post('/inside/start', { job: 'dinner' }, { 'x-inside': h.web.inside });
  await h.settled(data.id);
  assert.deepEqual(g.sent.filter((s) => s.via === 'workos').map((s) => s.to), [OWNER]);
  assert.equal(g.sent.filter((s) => s.via === 'mail').length, 1);
  assert.equal(of(await h.log(data.id), 'asked')[0]!.who, 'Sam');
  const cookie = await signIn(h); // Sam
  const r = await h.post(`/api/runs/${data.id}/answer`, { life: 'L0', answer: 'I’ll bake it' }, { cookie });
  assert.equal(r.status, 200);
  const q2 = (await h.log(data.id)).find((e) => e.type === 'asked' && e.life === r.data.life) as Extract<Ev, { type: 'asked' }>;
  assert.equal(q2.question.topic, 'time');
  assert.equal((await h.post(`/api/runs/${data.id}/answer`, { life: r.data.life, answer: 'The night before' }, { cookie })).status, 403);
  for (const [what, body] of [['real', {}], ['real', { life: 'L0' }], ['again', { life: 'L0' }], ['later', { life: 'L0' }], ['say', { text: 'Asha collects it' }]] as const) {
    assert.equal((await h.post(`/api/runs/${data.id}/${what}`, body, { cookie })).status, 403, what);
  }
});

test('on GitHub every answer is a branch, the history forks where the agent asked, and only the owner’s jobs go there', async (t) => {
  const g = await gateway(t);
  const h = await hub(t, { AML_OWNER: 'owner', AML_GITHUB_REPO: 'sam-example/roads' }, g.found.filter((f) => f.provider === 'github'));
  const heads = () => [...g.git.refs.keys()].map((r) => r.replace('refs/heads/', ''));
  await h.whole('bakery'); // a stranger's
  assert.deepEqual(heads(), ['main']);

  const { data } = await h.post('/inside/start', { job: 'bakery' }, { 'x-inside': h.web.inside });
  await h.until(data.id, (l) => of(l, 'filed').length === 8);
  const top = `bakery-${data.id.slice(0, 5)}`;
  assert.deepEqual(heads().filter((n) => n !== 'main').sort(), ['all-23', 'the-five'].flatMap((a) => ['biscuit-stars', 'bread-first'].flatMap((b) => ['keep-it-clean', 'ugly-sweater'].map((c) => `${top}/${a}/${b}/${c}`))));
  assert.match(of(await h.log(data.id), 'filed')[0]!.where, /^https:\/\/github\.com\/sam-example\/roads\/tree\/bakery-/);

  // Walk the history from every branch back to the start: one job, three questions deep, forking twice each time.
  const commit = (sha: string) => g.git.things.get(sha) as { message: string; tree: string; parents: string[]; author: { name: string; email: string } };
  const kids = new Map<string, Set<string>>();
  for (const [name, sha] of g.git.refs) {
    if (name.endsWith('/main')) continue;
    for (let at = sha; commit(at).parents[0]; at = commit(at).parents[0]!) kids.set(commit(at).parents[0]!, (kids.get(commit(at).parents[0]!) ?? new Set()).add(at));
  }
  const forks = [...kids].filter(([, k]) => k.size > 1);
  assert.equal(forks.length, 7, '1 + 2 + 4 questions');
  assert.ok(forks.every(([sha, k]) => k.size === 2 && commit(sha).message.startsWith('Asked: ')), 'and nowhere else');
  assert.deepEqual([commit([...g.git.refs.values()].at(-1)!).author.name, commit([...g.git.refs.values()].at(-1)!).author.email], ['sam-example', '42+sam-example@users.noreply.github.com']);

  // Making one real merges it, with everything its page leans on, and leaves what was in main alone.
  await h.answer(data.id, data.key, 'All 23', 'Biscuit stars', 'Ugly sweater');
  const { data: real } = await h.post(`/api/runs/${data.id}/real`, {}, { 'x-run-key': data.key });
  assert.match(real.sent.find((s: { kind: string }) => s.kind === 'publish').note, /Live at https:\/\/sam-example\.github\.io\/roads\/bakery\//);
  const main = commit(g.git.refs.get('refs/heads/main')!);
  assert.deepEqual(main.parents, ['c0', g.git.refs.get(`refs/heads/${top}/all-23/biscuit-stars/ugly-sweater`)]);
  const files = Object.keys(g.git.things.get(main.tree).files);
  for (const f of ['README.md', 'bakery/index.html', 'bakery/kit/kit.css', 'bakery/kit/bakery.woff2', 'bakery/kit/knit.svg']) assert.ok(files.includes(f), `${f} is not in ${files.join(', ')}`);
  assert.equal(new Set(g.asked.filter((a) => a.path.endsWith('/git/blobs')).map((a) => a.json.content)).size, g.asked.filter((a) => a.path.endsWith('/git/blobs')).length, 'and no picture was sent twice');
});

test('the copy of the page that is only files has everything it needs, and knows where the hub is', async (t) => {
  const h = await hub(t);
  const out = await mkdtemp(path.join(tmpdir(), 'aml-site-'));
  t.after(() => rm(out, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 }));
  const said = await promisify(execFile)(process.execPath, [path.resolve(import.meta.dirname, '../scripts/export.ts'), h.url, out]);
  assert.match(said.stdout, /^3 runs and \d+ files/);
  const read = (f: string) => readFile(path.join(out, f), 'utf8');
  const page = await read('index.html');
  assert.match(page, new RegExp(`data-home="${h.url}"`));
  assert.doesNotMatch(page + (await read('app.css')), /(?:href|src)="\/(?!\/)|url\("\//, 'nothing in it depends on being at the top of a site');
  for (const m of page.matchAll(/(?:href|src)="\.\/([\w./-]+)"/g)) await read(m[1]!);
  const state = JSON.parse(await read('state.json'));
  assert.deepEqual([state.own, state.me], [false, null]);
  const { log } = JSON.parse(await read(`runs/${state.recordings.bakery.id}/log.json`)) as { log: Ev[] };
  const done = of(log, 'finished');
  assert.equal(done.length, 8);
  for (const e of done) for (const f of [e.done.page!, 'kit/kit.css', 'kit/bakery.woff2']) await read(`life/${state.recordings.bakery.id}/${e.life}/${f}`);
  await read('given/dinner/guests.txt');
  assert.equal(JSON.parse(await read('memory/0.json')).found[0].past.chose, 'Biscuit', 'it still remembers');
  const { match } = await import(pathToFileURL(path.join(out, 'voice.js')).href) as typeof import('../hub/voice.ts');
  assert.equal(typeof match, 'function', 'and it still understands a sentence');
});

test('a run that is over can be asked out loud and answered in one breath, by anybody, and nothing about it changes', async (t) => {
  const { g, h } = await everything(t);
  const { recordings } = await (await h.get('/api/state')).json() as any;
  const id = recordings.bakery.id, before = JSON.stringify(await h.log(id));
  assert.match(await (await h.get(`/api/runs/${id}/speak?life=L0`)).text(), /five best sellers/);
  const end = of(await h.log(id), 'finished')[0]!;
  assert.match(await (await h.get(`/api/runs/${id}/speak?life=${end.life}`)).text(), /already done\. I finished it \d+ (days|hours|minutes|seconds?) ago/);
  assert.equal((await h.get(`/api/runs/${id}/speak?life=L99`)).status, 404);
  g.hear('All of them, bread first, no sweater');
  const r = await fetch(`${h.url}/api/runs/${id}/hear?life=L0`, { method: 'POST', headers: { 'content-type': 'audio/webm' }, body: 'some audio' });
  const got = await r.json() as any;
  assert.equal(got.text, 'All of them, bread first, no sweater');
  const typed = await h.post(`/api/runs/${id}/hear?life=L0`, { text: 'All 23, bread first, keep it clean' });
  assert.deepEqual(typed.data.heard.map((x: { answer: string }) => x.answer), ['All 23', 'Bread first', 'Keep it clean']);
  assert.equal((await h.post(`/api/runs/${id}/hear?life=L99`, { text: 'All 23' })).status, 409);
  assert.equal(JSON.stringify(await h.log(id)), before);
});

test('its memory can be looked into, and only shows the baker’s decisions and your own', async (t) => {
  const { h } = await everything(t);
  const got = await (await h.get(`/api/memory?job=bakery&q=${encodeURIComponent('Biscuit or bread on the flyer')}`)).json() as any;
  assert.equal(got.kind, 'Pinecone');
  assert.equal(got.found[0].past.chose, 'Biscuit');
  assert.ok(got.found.length <= 4 && got.found.every((x: any, i: number) => !i || x.near <= got.found[i - 1].near));
  assert.ok(!JSON.stringify(got).includes('Asha'), 'nothing from anybody else’s job');
  assert.equal((await h.get('/api/memory?job=nobody&q=x')).status, 422);
  assert.equal((await h.get('/api/memory?job=bakery&q=')).status, 422);
});

test('a version that is in both places says so', async (t) => {
  const g = await gateway(t);
  const h = await hub(t, { AML_OWNER: 'owner', AML_GITHUB_REPO: 'sam-example/roads', AML_BOX_LINK: 'https://app.box.com/s/abc', AML_FILM: 'https://example.com/film.mp4' }, g.found.filter((f) => ['github', 'box'].includes(f.provider)));
  const { data } = await h.post('/inside/start', { job: 'bakery' }, { 'x-inside': h.web.inside });
  await h.until(data.id, (l) => of(l, 'filed').length === 8);
  for (const e of of(await h.log(data.id), 'filed')) { assert.match(e.where, /^https:\/\/github\.com/); assert.match(e.box!, /^Ask Me Later \/ .* \/ Every road \//); }
  const state = await (await h.get('/api/state')).json() as any;
  assert.deepEqual([state.box, state.film], ['https://app.box.com/s/abc', 'https://example.com/film.mp4']);
});

test('speech goes through Deepgram both ways', async (t) => {
  const { g, h } = await everything(t);
  const { id, key } = await h.whole('bakery');
  g.hear('All twenty-three, Biscuit stars, and keep it clean');
  const r = await fetch(`${h.url}/api/runs/${id}/say`, { method: 'POST', headers: { 'content-type': 'audio/webm;codecs=opus', 'x-run-key': key }, body: 'some audio' });
  assert.deepEqual(((await r.json()) as any).heard.map((x: { answer: string }) => x.answer), ['All 23', 'Biscuit stars', 'Keep it clean']);
  const said = await h.get(`/api/runs/${id}/speak?life=L0`);
  assert.equal(said.headers.get('content-type'), 'audio/mpeg');
  assert.match(await said.text(), /five best sellers, or all 23\? The five, or All 23\?/);
});

test('one request to one service that is down doesn’t stop the job', async (t) => {
  const down = await server(t, () => ({ status: 500, json: { error: 'down' } }));
  const h = await hub(t, {}, ['box', 'pinecone', 'deepgram'].map((provider) => ({ provider, name: provider, base: down.url })));
  const { id, key } = await h.whole();
  assert.equal(of(await h.log(id), 'finished').length, 8);
  await h.answer(id, key, 'Asha collects it', 'Let her start', 'Go over');
  assert.equal(of(await h.log(id), 'chosen').length, 1);
});

});
