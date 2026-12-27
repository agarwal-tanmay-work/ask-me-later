// One copy's computer. This file is everything that runs on it.
//
// The agent's mind is mind.json: the plain list of messages so far. An AI model remembers nothing between
// calls, so that file IS the agent. Copy this computer's disk and you have copied the agent mid-thought,
// together with everything it has made. The whole project rests on that.
//
// This computer never talks to an AI, never holds a key, and has no way to act on the world. The hub reads
// the mind, asks the model, and posts the model's reply back here to be carried out.
//
// Two doors:
//   the mind door  (private)  the hub's way in: /begin /mind /act /answer /files
//   the view door  (public)   read only: what the agent made, and the evidence of how. Never the owner's files.
//
// No dependencies, so a fresh copy is ready as soon as Node is.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, open, readFile, readdir, realpath, rename, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { hostname } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  ActIn, ActOut, AnswerIn, BeginIn, Block, Done, FileInfo, Held, Mind, Option, Question, Section, Step, ToolResult,
  ToolUse, Topic,
} from './types.ts';

const MAX_FILE = 400_000; // bytes in one file the agent writes
const MAX_WORK = 8_000_000; // bytes in the whole work folder
const MAX_READ = 24_000; // characters handed back from one read
const MAX_BODY = 24_000_000;

const NUDGE =
  'Carry on. Use ask_owner if you need a decision that is theirs to make, or finish when the work is done.';

class Refused extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type CopyOptions = {
  home: string; port?: number; viewPort?: number; host?: string; name?: string;
  /** Let the agent run commands. Only ever on a sealed Sprite. */
  shell?: boolean;
  /** Force every change onto the disk before answering, so a checkpoint never misses one. On unless this is a stand-in. */
  flush?: boolean;
};
export type RunningCopy = { port: number; viewPort: number; close(): Promise<void> };

export async function startCopy(o: CopyOptions): Promise<RunningCopy> {
  const home = path.resolve(o.home);
  const work = path.join(home, 'work');
  const mindFile = path.join(home, 'mind.json');
  await mkdir(work, { recursive: true });

  // ---- disk ----------------------------------------------------------------------------------------------

  /** Write, flush to disk, then swap into place. A checkpoint taken at any instant sees the old file or the new one. */
  async function save(file: string, data: string | Buffer) {
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.new`;
    const f = await open(tmp, 'w');
    try {
      await f.writeFile(data);
      if (o.flush !== false) await f.sync();
    } finally {
      await f.close();
    }
    for (let i = 0; ; i++) {
      try {
        return await rename(tmp, file);
      } catch (e) {
        if (i >= 5) throw e; // Windows can hold a file for a moment after it is read
        await new Promise((r) => setTimeout(r, 20 * (i + 1)));
      }
    }
  }

  const blank = (): Mind => ({
    status: 'blank', turn: 0, messages: [], open: null, answers: [], held: [], made: [], done: null, last: null, nudges: 0,
  });

  async function load(): Promise<Mind> {
    try {
      return JSON.parse(await readFile(mindFile, 'utf8')) as Mind;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return blank();
      throw e;
    }
  }

  const keep = (m: Mind) => save(mindFile, JSON.stringify(m));

  const diary = (what: string) =>
    appendFile(path.join(home, 'diary.jsonl'), JSON.stringify({ at: new Date().toISOString(), on: o.name ?? hostname(), what }) + '\n');

  /** Turn a path the model wrote into a real one inside the work folder, or refuse. */
  async function inside(p: unknown): Promise<string> {
    if (typeof p !== 'string' || !p.trim() || p.length > 200 || p.includes('\0')) throw new Error('Give a file path.');
    const full = path.resolve(work, p.replaceAll('\\', '/').replace(/^\/+/, ''));
    if (full !== work && !full.startsWith(work + path.sep)) throw new Error('That path is outside the work folder.');
    // A symlink could still point out of the folder, so check where the nearest existing parent really is.
    for (let d = full; d !== work; d = path.dirname(d)) {
      try {
        const real = await realpath(d);
        const root = await realpath(work);
        if (real !== root && !real.startsWith(root + path.sep)) throw new Error('That path is outside the work folder.');
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
    return full;
  }

  async function files(): Promise<FileInfo[]> {
    const out: FileInfo[] = [];
    for (const e of await readdir(work, { recursive: true, withFileTypes: true })) {
      if (!e.isFile() || e.name.endsWith('.new')) continue;
      const full = path.join(e.parentPath, e.name);
      const data = await readFile(full);
      out.push({ path: path.relative(work, full).replaceAll('\\', '/'), bytes: data.length, sha: sha(data) });
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  // ---- what the agent can do on this computer --------------------------------------------------------------

  type Effect = { say: string; step: Step; ask?: Question; done?: Done; bad?: boolean };

  async function use(call: ToolUse, mind: Mind, given: Record<string, string>): Promise<Effect> {
    const i = (call.input ?? {}) as Record<string, unknown>;
    switch (call.name) {
      case 'list_files': {
        const list = await files();
        return {
          say: list.length ? list.map((f) => `${f.path}  (${f.bytes} bytes)`).join('\n') : 'The folder is empty.',
          step: { kind: 'look', text: `Looked through ${list.length} file${list.length === 1 ? '' : 's'}` },
        };
      }
      case 'read_file': {
        const p = await inside(i.path);
        const text = await readFile(p, 'utf8');
        const cut = text.length > MAX_READ;
        return {
          say: cut ? `${text.slice(0, MAX_READ)}\n[cut: ${text.length - MAX_READ} more characters]` : text || '[empty file]',
          step: { kind: 'read', text: `Read ${rel(p)}` },
        };
      }
      case 'write_file': {
        const p = await inside(i.path);
        if (p === work) throw new Error('Give a file name.');
        if (typeof i.text !== 'string') throw new Error('text must be a string.');
        const bytes = Buffer.byteLength(i.text);
        if (bytes > MAX_FILE) throw new Error(`Too big: ${bytes} bytes, the limit is ${MAX_FILE}.`);
        const used = (await files()).reduce((n, f) => n + f.bytes, 0);
        if (used + bytes > MAX_WORK) throw new Error('This computer is out of room for the job.');
        await save(p, i.text);
        if (!mind.made.includes(rel(p))) mind.made.push(rel(p));
        return { say: `Saved ${rel(p)} (${bytes} bytes).`, step: { kind: 'write', text: `Wrote ${rel(p)}` } };
      }
      case 'run': {
        if (!o.shell) throw new Error('Commands are switched off on this computer. Use the file tools.');
        const command = text(i.command, 'command', 4000);
        const r = await shell(command);
        return { say: r.out, bad: r.code !== 0, step: { kind: 'run', text: `Ran ${command.split('\n')[0]!.slice(0, 60)}` } };
      }
      case 'look_up': {
        const q = text(i.query, 'query', 300);
        const found = given[call.id];
        if (found === undefined) throw new Error('Looking things up is not available right now. Work from the files.');
        return { say: found, step: { kind: 'look', text: `Looked up “${q.slice(0, 60)}”` } };
      }
      case 'hold_action': {
        const kinds = ['message', 'booking', 'purchase', 'publish'] as const;
        const kind = kinds.find((k) => k === i.kind);
        if (!kind) throw new Error(`kind must be one of: ${kinds.join(', ')}.`);
        if (mind.held.length >= 8) throw new Error('Eight held actions is the limit for one job.');
        const h: Held = { kind, to: text(i.to, 'to', 120), text: text(i.text, 'text', 1500) };
        mind.held.push(h);
        return {
          say: 'Written down. It has NOT happened and will not unless the owner makes this version real.',
          step: { kind: 'hold', text: { message: `Wrote to ${h.to}, not sent`, booking: `Wrote down a booking with ${h.to}`, purchase: `Wrote down an order from ${h.to}`, publish: 'Got the page ready to publish' }[kind] },
        };
      }
      case 'ask_owner': {
        if (given[call.id]) throw new Error(given[call.id]); // the hub says no: out of questions
        const q = question(i);
        return { say: '', ask: q, step: { kind: 'ask', text: q.ask } };
      }
      case 'finish': {
        if (given[call.id]) throw new Error(given[call.id]); // the hub says not yet: the owner wanted a say first
        const d = await finished(i, mind.made);
        return { say: 'Finished.', done: d, step: { kind: 'finish', text: d.title } };
      }
      default:
        throw new Error(`There is no tool called ${String(call.name).slice(0, 40)}.`);
    }
  }

  const rel = (p: string) => path.relative(work, p).replaceAll('\\', '/');

  function shell(command: string): Promise<{ out: string; code: number }> {
    return new Promise((resolve) => {
      const env = { PATH: process.env.PATH ?? '', HOME: work, LANG: 'C.UTF-8' };
      execFile('/bin/bash', ['-c', command], { cwd: work, env, timeout: 20_000, maxBuffer: 1_000_000, killSignal: 'SIGKILL' },
        (err, stdout, stderr) => {
          const code = err ? Number((err as NodeJS.ErrnoException & { code?: unknown }).code) || 1 : 0;
          const out = `${stdout}${stderr ? `\n[stderr]\n${stderr}` : ''}`.trim();
          resolve({ code, out: `${out.slice(0, 6000) || '[no output]'}${code ? `\n[exit ${code}]` : ''}` });
        });
    });
  }

  async function finished(i: Record<string, unknown>, made: string[]): Promise<Done> {
    let page: string | null = null;
    // If it made a page and forgot to say so, that is still the page.
    const pages = made.filter((f) => f.endsWith('.html')), said = i.page || (pages.includes('index.html') ? 'index.html' : pages.length === 1 ? pages[0] : null);
    if (said) {
      const p = await inside(said);
      if (!p.endsWith('.html')) throw new Error('page must be an .html file you have written.');
      await stat(p).catch(() => {
        throw new Error(`There is no ${rel(p)}. Write it first, then finish.`);
      });
      page = rel(p);
    }
    const sections = (Array.isArray(i.sections) ? i.sections : []).slice(0, 8).map(section);
    if (!page && !sections.length) throw new Error('Finish with a page you wrote, or with sections, so there is something to show.');
    return { title: text(i.title, 'title', 90), summary: text(i.summary, 'summary', 240), page, sections, at: Date.now() };
  }

  // ---- the mind door -------------------------------------------------------------------------------------

  async function begin(b: BeginIn): Promise<ActOut> {
    const m = await load();
    if (m.status !== 'blank') throw new Refused(409, 'This computer already has a mind.');
    if (!Array.isArray(b.messages) || !b.messages.length) throw new Refused(400, 'No job.');
    for (const f of b.files ?? []) await save(await inside(f.path), Buffer.from(f.base64, 'base64'));
    m.status = 'working';
    m.messages = b.messages;
    await keep(m);
    await diary('woke up with a job');
    return outOf(m, []);
  }

  async function act(b: ActIn): Promise<ActOut> {
    const m = await load();
    if (m.last && b.turn === m.last.turn) return m.last.out; // asked twice, done once
    if (m.status !== 'working' || b.turn !== m.turn) throw new Refused(409, `Out of step: this mind is ${m.status} at turn ${m.turn}.`);
    if (!Array.isArray(b.content) || !b.content.length) throw new Refused(400, 'An empty reply.');

    m.messages.push({ role: 'assistant', content: b.content });
    const calls = b.content.filter((c): c is Block & ToolUse => c.type === 'tool_use');
    const results: ToolResult[] = [];
    const steps: Step[] = [];
    let ask: { q: Question; call: string } | null = null;
    let done: Done | null = null;

    for (const call of calls) {
      try {
        if (ask && call.name === 'ask_owner') throw new Error('One question at a time. Ask the next one later.');
        if (done) throw new Error('Already finished.');
        const e = await use(call, m, b.given ?? {});
        steps.push(e.step);
        await diary(e.step.text);
        if (e.ask) ask = { q: e.ask, call: call.id };
        else results.push({ type: 'tool_result', tool_use_id: call.id, content: e.say, ...(e.bad ? { is_error: true } : {}) });
        if (e.done) done = e.done;
      } catch (e) {
        // The model gets the reason and can try again. Nothing it writes can crash its computer.
        results.push({ type: 'tool_result', tool_use_id: call.id, content: (e as Error).message, is_error: true });
        steps.push({ kind: 'oops', text: `Tried ${String(call.name).slice(0, 24)}, and will try again` });
      }
    }

    m.turn++;
    if (ask) {
      m.status = 'asked';
      m.open = { question: ask.q, call: ask.call, ready: results };
    } else if (done) {
      m.status = 'finished';
      m.done = done;
      if (results.length) m.messages.push({ role: 'user', content: results });
    } else if (results.length) {
      m.messages.push({ role: 'user', content: results });
    } else {
      m.nudges++;
      m.messages.push({ role: 'user', content: NUDGE });
    }
    const out = outOf(m, steps);
    m.last = { turn: b.turn, out };
    await keep(m);
    return out;
  }

  /** The owner's answer is simply the result of the tool call that has been waiting for it. */
  async function answer(b: AnswerIn): Promise<ActOut> {
    const m = await load();
    if (m.last && b.turn === m.last.turn) return m.last.out;
    if (m.status !== 'asked' || !m.open || b.turn !== m.turn) throw new Refused(409, `Nothing was asked at turn ${b.turn}.`);
    const said = text(b.answer, 'answer', 400);
    const { question: q, call, ready } = m.open;
    const picked = q.options.find((x) => x.label === said);
    m.messages.push({
      role: 'user',
      content: [...ready, {
        type: 'tool_result', tool_use_id: call,
        content: picked ? `The owner chose: ${picked.label}. (${picked.means})` : `The owner said something else: ${said}`,
      } satisfies ToolResult],
    });
    m.answers.push({ ask: q.ask, answer: said });
    m.open = null;
    m.status = 'working';
    m.turn++;
    const out = outOf(m, []);
    m.last = { turn: b.turn, out };
    await keep(m);
    await diary(`was told: ${said}`);
    return out;
  }

  const outOf = (m: Mind, steps: Step[]): ActOut => ({
    turn: m.turn, status: m.status, steps, question: m.open?.question ?? null, done: m.done, held: m.held,
  });

  // One change to the mind at a time, in the order they arrive.
  let line: Promise<unknown> = Promise.resolve();
  const inLine = <T>(f: () => Promise<T>): Promise<T> => {
    const next = line.then(f, f);
    line = next.catch(() => {});
    return next;
  };

  const mindDoor = createServer((req, res) => {
    void (async () => {
      // The platform sets this on anything that came from the public internet, and callers can't fake it. This door
      // has no public address in the first place, so it is a second lock.
      if (req.headers['x-sprite-public-internet']) throw new Refused(403, 'This door is for the hub.');
      const url = new URL(req.url ?? '/', 'http://copy');
      const route = `${req.method} ${url.pathname}`;
      if (route === 'GET /health') return json(res, 200, { ok: true, name: o.name ?? hostname() });
      if (route === 'GET /mind') return json(res, 200, await inLine(load));
      if (route === 'GET /files') return json(res, 200, await inLine(files));
      if (req.method === 'GET' && url.pathname.startsWith('/file/')) {
        const p = await inside(decodeURIComponent(url.pathname.slice(6))).catch((e: Error) => { throw new Refused(404, e.message); });
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        return res.end(await inLine(() => readFile(p)));
      }
      if (route === 'POST /begin') { const b = await body<BeginIn>(req); return json(res, 200, await inLine(() => begin(b))); }
      if (route === 'POST /act') { const b = await body<ActIn>(req); return json(res, 200, await inLine(() => act(b))); }
      if (route === 'POST /answer') { const b = await body<AnswerIn>(req); return json(res, 200, await inLine(() => answer(b))); }
      throw new Refused(404, 'No such thing here.');
    })().catch((e: Error) => fail(res, e));
  });

  // ---- the view door -------------------------------------------------------------------------------------

  const viewDoor = createServer((req, res) => {
    void (async () => {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new Refused(405, 'Look, don’t touch.');
      const p = decodeURIComponent(new URL(req.url ?? '/', 'http://copy').pathname);
      // On its public address the platform says which Sprite this is, and drops the header if a caller sends it.
      const name = String(req.headers['x-sprite-name'] ?? o.name ?? hostname());
      if (p === '/evidence.json') return json(res, 200, await evidence(name));
      const m = await load();
      if (p === '/') {
        if (m.done?.page) { res.writeHead(302, { location: `/${encodeURI(m.done.page)}` }); return res.end(); }
        return html(res, page(m, name));
      }
      const full = await inside(p).catch(() => null);
      if (!full || !shown(m, rel(full))) throw new Refused(404, 'No such file on this computer.');
      const data = await readFile(full).catch(() => { throw new Refused(404, 'No such file on this computer.'); });
      res.writeHead(200, { ...SAFE, 'content-type': TYPES[path.extname(full).toLowerCase()] ?? 'application/octet-stream' });
      res.end(req.method === 'HEAD' ? undefined : data);
    })().catch((e: Error) => fail(res, e));
  });

  /** What strangers may see: files the agent made, and the art kit it was given to make them with. */
  const shown = (m: Mind, file: string) => m.made.includes(file) || file.startsWith('kit/');

  /** Everything a sceptic would want: which computer this is, what it was told, and when it finished. */
  async function evidence(name: string) {
    const m = await load();
    const lines = (await readFile(path.join(home, 'diary.jsonl'), 'utf8').catch(() => '')).trim();
    return {
      computer: name, status: m.status, answers: m.answers,
      finished_at: m.done ? new Date(m.done.at).toISOString() : null,
      waiting_to_be_sent: m.held.length, files: (await files()).filter((f) => shown(m, f.path)),
      diary: lines ? lines.split('\n').map((l) => JSON.parse(l) as unknown) : [],
    };
  }

  const host = o.host ?? '127.0.0.1';
  const [port, viewPort] = await Promise.all([listen(mindDoor, o.port ?? 0, host), listen(viewDoor, o.viewPort ?? 0, host)]);
  return {
    port, viewPort,
    close: async () => {
      await line;
      await Promise.all([mindDoor, viewDoor].map((s) => new Promise<void>((r) => { s.close(() => r()); s.closeAllConnections(); })));
    },
  };
}

// ---- checking what the model wrote -------------------------------------------------------------------------

function text(v: unknown, name: string, max: number): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${name} must be some text.`);
  return v.trim().slice(0, max);
}

function question(i: Record<string, unknown>): Question {
  const raw = Array.isArray(i.options) ? i.options : [];
  const options: Option[] = raw.map((x) => {
    const r = (x ?? {}) as Record<string, unknown>;
    return { label: text(r.label, 'each option needs a label, which', 48), means: text(r.means, 'each option needs means, which', 160) };
  });
  if (options.length < 2 || options.length > 3) throw new Error('Offer two or three options.');
  if (new Set(options.map((x) => x.label.toLowerCase())).size !== options.length) throw new Error('The options must differ.');
  const topics: readonly Topic[] = ['taste', 'money', 'time', 'people', 'other'];
  return {
    ask: text(i.ask, 'ask', 200), why: text(i.why, 'why', 300),
    topic: topics.find((t) => t === i.topic) ?? 'other', options,
  };
}

function section(x: unknown): Section {
  const r = (x ?? {}) as Record<string, unknown>;
  const kinds = ['timeline', 'list', 'money', 'text'] as const;
  const rows = (Array.isArray(r.rows) ? r.rows : []).slice(0, 24).map((y) => {
    const z = (y ?? {}) as Record<string, unknown>;
    return { a: String(z.a ?? '').slice(0, 300), b: String(z.b ?? '').slice(0, 300) };
  });
  return { kind: kinds.find((k) => k === r.kind) ?? 'list', heading: text(r.heading, 'heading', 60), rows };
}

// ---- small http helpers ------------------------------------------------------------------------------------

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex').slice(0, 16);

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2',
};

/** Pages here are written by a model. They may look nice; they may not run scripts, phone home or be framed by strangers. */
const SAFE = {
  'content-security-policy': "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
};

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(data));
}

function html(res: ServerResponse, body: string) {
  res.writeHead(200, { ...SAFE, 'content-type': 'text/html; charset=utf-8' });
  res.end(body);
}

function fail(res: ServerResponse, e: Error) {
  if (e instanceof URIError) e = new Refused(400, 'That address makes no sense.');
  const known = e instanceof Refused;
  if (!known) console.error(e);
  if (res.headersSent) return res.destroy();
  json(res, known ? (e as Refused).status : 500, { error: known ? e.message : 'Something broke on this computer.' });
}

async function body<T>(req: IncomingMessage): Promise<T> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    n += c.length;
    if (n > MAX_BODY) throw new Refused(413, 'Too big.');
    parts.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as T;
  } catch {
    throw new Refused(400, 'That is not JSON.');
  }
}

const listen = (s: Server, port: number, host: string) =>
  new Promise<number>((resolve, reject) => {
    s.once('error', reject);
    s.listen(port, host, () => resolve((s.address() as { port: number }).port));
  });

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The public page for work that is a plan rather than a website. */
function page(m: Mind, name: string): string {
  const d = m.done;
  const told = m.answers.map((a) => `<li>${esc(a.answer)}</li>`).join('');
  const inner = d
    ? `<h1>${esc(d.title)}</h1><p class="s">${esc(d.summary)}</p>${d.sections.map((s) =>
        `<section><h2>${esc(s.heading)}</h2><dl class="${s.kind}">${s.rows.map((r) => `<div><dt>${esc(r.a)}</dt><dd>${esc(r.b)}</dd></div>`).join('')}</dl></section>`).join('')}`
    : `<h1>Still ${m.status === 'asked' ? 'waiting on a decision' : 'working'}</h1><p class="s">Come back in a moment.</p>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d?.title ?? 'A life in progress')}</title><style>
body{margin:0;font:17px/1.55 ui-sans-serif,system-ui,sans-serif;color:#1c1b22;background:#fff}main{max-width:640px;margin:0 auto;padding:40px 20px 72px}
h1{font-size:32px;line-height:1.15;margin:0 0 8px;letter-spacing:-.02em}h2{font-size:15px;margin:32px 0 8px}.s{margin:0;color:#55535f}
dl{margin:0;border-top:1px solid #dcdae3}dl div{display:grid;grid-template-columns:minmax(88px,30%) 1fr;gap:16px;padding:10px 0;border-bottom:1px solid #dcdae3}
.money div{grid-template-columns:1fr auto}.money dd{font-variant-numeric:tabular-nums}dt{font-weight:600}dd{margin:0}
footer{margin-top:40px;font-size:14px;color:#55535f}ul{margin:4px 0 0;padding-left:18px}</style>
<main>${inner}<footer>This page is served by <b>${esc(name)}</b>, one copy of the agent on its own computer.${told ? ` It was told:<ul>${told}</ul>` : ''}
<p><a href="/evidence.json">See its diary</a></p></footer></main></html>`;
}

// ---- when this file is the program -------------------------------------------------------------------------

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const c = await startCopy({
    home: process.env.AML_HOME ?? path.join(process.env.HOME ?? '.', 'life'),
    // Not 8080: that is where a Sprite's own web address leads, and the mind shouldn't have one.
    port: Number(process.env.AML_MIND_PORT ?? 8082),
    viewPort: Number(process.env.AML_VIEW_PORT ?? 8081),
    host: '0.0.0.0',
    shell: process.env.AML_SHELL === '1',
  });
  console.log(`a copy is up: mind on ${c.port}, view on ${c.viewPort}`);
  for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => void c.close().then(() => process.exit(0)));
}
