// What happens when a free model has nothing left for the day.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Claude } from '../hub/brains/claude.ts';
import { Gemini, contents } from '../hub/brains/gemini.ts';
import { Relay } from '../hub/brains/relay.ts';
import { Declined, Spent, type Brain, type Thought } from '../hub/brains/types.ts';
import { server } from './fakes.ts';

const thought: Thought = { job: 'own', system: 'Be good.', messages: [{ role: 'user', content: 'Go.' }], canLookUp: false };
const says = (name: string, f: () => void = () => {}): Brain & { n: number } => ({ name, n: 0, async think() { this.n++; f(); return { content: [{ type: 'text', text: name }], usd: 0 }; } });

test('when the first has done its share, the next carries on, and the first is left alone', async () => {
  const a = says('a', () => { throw new Spent('no more'); }), b = says('b'), r = new Relay(a, b);
  assert.equal(r.name, 'a');
  for (let i = 0; i < 3; i++) assert.equal((await r.think(thought)).content[0]!.text, 'b');
  assert.deepEqual([a.n, b.n, r.name, r.restsUntil], [1, 3, 'b', 0]);
});

test('when nobody is left it says so, and knows until when', async () => {
  const r = new Relay(says('a', () => { throw new Spent('no more'); }));
  await assert.rejects(r.think(thought), /done all they do in a day/);
  assert.ok(r.restsUntil > Date.now() && r.restsUntil <= Date.now() + 2 * 3_600_000);
});

test('any other trouble is passed on: a refusal isn’t shopped around', async () => {
  const b = says('b'), r = new Relay(says('a', () => { throw new Declined('no'); }), b);
  await assert.rejects(r.think(thought), Declined);
  assert.equal(b.n, 0);
});

test('OpenRouter saying the day’s free requests are gone counts, and nobody else on the same allowance is asked', async (t) => {
  const g = await server(t, () => ({ status: 429, json: { type: 'error', error: { type: 'rate_limit_error', message: 'Rate limit exceeded: free-models-per-day-high-balance. ' } } }));
  const c = new Claude({ model: 'x/one:free', spares: ['x/two:free'], effort: 'medium', gateway: g.url, router: true, shell: true, haste: 0 });
  await assert.rejects(c.think(thought), Spent);
  assert.equal(g.asked.length, 1);
});

test('Gemini is sent the whole conversation in its own shape, no key, and answers in ours', async (t) => {
  const g = await server(t, () => ({ json: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'hmm', thought: true }, { functionCall: { name: 'read_file', args: { path: 'a.txt' } }, thoughtSignature: 'abc' }] } }] } }));
  const got = await new Gemini({ gateway: g.url, model: 'gemini-flash-lite-latest', shell: true }).think({
    ...thought, messages: [{ role: 'user', content: 'Go.' }, { role: 'assistant', content: [{ type: 'thinking', thinking: 'x' }, { type: 'tool_use', id: 't1', name: 'list_files', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a.txt' }] }],
  });
  const [a] = g.asked, sent = (a as any).json;
  assert.equal(a!.path, '/v1beta/models/gemini-flash-lite-latest:generateContent');
  assert.equal(a!.headers['x-goog-api-key'], undefined);
  assert.equal(sent.systemInstruction.parts[0].text, 'Be good.');
  assert.deepEqual(sent.contents.map((c: { role: string }) => c.role), ['user', 'model', 'user']);
  assert.deepEqual(sent.contents[2].parts[0].functionResponse, { name: 'list_files', response: { result: 'a.txt' } });
  assert.ok(sent.tools[0].functionDeclarations.some((f: { name: string }) => f.name === 'ask_owner'));
  assert.equal(got.content.length, 1);
  assert.deepEqual([got.content[0]!.name, got.content[0]!.input, got.usd], ['read_file', { path: 'a.txt' }, 0]);
  assert.match(String(got.content[0]!.id), /^g/);
});

test('Gemini’s own daily limit counts as spent, and a refusal as a refusal', async (t) => {
  const full = await server(t, () => ({ status: 429, json: { error: { message: 'Quota exceeded for metric: generate_content_free_tier_requests, quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier' } } }));
  await assert.rejects(new Gemini({ gateway: full.url, model: 'm', shell: false }).think(thought), Spent);
  const no = await server(t, () => ({ json: { promptFeedback: { blockReason: 'SAFETY' } } }));
  await assert.rejects(new Gemini({ gateway: no.url, model: 'm', shell: false }).think(thought), Declined);
});

test('a turn with nothing in it still says something, because an empty one is refused', () => {
  assert.deepEqual(contents([{ role: 'assistant', content: [{ type: 'thinking', thinking: 'x' }] }]), [{ role: 'model', parts: [{ text: '…' }] }]);
});
