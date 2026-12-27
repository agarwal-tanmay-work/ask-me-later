// Stand-ins for the outside world, on this machine: the connector gateway with every service behind it, and the
// socket a Sprite uses to control other Sprites. They answer in the shapes the real ones document, and they
// write down everything they are asked, so that tests can check what was sent as well as what came back.

import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { TestContext } from 'node:test';
import type { Found } from '../hub/connectors/gateway.ts';
import { startCopy, type RunningCopy } from '../copy/copy.ts';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export type Asked = { method: string; path: string; headers: IncomingMessage['headers']; body: Buffer; json: any };
type Reply = { status?: number; json?: unknown; body?: Buffer | string; type?: string };

export async function server(t: TestContext, answer: (a: Asked, res: ServerResponse) => Reply | void | Promise<Reply | void>) {
  const asked: Asked[] = [];
  const s = createServer((req, res) => {
    void (async () => {
      const parts: Buffer[] = [];
      for await (const c of req) parts.push(c as Buffer);
      const body = Buffer.concat(parts);
      let json: unknown = null;
      try { json = JSON.parse(body.toString()); } catch { /* not everything is */ }
      const a = { method: req.method!, path: req.url!, headers: req.headers, body, json };
      asked.push(a);
      const r = await answer(a, res);
      if (!r) return;
      res.writeHead(r.status ?? 200, { 'content-type': r.type ?? (r.json !== undefined ? 'application/json' : 'application/octet-stream') });
      res.end(r.json !== undefined ? JSON.stringify(r.json) : r.body);
    })().catch((e: Error) => { res.destroy(e); });
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((r) => { s.close(() => r()); s.closeAllConnections(); }));
  const { port } = s.address() as { port: number };
  return { asked, port, url: `http://127.0.0.1:${port}` };
}

/** Everything a hub can be connected to, behind one address, the way the gateway puts it. */
export async function gateway(t: TestContext) {
  const box = { next: 100, folders: new Map<string, { name: string; parent: string }>(), files: new Map<string, { name: string; parent: string; data: Buffer }>() };
  const pine = { made: false, records: [] as { _id: string; who: string; text: string; ask: string; chose: string; means: string }[] };
  const git = { things: new Map<string, any>([['t0', { kind: 'tree', files: { 'README.md': 'b0' } }], ['c0', { kind: 'commit', message: 'A place for what Ask Me Later makes', tree: 't0', parents: [] }]]), refs: new Map([['refs/heads/main', 'c0']]) };
  const sent: any[] = [];
  const told: any[] = [];
  let hears = '';

  const g = await server(t, (a) => {
    // The gateway strips credentials and adds its own. If one ever arrives here, we sent it by mistake.
    if (a.headers.authorization || a.headers['x-api-key'] || a.headers['api-key']) return { status: 400, json: { error: 'a credential was sent' } };
    const url = new URL(a.path, 'http://x');
    const p = url.pathname;

    // ---- Box
    let m = /^\/box\/2\.0\/folders\/(\d+)\/items$/.exec(p);
    if (m) {
      const entries = [
        ...[...box.folders].filter(([, f]) => f.parent === m![1]).map(([id, f]) => ({ type: 'folder', id, name: f.name })),
        ...[...box.files].filter(([, f]) => f.parent === m![1]).map(([id, f]) => ({ type: 'file', id, name: f.name, size: f.data.length })),
      ];
      return { json: { total_count: entries.length, entries } };
    }
    if (p === '/box/2.0/folders' && a.method === 'POST') {
      const { name, parent } = a.json;
      if ([...box.folders.values()].some((f) => f.name === name && f.parent === parent.id)) return { status: 409, json: { code: 'item_name_in_use' } };
      const id = String(box.next++);
      box.folders.set(id, { name, parent: parent.id });
      return { status: 201, json: { type: 'folder', id, name } };
    }
    if (p === '/box/upload/files/content') {
      const text = a.body.toString('latin1');
      const at = text.indexOf('name="attributes"'), file = text.indexOf('name="file"');
      if (at < 0 || file < at) return { status: 400, json: { message: 'attributes must come before the file' } };
      const attributes = JSON.parse(Buffer.from(text.slice(text.indexOf('\r\n\r\n', at) + 4, text.indexOf('\r\n--', at)), 'latin1').toString('utf8'));
      const start = text.indexOf('\r\n\r\n', file) + 4;
      const data = a.body.subarray(start, text.lastIndexOf('\r\n--'));
      if ([...box.files.values()].some((f) => f.name === attributes.name && f.parent === attributes.parent.id)) return { status: 409, json: { code: 'item_name_in_use' } };
      const id = String(box.next++);
      box.files.set(id, { name: attributes.name, parent: attributes.parent.id, data: Buffer.from(data) });
      return { status: 201, json: { entries: [{ type: 'file', id }] } };
    }
    m = /^\/box\/2\.0\/files\/(\d+)\/content$/.exec(p);
    if (m) return { body: box.files.get(m[1]!)!.data };

    // ---- Pinecone
    if (p === '/pinecone/indexes/ask-me-later') return pine.made ? { json: { name: 'ask-me-later', status: { ready: true } } } : { status: 404, json: { error: { code: 'NOT_FOUND' } } };
    if (p === '/pinecone/indexes/create-for-model') { pine.made = true; return { status: 201, json: { name: a.json.name } }; }
    if (p === '/pinecone/indexes/ask-me-later/records/namespaces/decisions/upsert') {
      for (const line of a.body.toString().trim().split('\n')) { const r = JSON.parse(line); pine.records = [...pine.records.filter((x) => x._id !== r._id), r]; }
      return { status: 201, body: '' };
    }
    if (p === '/pinecone/indexes/ask-me-later/records/namespaces/decisions/search') {
      const { inputs, top_k, filter } = a.json.query;
      const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]+/g));
      const want = words(inputs.text);
      const hits = pine.records.filter((r) => filter.who.$in.includes(r.who)).map((r) => {
        const have = words(r.text);
        const same = [...want].filter((w) => have.has(w)).length / Math.sqrt(want.size * have.size);
        return { _id: r._id, _score: 0.76 + 0.2 * same, fields: r };
      }).sort((x, y) => y._score - x._score).slice(0, top_k);
      return { json: { result: { hits } } };
    }

    // ---- GitHub: one repository, and nothing outside it. A thing's name is what is in it, as in the real one.
    if (p === '/github/user') return { json: { login: 'sam-example', id: 42 } };
    m = /^\/github\/repos\/sam-example\/roads\/git\/(.+)$/.exec(p);
    if (m) {
      const [, what] = m as unknown as [string, string];
      const keep = (kind: string, o: object) => { const sha = createHash('sha1').update(kind + JSON.stringify(o)).digest('hex'); git.things.set(sha, { kind, ...o }); return { status: 201, json: { sha } }; };
      if (what === 'blobs') return keep('blob', { data: a.json.content });
      if (what === 'trees') {
        const on = a.json.base_tree ? git.things.get(a.json.base_tree)!.files : {};
        for (const f of a.json.tree) if (!git.things.has(f.sha)) return { status: 422, json: { message: 'no such blob' } };
        return keep('tree', { files: { ...on, ...Object.fromEntries(a.json.tree.map((f: { path: string; sha: string }) => [f.path, f.sha])) } });
      }
      if (what === 'commits') return keep('commit', { message: a.json.message, tree: a.json.tree, parents: a.json.parents, author: a.json.author, committer: a.json.committer });
      const c = /^commits\/(\w+)$/.exec(what);
      if (c) { const o = git.things.get(c[1]!)!; return { json: { sha: c[1], tree: { sha: o.tree }, parents: o.parents.map((sha: string) => ({ sha })) } }; }
      if (what === 'refs') {
        if (git.refs.has(a.json.ref)) return { status: 422, json: { message: 'Reference already exists' } };
        git.refs.set(a.json.ref, a.json.sha);
        return { status: 201, json: { ref: a.json.ref } };
      }
      const r = /^refs?\/(heads\/.+)$/.exec(what);
      if (r && a.method === 'PATCH') { git.refs.set(`refs/${r[1]}`, a.json.sha); return { json: {} }; }
      if (r) { const sha = git.refs.get(`refs/${r[1]}`); return sha ? { json: { object: { sha } } } : { status: 404, json: { message: 'Not Found' } }; }
    }

    // ---- Deepgram
    if (p === '/deepgram/v1/listen') return { json: { results: { channels: [{ alternatives: [{ transcript: hears, confidence: 0.98 }] }] } } };
    if (p === '/deepgram/v1/speak') return { type: 'audio/mpeg', body: Buffer.from(`audio of: ${a.json.text}`) };

    // ---- WorkOS (its public half and the half that needs the key)
    if (p === '/workos/user_management/authenticate') {
      if (a.json.code !== 'good-code' || !a.json.code_verifier || a.json.client_secret) return { status: 400, json: { error: 'invalid_grant' } };
      return { json: { user: { id: 'user_1', email: 'Sam@Example.com', first_name: 'Sam', last_name: null } } };
    }
    if (p === '/workos/user_management/invitations') { sent.push({ via: 'workos', to: a.json.email }); return { status: 201, json: { id: 'invitation_1' } }; }

    // ---- AgentMail, Telegram, Exa
    if (p === '/agentmail/v0/inboxes') return { json: { inboxes: [{ inbox_id: 'later@agentmail.to' }] } };
    if (p.startsWith('/agentmail/v0/inboxes/') && p.endsWith('/messages/send')) { sent.push({ via: 'mail', from: decodeURIComponent(p.split('/')[4]!), ...a.json }); return { json: { message_id: 'm1' } }; }
    if (p.startsWith('/telegram/')) { told.push({ method: p.split('/').at(-1), ...a.json }); return { json: { ok: true, result: {} } }; }
    if (p === '/exa/search') return { json: { results: [{ title: 'Opening hours', url: 'https://example.com', text: 'Open  until\nsix.' }] } };
    return { status: 404, json: { error: `the fake gateway doesn't know ${a.method} ${p}` } };
  });

  const found: Found[] = ['box', 'pinecone', 'deepgram', 'agentmail', 'exa', 'github'].map((provider) => ({ provider, name: provider, base: `${g.url}/${provider}` }));
  found.push({ provider: 'custom_api', name: 'workos', base: `${g.url}/workos` }, { provider: 'custom_api', name: 'telegram', base: `${g.url}/telegram` });
  /** Where every file in the fake Box is, as a path. */
  const boxPaths = () => [...box.files.values()].map((f) => {
    const parts = [f.name];
    for (let at = f.parent; at !== '0'; at = box.folders.get(at)!.parent) parts.unshift(box.folders.get(at)!.name);
    return parts.join('/');
  }).sort();
  return { ...g, box, pine, git, sent, told, found, boxPaths, hear: (s: string) => { hears = s; } };
}

/**
 * The platform's half of a Sprite: checkpoint, fork, restore and destroy over the socket, and each Sprite's own
 * `mind` service. The copies are real copy.ts servers, so the whole conversation is the real one.
 */
export async function platform(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), 'aml-sprites-'));
  const up = new Map<string, RunningCopy>();
  const labels = new Set<string>();
  const trouble: { action: string; status: number; body: string; after?: boolean; wait?: number }[] = [];
  /** How many Sprites the plan allows beside the seed. */
  const plan = { most: Infinity };
  const home = (n: string) => path.join(root, n, 'life'), saved = (n: string, l: string) => path.join(root, n, 'saves', l);
  const start = async (n: string) => { up.set(n, await startCopy({ home: home(n), name: n, flush: false })); };
  const stop = async (n: string) => { await up.get(n)?.close(); up.delete(n); };
  await start('seed');
  await cp(home('seed'), saved('seed', 'blank'), { recursive: true });
  labels.add('seed/blank');

  const s = await server(t, async (a, res) => {
    const m = /^\/v1\/sprites\/([^/]+)\/control\/(\w+)$/.exec(a.path);
    if (!m) return { status: 404, json: { error: 'not found' } };
    const [, name, action] = m as unknown as [string, string, string];
    const bad = trouble.findIndex((x) => x.action === action);
    const hit = bad >= 0 ? trouble.splice(bad, 1)[0]! : null;
    if (hit?.wait) res.setHeader('retry-after', String(hit.wait));
    if (hit && !hit.after) return { status: hit.status, type: 'application/json', body: hit.body };
    const say = (o: object) => ({ type: 'application/x-ndjson', body: `${JSON.stringify({ type: 'progress' })}\n${JSON.stringify(o)}\n` });
    const id = a.json?.checkpoint_id as string;
    if (!up.has(name)) return { status: 404, json: { error: 'sprite not found' } };
    if (action === 'checkpoint') {
      if (labels.has(`${name}/${id}`)) return { status: 409, json: { code: 'checkpoint_already_exists', error: `Checkpoint ${id} already exists.` } };
      labels.add(`${name}/${id}`);
      await cp(home(name), saved(name, id), { recursive: true });
    } else if (action === 'fork') {
      const to = a.json.new_sprite_name as string;
      if (up.has(to)) return { status: 409, json: { error: { code: 'already_exists', message: `${to} already exists` } } };
      if (up.size - 1 >= plan.most) return { status: 402, json: { error: { code: 'dollar_trial_limit', message: 'Your $1 Fly.io trial is limited to 3 sprites.' } } };
      if (!labels.has(`${name}/${id}`)) return { status: 404, json: { error: 'no such checkpoint' } };
      await cp(saved(name, id), home(to), { recursive: true });
      await start(to);
    } else if (action === 'restore') {
      await stop(name);
      await rm(home(name), { recursive: true, force: true, maxRetries: 8, retryDelay: 40 });
      await cp(saved(name, id), home(name), { recursive: true });
      await start(name);
    } else if (action === 'destroy') await stop(name);
    if (hit) return { status: hit.status, type: 'application/json', body: hit.body }; // it worked, but the news got lost
    return say({ type: 'complete' });
  });
  t.after(async () => {
    await Promise.all([...up.keys()].map(stop));
    await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  return { ...s, trouble, plan, up, mindUrl: (name: string) => (up.has(name) ? `http://127.0.0.1:${up.get(name)!.port}` : 'http://127.0.0.1:1') };
}
