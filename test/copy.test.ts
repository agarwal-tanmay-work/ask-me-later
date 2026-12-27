// One copy's computer: what it lets the agent do, what it refuses, and who may come through which door.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { startCopy } from '../copy/copy.ts';
import type { ActOut, Block, Mind } from '../copy/types.ts';

let n = 0;
const use = (name: string, input: unknown): Block => ({ type: 'tool_use', id: `u${++n}`, name, input });

async function copy(t: TestContext, files: Record<string, string> = { 'notes.txt': 'private' }) {
  const dir = await mkdtemp(path.join(tmpdir(), 'aml-copy-'));
  const home = path.join(dir, 'life');
  const c = await startCopy({ home, name: 'test-copy', flush: false });
  t.after(async () => { await c.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
  const mind = `http://127.0.0.1:${c.port}`, view = `http://127.0.0.1:${c.viewPort}`;
  const post = async (p: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(mind + p, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers });
    return { status: res.status, data: (await res.json()) as ActOut & { error?: string } };
  };
  const now = async () => (await (await fetch(`${mind}/mind`)).json()) as Mind;
  await post('/begin', { messages: [{ role: 'user', content: 'go' }], files: Object.entries(files).map(([p, s]) => ({ path: p, base64: Buffer.from(s).toString('base64') })) });
  const act = async (...content: Block[]) => post('/act', { turn: (await now()).turn, content });
  const said = async () => ((await now()).messages.at(-1)!.content as Block[]).map((b) => String(b.content));
  return { dir, home, mind, view, post, now, act, said };
}
const ASK = { ask: 'Tea or coffee?', why: 'There is only one pot.', topic: 'taste', options: [{ label: 'Tea', means: 'hot' }, { label: 'Coffee', means: 'hotter' }] };
const PLAN = { title: 'A plan', summary: 'It is one.', sections: [{ kind: 'list', heading: 'Things', rows: [{ a: 'x', b: 'y' }] }] };

describe('one copy', { concurrency: 6 }, () => {

test('it reads, writes and lists the files it was given', async (t) => {
  const c = await copy(t);
  await c.act(use('list_files', {}), use('read_file', { path: 'notes.txt' }), use('write_file', { path: 'a/b.txt', text: 'hello' }));
  const [list, read, wrote] = await c.said();
  assert.match(list!, /notes\.txt/);
  assert.equal(read, 'private');
  assert.match(wrote!, /Saved a\/b\.txt \(5 bytes\)/);
  assert.equal(await readFile(path.join(c.home, 'work/a/b.txt'), 'utf8'), 'hello');
});

test('it can’t be talked into leaving its folder', async (t) => {
  const c = await copy(t);
  await writeFile(path.join(c.dir, 'secret.txt'), 'secret');
  const tries = ['../../secret.txt', '..\\..\\secret.txt', '/../../secret.txt', 'a/../../../secret.txt', '....//secret.txt', 'x\0y', ''];
  for (const p of tries) {
    await c.act(use('read_file', { path: p }));
    assert.doesNotMatch((await c.said())[0]!, /^secret$/, p);
    await c.act(use('write_file', { path: p, text: 'gotcha' }));
  }
  assert.equal(await readFile(path.join(c.dir, 'secret.txt'), 'utf8'), 'secret');
  assert.equal((await c.now()).status, 'working', 'and none of it broke anything');
});

test('a link that points out of the folder is refused as well', async (t) => {
  const c = await copy(t);
  await writeFile(path.join(c.dir, 'secret.txt'), 'secret');
  try { await symlink(c.dir, path.join(c.home, 'work', 'out'), 'junction'); } catch { return t.skip('this machine does not allow links'); }
  await c.act(use('read_file', { path: 'out/secret.txt' }));
  assert.match((await c.said())[0]!, /outside the work folder/);
});

test('the same reply sent twice is carried out once', async (t) => {
  const c = await copy(t);
  const body = { turn: 0, content: [use('hold_action', { kind: 'message', to: 'Asha', text: 'hi' })] };
  const [a, b] = await Promise.all([c.post('/act', body), c.post('/act', body)]);
  assert.deepEqual(a.data, b.data);
  assert.equal((await c.now()).held.length, 1);
  assert.equal((await c.now()).turn, 1);
});

test('a reply for the wrong moment is refused', async (t) => {
  const c = await copy(t);
  const r = await c.post('/act', { turn: 7, content: [use('list_files', {})] });
  assert.equal(r.status, 409);
  assert.match(r.data.error!, /Out of step/);
});

test('a question stops it, and the answer becomes the result of that call', async (t) => {
  const c = await copy(t);
  const q = use('ask_owner', ASK);
  const out = await c.act(use('list_files', {}), q);
  assert.equal(out.data.status, 'asked');
  assert.equal((await c.act(use('list_files', {}))).status, 409, 'nothing else happens until there is an answer');
  await c.post('/answer', { turn: 1, answer: 'Tea' });
  const last = (await c.now()).messages.at(-1)!.content as Block[];
  assert.deepEqual(last.map((b) => b.type), ['tool_result', 'tool_result'], 'every call gets its result, in one message');
  assert.equal(last[1]!.tool_use_id, q.id);
  assert.equal(last[1]!.content, 'The owner chose: Tea. (hot)');
});

test('an answer that was never offered is passed on in the owner’s words', async (t) => {
  const c = await copy(t);
  await c.act(use('ask_owner', ASK));
  await c.post('/answer', { turn: 1, answer: 'Just water, thanks' });
  assert.match((await c.said())[0]!, /something else: Just water, thanks/);
});

test('bad questions go back to the model with the reason', async (t) => {
  const c = await copy(t);
  const bad = [{ ...ASK, options: [ASK.options[0]] }, { ...ASK, options: [ASK.options[0], ASK.options[0]] }, { ...ASK, ask: '' }, { ...ASK, options: 'tea' }, null];
  for (const input of bad) {
    const out = await c.act(use('ask_owner', input));
    assert.equal(out.data.status, 'working', JSON.stringify(input));
    const b = ((await c.now()).messages.at(-1)!.content as Block[])[0]!;
    assert.equal(b.is_error, true);
  }
});

test('only one question at a time', async (t) => {
  const c = await copy(t);
  const out = await c.act(use('ask_owner', ASK), use('ask_owner', { ...ASK, ask: 'And sugar?' }));
  assert.equal(out.data.question!.ask, 'Tea or coffee?');
  assert.match((await c.now()).open!.ready[0]!.content, /One question at a time/);
});

test('nothing is ever sent: it is written down, and says so', async (t) => {
  const c = await copy(t);
  await c.act(use('hold_action', { kind: 'message', to: 'Asha', text: 'hi' }));
  assert.match((await c.said())[0]!, /NOT happened/);
  await c.act(use('hold_action', { kind: 'launch', to: 'x', text: 'y' }));
  assert.equal((await c.now()).held.length, 1);
});

test('it can’t claim to be done with nothing to show', async (t) => {
  const c = await copy(t);
  for (const input of [{ title: 'x', summary: 'y' }, { title: 'x', summary: 'y', page: 'missing.html' }, { title: 'x', summary: 'y', page: '../../x.html' }]) {
    assert.equal((await c.act(use('finish', input))).data.status, 'working');
  }
  assert.equal((await c.act(use('finish', PLAN))).data.status, 'finished');
});

test('a reply with no tool in it gets a nudge, so it can’t stall', async (t) => {
  const c = await copy(t);
  const out = await c.act({ type: 'text', text: 'Let me think about that.' });
  assert.equal(out.data.status, 'working');
  assert.match(String((await c.now()).messages.at(-1)!.content), /ask_owner/);
});

test('files that are too big are refused', async (t) => {
  const c = await copy(t);
  await c.act(use('write_file', { path: 'big.txt', text: 'x'.repeat(400_001) }));
  assert.match((await c.said())[0]!, /Too big/);
});

test('commands are off unless this is a sealed Sprite', async (t) => {
  const c = await copy(t);
  await c.act(use('run', { command: 'echo hi' }));
  assert.match((await c.said())[0]!, /switched off/);
});

test('the mind door is closed to the public internet', async (t) => {
  const c = await copy(t);
  for (const p of ['/mind', '/files', '/file/notes.txt', '/health']) {
    const res = await fetch(c.mind + p, { headers: { 'x-sprite-public-internet': 'true' } });
    assert.equal(res.status, 403, p);
  }
  assert.equal((await c.post('/act', { turn: 0, content: [use('list_files', {})] }, { 'x-sprite-public-internet': 'true' })).status, 403);
});

test('the view door shows what the agent made, never the owner’s files', async (t) => {
  const c = await copy(t, { 'notes.txt': 'private', 'kit/art.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' });
  await c.act(use('write_file', { path: 'index.html', text: '<h1>hi</h1>' }));
  await c.act(use('finish', { title: 'Site', summary: 'One page.' })); // it forgot to say which file the page is
  const get = (p: string, init?: RequestInit) => fetch(c.view + p, { redirect: 'manual', ...init });
  assert.equal((await get('/')).headers.get('location'), '/index.html');
  const page = await get('/index.html');
  assert.equal(await page.text(), '<h1>hi</h1>');
  assert.match(page.headers.get('content-security-policy')!, /default-src 'none'/);
  assert.equal((await get('/kit/art.svg')).status, 200);
  for (const p of ['/notes.txt', '/mind.json', '/..%2f..%2fmind.json', '/%2e%2e/mind.json', '/diary.jsonl']) assert.equal((await get(p)).status, 404, p);
  assert.equal((await get('/', { method: 'POST' })).status, 405);
});

test('its evidence says what it was told and what it did, without the owner’s files', async (t) => {
  const c = await copy(t);
  await c.act(use('ask_owner', ASK));
  await c.post('/answer', { turn: 1, answer: 'Tea' });
  await c.act(use('finish', PLAN));
  const e = (await (await fetch(`${c.view}/evidence.json`)).json()) as { computer: string; answers: unknown[]; files: unknown[]; diary: { what: string }[]; finished_at: string };
  assert.equal(e.computer, 'test-copy');
  assert.deepEqual(e.answers, [{ ask: 'Tea or coffee?', answer: 'Tea' }]);
  assert.deepEqual(e.files, []);
  assert.ok(e.diary.some((d) => d.what === 'was told: Tea'));
  assert.ok(Date.parse(e.finished_at) <= Date.now());
});

test('what the agent writes in a plan can’t become markup', async (t) => {
  const c = await copy(t);
  await c.act(use('finish', { ...PLAN, title: '<script>alert(1)</script>', sections: [{ kind: 'list', heading: '<b>x', rows: [{ a: '<img src=x>', b: '"' }] }] }));
  const html = await (await fetch(`${c.view}/`)).text();
  assert.doesNotMatch(html, /<script>|<img|<b>x/);
});

test('it is the same agent after its power is cut', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'aml-copy-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const first = await startCopy({ home: dir });
  const call = (port: number, p: string, body?: unknown) => fetch(`http://127.0.0.1:${port}${p}`, body ? { method: 'POST', body: JSON.stringify(body) } : {}).then((r) => r.json());
  await call(first.port, '/begin', { messages: [{ role: 'user', content: 'go' }], files: [] });
  await call(first.port, '/act', { turn: 0, content: [use('ask_owner', ASK)] });
  const before = await call(first.port, '/mind');
  await first.close();
  const second = await startCopy({ home: dir });
  assert.deepEqual(await call(second.port, '/mind'), before);
  await second.close();
});

test('nonsense is turned away politely', async (t) => {
  const c = await copy(t);
  assert.equal((await c.post('/act', 'not json')).status, 400);
  assert.equal((await c.post('/act', { turn: 0, content: [] })).status, 400);
  assert.equal((await c.post('/begin', { messages: [{ role: 'user', content: 'again' }] })).status, 409);
  assert.equal((await fetch(`${c.mind}/nope`)).status, 404);
});

});
