// The whole deploy, on a pretend Fly.io: what it creates, what it allows, and whether what comes up really works.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import type { Ev } from '../hub/events.ts';
import { COPY, FlyError, HUB, SEED, deploy, down, type Options } from '../scripts/deploy.ts';
import { pack } from '../scripts/pack.ts';
import { SHELL, pretendFly } from './fly.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const opts = (over: Partial<Options> = {}): Options => ({ org: 'acme', owner: 'sam@example.com', most: 8, timezone: 'Asia/Kolkata', ...over });
const quiet = () => {};
const of = <T extends Ev['type']>(l: Ev[], type: T) => l.filter((e): e is Extract<Ev, { type: T }> => e.type === type);

/** What a visitor does: start a job, wait until everything on it is finished. */
async function visit(url: string) {
  const res = await fetch(`${url}/api/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"job":"dinner"}' });
  const { id, key } = (await res.json()) as { id: string; key: string };
  assert.equal(res.status, 201);
  for (let i = 0; i < 900; i++) {
    const { log } = (await (await fetch(`${url}/api/runs/${id}/log`)).json()) as { log: Ev[] };
    if (log.at(-1)?.type === 'settled') return { id, key, log };
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('it never settled');
}

describe('deploying', { concurrency: 3, skip: SHELL ? false : 'there is no bash here to stand in for a Sprite’s' }, () => {

test('from nothing to a hub that finishes a job on Sprites it was allowed to copy', async (t) => {
  const f = await pretendFly(t);
  const said: string[] = [];
  const { base, ok } = await deploy(opts({ set: { AML_GRACE_SECONDS: '0', AML_PACE: '0' } }), f.fly, (l) => said.push(l));
  assert.ok(ok, f.lines.slice(-6).join('\n'));
  assert.equal(base, 'https://aml-hub-x1y2.sprites.app');
  assert.deepEqual([...f.sprites.keys()].sort(), [HUB, SEED], 'the self-check cleaned up after itself');

  const seed = f.sprites.get(SEED)!, hub = f.sprites.get(HUB)!;
  assert.deepEqual([seed.labels, hub.labels], [[COPY], [HUB]]);
  assert.equal(seed.policy, '[{"domain":"*","action":"deny"}]', 'the seed is sealed');
  assert.equal(hub.policy, null);
  assert.equal(seed.public, false);
  assert.ok(hub.public);
  assert.ok(![...seed.services.values()].some((s) => s.endpoint?.port === 8080), 'a Sprite’s own address leads to port 8080, and nothing of ours is there');
  const at = (w: string) => f.lines.findIndex((l) => l.startsWith(w));
  assert.ok(at(`POST /v1/sprites/${SEED}/policy/network`) < at(`POST /v1/sprites/${SEED}/checkpoint`), 'sealed before the first copy can be made of it');
  assert.deepEqual([...hub.alarms.values()].map((a) => [a.cron, a.timezone]), [['0 1 * * *', 'Asia/Kolkata'], ['30 7 * * *', 'Asia/Kolkata']]);
  assert.equal(JSON.stringify([...f.lines]).match(/api[_-]?key|fm2_|sk-ant|bearer/i), null, 'no credential anywhere in it');

  f.used.length = 0;
  const { log, id, key } = await visit(f.url(HUB, 8080));
  assert.equal(of(log, 'finished').length, 8);
  assert.equal(of(log, 'job')[0]!.computers, 'sprites');
  assert.deepEqual(of(log, 'seat').map((e) => e.how).sort().join(), 'copied,copied,copied,copied,copied,copied,copied,first,stayed,stayed,stayed,stayed,stayed,stayed,stayed');
  const copies = [...f.sprites.values()].filter((s) => s.name.includes(id));
  assert.equal(copies.length, 8);
  for (const c of copies) assert.equal(c.policy, seed.policy, `${c.name} is sealed too`);
  assert.deepEqual(new Set(f.used.map((u) => u.service)), new Set(['sprite.fork', 'sprite.checkpoint', 'mind']), 'and it used no right it doesn’t need');

  // What a stranger sees at a copy's public address, according to the platform and to the copy itself.
  const last = of(log, 'finished').at(-1)!, seat = of(log, 'seat').find((e) => e.life === last.life)!;
  assert.equal(seat.url, `https://view--${seat.computer}--default--acme.sprites.app/`);
  const view = f.url(seat.computer, 8081);
  const evidence = (await (await fetch(`${view}/evidence.json`, { headers: { 'x-sprite-name': seat.computer, 'x-sprite-public-internet': 'true' } })).json()) as { computer: string; answers: { answer: string }[]; status: string };
  assert.equal(evidence.computer, seat.computer);
  assert.equal(evidence.status, 'finished');
  assert.equal(evidence.answers.length, 3);
  assert.equal((await fetch(`${f.url(seat.computer, 8082)}/mind`, { headers: { 'x-sprite-public-internet': 'true' } })).status, 403, 'its mind is nobody else’s business');
  assert.ok(key);

  // Its alarm clock runs what it was told to, with the hub's own settings.
  const night = hub.alarms.get('night')!.argv;
  assert.deepEqual(night.slice(0, 2), ['/bin/sh', '-c']);
  assert.match(await f.fly.inside(HUB, night[2]!), /Box isn’t connected/);

  // A second time changes nothing that matters, and moves the alarm to another time zone.
  const before = f.lines.length;
  assert.ok((await deploy(opts({ timezone: 'Europe/London' }), f.fly, quiet)).ok);
  assert.equal(hub.alarms.get('night')!.timezone, 'Europe/London');
  assert.equal(f.grants.size, 6);
  assert.equal(seed.saves.size, 2, 'every job after this one starts from a moment that has just been checked');
  assert.ok(f.lines.length > before);
  const again = (await (await fetch(`${f.url(HUB, 8080)}/api/runs/${id}/log`)).json()) as { log: Ev[] };
  assert.equal(of(again.log, 'finished').length, 8, 'and yesterday’s jobs are still there');

  // And away with it all.
  assert.deepEqual(await down(f.fly, async () => false), [], 'not without being sure');
  const names = await down(f.fly, async () => true);
  assert.equal(names[0], HUB, 'the hub goes first');
  assert.equal(names.length, 10);
  assert.deepEqual([f.sprites.size, f.grants.size], [0, 0]);
});

test('on the Free plan three Sprites are enough, with a real copy in every job', async (t) => {
  const f = await pretendFly(t, { most: 3 });
  const o = opts({ free: true, most: 2, openrouter: true, github: 'sam/roads', set: { AML_GRACE_SECONDS: '0', AML_PACE: '0' } });
  const said: string[] = [];
  const { ok } = await deploy(o, f.fly, (l) => said.push(l));
  assert.ok(ok, f.lines.slice(-6).join('\n'));
  assert.deepEqual(f.connections.map((c) => [c.provider, c.access_policy]), [['openrouter', { name_prefix: HUB, sprite_labels: [HUB], allowed_endpoints: ['/v1/messages'] }]], 'only the hub may use the model, and only to ask it something');
  const url = f.url(HUB, 8080);
  const one = await visit(url);
  assert.equal(of(one.log, 'finished').length, 8);
  assert.deepEqual([...new Set(of(one.log, 'seat').map((e) => e.computer))].sort(), [`aml-${one.id}-1`, SEED]);
  assert.equal(of(one.log, 'seat').filter((e) => e.how === 'copied').length, 1);
  assert.equal(f.sprites.size, 3);
  for (const s of f.sprites.values()) s.asleep = true; // it has been a quiet few minutes since then
  const two = await visit(url);
  assert.equal(of(two.log, 'finished').length, 8);
  assert.deepEqual([...f.sprites.keys()].sort(), [HUB, `aml-${two.id}-1`, SEED].sort(), 'the first job’s copy is gone');
  // The first job's computers are gone, and its answers are not.
  let life = 'L0';
  for (const answer of ['Asha collects it', 'Let her start', 'Go over']) {
    const r = await fetch(`${url}/api/runs/${one.id}/answer`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-run-key': one.key }, body: JSON.stringify({ life, answer }) });
    assert.equal(r.status, 200);
    life = ((await r.json()) as { life: string }).life;
  }
  // The self-check still has room, because the hub lets go of its last job for it.
  assert.match(await f.fly.inside(HUB, `cd /home/sprite/app && /usr/bin/node --env-file=hub.env hub/doctor.ts`), /Everything that is connected works/);
  // Deployed again while a job's leftovers are on the seed: the next one still starts from nothing.
  await visit(url);
  assert.match(said.join('\n'), /https:\/\/github\.com\/login\/oauth\/authorize\?scope=public_repo/, 'only a person can say yes to GitHub');
  f.connections.push({ id: 'conn_gh', provider: 'github', connection_type: 'oauth', access_policy: {} });
  assert.ok((await deploy(o, f.fly, quiet)).ok);
  assert.equal(f.connections.length, 2, 'and it doesn’t ask for a second model');
  assert.deepEqual(f.connections[1]!.access_policy, { name_prefix: HUB, sprite_labels: [HUB], allowed_endpoints: ['/user', '/repos/sam/roads/*'] }, 'one repository and nothing else');
  assert.equal(of((await visit(f.url(HUB, 8080))).log, 'finished').length, 8);
});

test('an old Node is replaced, and a right the documentation left out is found and given', async (t) => {
  const f = await pretendFly(t, { nodeMissing: true, alsoNeeds: 'sprite.create' });
  const said: string[] = [];
  const { ok } = await deploy(opts({ owner: undefined }), f.fly, (l) => said.push(l));
  assert.ok(ok, f.lines.slice(-6).join('\n'));
  assert.ok(f.lines.some((l) => /latest-v24\.x\/SHASUMS256\.txt.*sha256sum -c/.test(l)), 'and what it downloads is checked');
  assert.match(said.join('\n'), /wants sprite\.create as well/);
  assert.ok(f.grants.has('sprite.create/aml-create'));
  assert.equal(f.sprites.get(HUB)!.alarms.size, 0, 'no owner, no alarm clock');
});

test('when Fly.io refuses, it stops there and passes on the reason', async (t) => {
  const f = await pretendFly(t, { most: 1 });
  await assert.rejects(deploy(opts(), f.fly, quiet), (e: Error) => e instanceof FlyError && e.code === 'dollar_trial_limit');
  const g = await pretendFly(t);
  const { api } = g.fly;
  await assert.rejects(deploy(opts(), { ...g.fly, api: (m, at, b) => (at.includes('service-grants') ? Promise.reject(new FlyError(at, '{"error":{"code":"not_found","message":"The label does not exist"}}')) : api(m, at, b)) }, quiet),
    /does not exist/, '“does not exist” is not “already exists”');
});

test('the archive holds everything a hub needs, and unpacks byte for byte', async () => {
  const tar = gunzipSync(pack(ROOT, ['copy', 'jobs', 'package.json']));
  const found = new Map<string, Buffer>();
  for (let at = 0; tar[at]; ) {
    const name = tar.toString('utf8', at, tar.indexOf(0, at)), size = parseInt(tar.toString('latin1', at + 124, at + 135), 8);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : tar[at + i]!;
    assert.equal(parseInt(tar.toString('latin1', at + 148, at + 154), 8), sum, name);
    found.set(name, tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  for (const f of ['copy/copy.ts', 'jobs/bakery/files/kit/bakery.woff2', 'package.json']) assert.deepEqual(found.get(f), await readFile(path.join(ROOT, f)), f);
  assert.equal(tar.length % 512, 0);
});

});
