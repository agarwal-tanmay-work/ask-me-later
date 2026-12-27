// The Claude module, against a stand-in for the gateway that streams back what the Messages API streams.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { ServerResponse } from 'node:http';
import { Claude, routed } from '../hub/brains/claude.ts';
import { Declined, type Thought } from '../hub/brains/types.ts';
import { systemPrompt } from '../hub/mind.ts';
import { server, type Asked } from './fakes.ts';

type Part = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown } | { type: 'thinking'; thinking: string; signature: string };

function stream(res: ServerResponse, model: string, parts: Part[], stop: string, usage = {}) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, cache_creation_input_tokens: 2000, cache_read_input_tokens: 4000, output_tokens: 1, ...usage } } });
  parts.forEach((p, index) => {
    if (p.type === 'text') {
      send('content_block_start', { index, content_block: { type: 'text', text: '' } });
      if (p.text) send('content_block_delta', { index, delta: { type: 'text_delta', text: p.text } });
    } else if (p.type === 'thinking') {
      send('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } });
      send('content_block_delta', { index, delta: { type: 'signature_delta', signature: p.signature } });
    } else {
      send('content_block_start', { index, content_block: { type: 'tool_use', id: p.id, name: p.name, input: {} } });
      const json = JSON.stringify(p.input);
      for (let i = 0; i < json.length; i += 40) send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: json.slice(i, i + 40) } });
    }
    send('content_block_stop', { index });
  });
  send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 500 } });
  send('message_stop', {});
  res.end();
}

const thought = (over: Partial<Thought> = {}): Thought => ({
  job: 'bakery', system: systemPrompt(3), messages: [{ role: 'user', content: 'Make a page.' }], canLookUp: false, ...over,
});
const writes: Part = { type: 'tool_use', id: 'toolu_1', name: 'write_file', input: { path: 'index.html', text: '<h1>hello</h1>'.repeat(30) } };

async function claude(t: TestContext, model: string, answer: (a: Asked, res: ServerResponse) => void) {
  const g = await server(t, (a, res) => { answer(a, res); });
  return { g, brain: new Claude({ model, effort: 'medium', gateway: g.url, shell: true }) };
}

test('it sends no key of any kind, even when there is one lying about', async (t) => {
  const had = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-must-not-be-sent';
  t.after(() => { if (had === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = had; });
  const { g, brain } = await claude(t, 'claude-haiku-5-5', (_, res) => stream(res, 'claude-haiku-5-5', [writes], 'tool_use'));
  await brain.think(thought());
  const [a] = g.asked;
  assert.equal(a!.path, '/v1/messages');
  assert.equal(a!.headers['x-api-key'], undefined);
  assert.equal(a!.headers.authorization, undefined);
  assert.doesNotMatch(JSON.stringify(a!.headers) + a!.body.toString(), /sk-ant/);
});

test('it asks the way it means to: cached, streamed, with every tool', async (t) => {
  const { g, brain } = await claude(t, 'claude-haiku-5-5', (_, res) => stream(res, 'claude-haiku-5-5', [writes], 'tool_use'));
  await brain.think(thought());
  const b = g.asked[0]!.json;
  assert.equal(b.model, 'claude-haiku-5-5');
  assert.equal(b.stream, true);
  assert.deepEqual(b.cache_control, { type: 'ephemeral' });
  assert.deepEqual(b.output_config, { effort: 'medium' });
  assert.deepEqual(b.tools.map((x: { name: string }) => x.name), ['list_files', 'read_file', 'write_file', 'hold_action', 'ask_owner', 'finish', 'run']);
  assert.ok(b.tools.every((x: { eager_input_streaming: boolean }) => x.eager_input_streaming));
  assert.equal(b.fallbacks, undefined, 'Haiku has none');
});

test('it hands back whole tool calls, and reports files as they are written', async (t) => {
  const { brain } = await claude(t, 'claude-haiku-5-5', (_, res) => stream(res, 'claude-haiku-5-5', [{ type: 'text', text: 'Here goes.' }, writes], 'tool_use'));
  const seen: [string, number][] = [];
  const r = await brain.think(thought({ onWriting: (f, n) => { seen.push([f, n]); } }));
  assert.deepEqual(r.content.map((b) => b.type), ['text', 'tool_use']);
  assert.deepEqual(r.content[1]!.input, writes.type === 'tool_use' ? writes.input : null);
  assert.equal(seen[0]?.[0], 'index.html');
});

test('it knows what that cost', async (t) => {
  const { brain } = await claude(t, 'claude-haiku-5-5', (_, res) => stream(res, 'claude-haiku-5-5', [writes], 'tool_use'));
  // 1000 fresh at $0.10, 2000 written at $0.125, 4000 read at $0.01, 500 out at $0.50, all per million
  assert.ok(Math.abs((await brain.think(thought())).usd - (100 + 250 + 40 + 250) / 1e6) < 1e-9);
});

test('a long prompt costs Haiku’s higher price', async (t) => {
  const { brain } = await claude(t, 'claude-haiku-5-5', (_, res) => stream(res, 'claude-haiku-5-5', [writes], 'tool_use', { input_tokens: 100_001, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }));
  assert.ok(Math.abs((await brain.think(thought())).usd - ((100_001 * 0.1 + 500 * 0.5) * 5) / 1e6) < 1e-9);
});

test('thinking goes back exactly as it came, and empty text is dropped', async (t) => {
  const { brain } = await claude(t, 'claude-haiku-5-5', (_, res) => stream(res, 'claude-haiku-5-5', [{ type: 'thinking', thinking: '', signature: 'abc123' }, { type: 'text', text: '' }, writes], 'tool_use'));
  const r = await brain.think(thought());
  assert.deepEqual(r.content.map((b) => b.type), ['thinking', 'tool_use']);
  assert.equal(r.content[0]!.signature, 'abc123');
});

test('the larger model is asked with a fallback, so a declined request isn’t the end', async (t) => {
  const { g, brain } = await claude(t, 'claude-opus-5-6', (_, res) => stream(res, 'claude-opus-5-6', [writes], 'tool_use'));
  const r = await brain.think(thought());
  assert.equal(g.asked[0]!.json.fallbacks, 'default');
  assert.match(String(g.asked[0]!.headers['anthropic-beta']), /server-side-fallback/);
  assert.equal(r.content[0]!.name, 'write_file');
});

test('declining is final', async (t) => {
  const { g, brain } = await claude(t, 'claude-haiku-5-5', (_, res) => stream(res, 'claude-haiku-5-5', [], 'refusal'));
  await assert.rejects(brain.think(thought()), Declined);
  assert.equal(g.asked.length, 1);
});

test('a reply that was cut off is not carried out', async (t) => {
  const { brain } = await claude(t, 'claude-haiku-5-5', (_, res) => stream(res, 'claude-haiku-5-5', [writes], 'max_tokens'));
  await assert.rejects(brain.think(thought()), /cut off/);
});

test('when the service is overloaded it waits and tries again', async (t) => {
  let n = 0;
  const { g, brain } = await claude(t, 'claude-haiku-5-5', (_, res) => {
    if (n++ < 1) { res.writeHead(529, { 'content-type': 'application/json', 'retry-after': '0' }); res.end('{"type":"error","error":{"type":"overloaded_error","message":"busy"}}'); return; }
    stream(res, 'claude-haiku-5-5', [writes], 'tool_use');
  });
  await brain.think(thought());
  assert.equal(g.asked.length, 2);
});

test('when a free model is too busy it asks the next one at once, and waits only when they all are', async (t) => {
  let n = 0;
  const g = await server(t, (_, res) => {
    if (n++ < 5) { res.writeHead(n === 2 ? 503 : 429, { 'content-type': 'application/json' }); res.end('{"type":"error","error":{"type":"rate_limit_error","message":"Provider returned error"}}'); return; }
    stream(res, 'x', [writes], 'tool_use');
  });
  const free = (haste: number) => new Claude({ model: 'z-ai/glm-5.3:free', spares: ['particle-ai/particle-1:free'], effort: 'medium', gateway: g.url, router: true, shell: true, haste });
  const r = await free(0.001).think(thought());
  assert.equal(r.content[0]!.name, 'write_file');
  assert.equal(r.usd, 0, 'no bill came with it, and it is a free one');
  assert.deepEqual(g.asked.map((a) => a.json.model), ['z-ai/glm-5.3:free', 'particle-ai/particle-1:free', 'z-ai/glm-5.3:free', 'particle-ai/particle-1:free', 'z-ai/glm-5.3:free', 'particle-ai/particle-1:free']);
  assert.equal(free(1).name, 'glm-5.3');
  n = -1000;
  await assert.rejects(free(0.001).think(thought()), /Provider returned error/, 'but not for ever');
});

test('through OpenRouter’s connector it says the same things and believes the bill', async (t) => {
  const g = await server(t, (_, res) => { stream(res, 'anthropic/claude-haiku-5.5', [writes], 'tool_use', { cost: 0.00123 }); });
  const brain = new Claude({ model: 'claude-haiku-5-5', effort: 'medium', gateway: `${g.url}/v1/gateway/openrouter/conn_1`, router: true, shell: true });
  const r = await brain.think(thought());
  const [a] = g.asked;
  assert.equal(a!.path, '/v1/gateway/openrouter/conn_1/v1/messages');
  assert.equal(a!.json.model, 'anthropic/claude-haiku-5.5');
  assert.equal(a!.headers['x-api-key'], undefined);
  assert.equal(a!.headers.authorization, undefined);
  assert.ok(a!.json.tools.every((x: object) => !('eager_input_streaming' in x)), 'that one is only for Anthropic itself');
  assert.equal(a!.json.fallbacks, undefined);
  assert.equal(r.usd, 0.00123);
  assert.equal(brain.name, 'claude-haiku-5-5', 'and the page calls it by its usual name');

  assert.equal(routed('claude-opus-5-6'), 'anthropic/claude-opus-5.6');
  assert.equal(routed('z-ai/glm-5.3:free'), 'z-ai/glm-5.3:free');
});
