// The driver for real Sprites, against a stand-in for the platform's socket. The requests are the real ones, and
// the copies on the other end are real copy.ts servers.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Lost } from '../hub/computers/types.ts';
import { Sprites } from '../hub/computers/sprites.ts';
import { platform } from './fakes.ts';
import { events, finished, rig, settled, until } from './helpers.ts';

const driver = (p: Awaited<ReturnType<typeof platform>>, most = 8) =>
  new Sprites({ seed: 'seed', most, org: 'acme', api: `http://127.0.0.1:${p.port}`, mindUrl: p.mindUrl });
const did = (p: Awaited<ReturnType<typeof platform>>, action: string) => p.asked.filter((a) => a.path.endsWith(`/${action}`));

describe('the Sprites driver', { concurrency: 4 }, () => {

test('a whole run: one fork of the seed, seven copies, eight finished versions', async (t) => {
  const p = await platform(t);
  const { run, shelf } = await rig(t, { deps: { computers: driver(p) } });
  run.start();
  await settled(run);
  assert.equal(finished(run).length, 8);
  assert.equal(did(p, 'fork').length, 8);
  assert.deepEqual(did(p, 'fork')[0]!.json, { checkpoint_id: 'blank', new_sprite_name: 'aml-t1-0' });
  assert.equal(did(p, 'fork')[0]!.path, '/v1/sprites/seed/control/fork');
  assert.equal(did(p, 'fork').filter((a) => a.path.includes('/seed/')).length, 1, 'only the first computer comes from the seed');
  assert.equal(new Set(shelf.values()).size > 8, true);
  assert.equal(events(run, 'seat')[0]!.url, 'https://view--aml-t1-0--default--acme.sprites.app/');
  await run.stop();
  assert.deepEqual([...p.up.keys()], ['seed'], 'and every computer is given back');
});

test('with one computer it restores instead, and gets the same eight', async (t) => {
  const p = await platform(t);
  const { run } = await rig(t, { deps: { computers: driver(p, 1) } });
  run.start();
  await settled(run);
  assert.equal(finished(run).length, 8);
  assert.equal(did(p, 'fork').length, 1);
  assert.ok(did(p, 'restore').length >= 7);
  await run.stop();
});

for (const most of [1, 2, 4]) {
  test(`when the plan has room for only ${most}, it finds out by asking, and still finishes all eight`, async (t) => {
    const p = await platform(t);
    p.plan.most = most;
    const { run } = await rig(t, { deps: { computers: driver(p) } });
    run.start();
    await settled(run);
    assert.equal(finished(run).length, 8);
    assert.equal(events(run, 'trouble').length, 0, 'being told there is no room is not a failure');
    assert.ok(events(run, 'seat').some((e) => e.how === 'rewound'));
    const refused = did(p, 'fork').length - new Set(events(run, 'seat').map((e) => e.computer)).size;
    assert.ok(refused >= 1 && refused <= 8, `it asked for one more ${refused} times`);
    await run.stop();
    assert.deepEqual([...p.up.keys()], ['seed']);
  });
}

test('with no room for even the first computer, it says so in words and can be asked again', async (t) => {
  const p = await platform(t);
  p.plan.most = 0;
  const { run } = await rig(t, { depth: 1, deps: { computers: driver(p) } });
  run.start();
  await settled(run);
  assert.match(events(run, 'trouble')[0]!.text, /no room for another computer/);
  p.plan.most = 9;
  run.again('L0');
  await settled(run);
  assert.equal(finished(run).length, 2);
  await run.stop();
});

test('told to wait a minute for a copy, it uses that minute', async (t) => {
  const p = await platform(t);
  const { run } = await rig(t, { depth: 2, deps: { computers: driver(p) } });
  run.start();
  await until(run, 'the first question', () => events(run, 'seat').length === 1);
  for (let i = 0; i < 2; i++) p.trouble.push({ action: 'fork', status: 429, body: '{"error":{"code":"rate_limited"}}', wait: 42 });
  const began = Date.now();
  await settled(run);
  assert.equal(finished(run).length, 4);
  assert.ok(Date.now() - began < 20_000, 'it did not sit and wait');
  await run.stop();
});

test('a moment that has been saved already is not a problem', async (t) => {
  const p = await platform(t);
  const s = driver(p);
  await s.first('one');
  await s.save('one', 'here');
  await s.save('one', 'here');
  assert.equal(did(p, 'checkpoint').length, 2, 'and it is not tried six times');
});

test('busy, throttled and broken answers are tried again', async (t) => {
  const p = await platform(t);
  const s = driver(p);
  p.trouble.push({ action: 'fork', status: 429, body: '{"error":"slow down"}' }, { action: 'fork', status: 409, body: '{"error":"checkpoint in progress"}' }, { action: 'fork', status: 503, body: 'upstream' });
  await s.first('one');
  assert.equal(did(p, 'fork').length, 4);
  assert.deepEqual(await s.ask('one', 'GET', '/health'), { ok: true, name: 'one' });
});

test('if a copy was made but the news got lost, it isn’t made twice', async (t) => {
  const p = await platform(t);
  const s = driver(p);
  p.trouble.push({ action: 'fork', status: 500, body: 'internal_error', after: true });
  await s.first('one');
  assert.equal(did(p, 'fork').length, 2, 'the second try hears that it already exists, and that is good news');
  assert.ok(p.up.has('one'));
});

test('a refusal is final, and says what was refused', async (t) => {
  const p = await platform(t);
  const s = driver(p);
  p.trouble.push({ action: 'fork', status: 403, body: '{"error":"capability not granted: sprite.fork"}' });
  await assert.rejects(s.first('one'), (e: Error) => e instanceof Lost && /sprite\.fork/.test(e.message));
  assert.equal(did(p, 'fork').length, 1);
});

test('an error at the end of a stream counts as an error', async (t) => {
  const p = await platform(t);
  const s = driver(p);
  for (let i = 0; i < 1; i++) p.trouble.push({ action: 'checkpoint', status: 200, body: '{"type":"progress"}\n{"type":"error","error":"disk busy"}\n' });
  await s.first('one');
  await s.save('one', 'here');
  assert.equal(did(p, 'checkpoint').length, 2, 'so it was tried again');
});

test('destroying something that is already gone is fine', async (t) => {
  const p = await platform(t);
  const s = driver(p);
  await s.first('one');
  await s.destroy('one');
  await s.destroy('one');
  assert.equal(p.up.has('one'), false);
});

test('with room for one more Sprite, the seed does the job itself beside a real copy, and is wiped after', async (t) => {
  const p = await platform(t);
  p.plan.most = 1;
  let newest: string | null = null;
  const lend = { get: async () => newest, set: async (l: string) => { newest = l; } };
  const make = () => new Sprites({ seed: 'seed', most: 2, org: 'acme', api: `http://127.0.0.1:${p.port}`, mindUrl: p.mindUrl, lend });
  let s = make();
  const mind = () => s.ask<{ status: string; answers: unknown[] }>('seed', 'GET', '/mind');
  const blanks: (string | null)[] = [];
  for (const id of ['one', 'two', 'three']) {
    const { run } = await rig(t, { id, deps: { computers: s } });
    run.start();
    await settled(run);
    assert.equal(finished(run).length, 8);
    assert.equal(new Set(finished(run).map((l) => l.done!.title)).size, 8, 'eight different endings');
    assert.equal(events(run, 'trouble').length, 0);
    const seats = events(run, 'seat');
    assert.equal(seats[0]!.computer, 'seed');
    assert.equal(seats[0]!.url, 'https://view--seed--default--acme.sprites.app/');
    assert.deepEqual([...new Set(seats.map((e) => e.computer))].sort(), [`aml-${id}-1`, 'seed']);
    assert.equal(seats.filter((e) => e.how === 'copied').length, 1, 'one real copy, and the rest by going back');
    assert.equal(p.up.size, 2);
    await run.stop();
    assert.deepEqual([...p.up.keys()], ['seed'], 'the copy is gone and the seed is not');
    assert.deepEqual([(await mind()).status, (await mind()).answers.length], ['blank', 0], 'nothing of the job is left on it');
    blanks.push(newest);
  }
  assert.equal(new Set(blanks).size, 3, 'its blank moment is saved again after every job, so it is never the oldest one kept');
  assert.ok(did(p, 'checkpoint').filter((a) => a.path.includes('/seed/')).every((a, _, all) => all.filter((b) => b.json.checkpoint_id === a.json.checkpoint_id).length === 1), 'and no two moments on it share a name');

  // A new program for the copies means a new blank moment, and the old one must not come back.
  s = new Sprites({ seed: 'seed', blank: 'blank-v2', most: 2, api: `http://127.0.0.1:${p.port}`, mindUrl: p.mindUrl, lend });
  await s.save('seed', 'blank-v2');
  await s.first('x');
  assert.equal(did(p, 'restore').at(-1)!.json.checkpoint_id, 'blank-v2');
  assert.match(newest!, /^blank-v2\./);

  // The self-check died halfway and left something on it.
  s = make();
  await s.first('y');
  await s.destroy('seed');
  await s.ask('seed', 'POST', '/begin', { messages: [{ role: 'user', content: 'left behind' }], files: [] });
  assert.equal(await s.first('z'), 'seed');
  assert.equal((await mind()).status, 'blank');
});

test('nothing it sends carries a credential', async (t) => {
  const p = await platform(t);
  const s = driver(p);
  await s.first('one');
  for (const a of p.asked) assert.equal(a.headers.authorization, undefined);
});

});
