// GitHub: every answer is a branch, and the one you make real is merged.
//
//   *   Make it real: Biscuit in the window                 main
//   |\
//   | * Finished: Biscuit in the window                     bakery-x38fx/biscuit-up-top/ugly-sweater
//   | | * Finished: The bun in a sweater                    bakery-x38fx/bun-up-top/ugly-sweater
//   | | * Bun up top
//   | |/
//   | * Biscuit up top
//   | * Asked: Should Biscuit be the big picture?
//   |/
//   *   A place for what Ask Me Later makes
//
// The history is the map: a commit for each moment, with a fork wherever the agent asked something. `git log --graph
// --all` draws it. The connector's own rules allow one repository and nothing else, whatever this program does.

import { createHash } from 'node:crypto';
import { callJson, ServiceError } from './gateway.ts';

/** One moment on the way to a version, oldest first. The last one is the version itself. */
export type Moment = { message: string; at: number };
type FileOut = { path: string; data: Buffer };
type Sha = { sha: string };

const BLANK = [{ path: 'README.md', data: Buffer.from('Nothing is finished at this point on the way. The branches that go through here are.\n') }];

export class GitHub {
  private base: string;
  readonly repo: string;
  private blobs = new Map<string, Promise<string>>();
  private who: Promise<{ name: string; email: string }> | null = null;
  /** `main` moves one step at a time. */
  private line: Promise<unknown> = Promise.resolve();

  constructor(base: string, repo: string) {
    this.base = base;
    this.repo = repo;
  }

  private ask = <T>(at: string, json?: object, method?: string) =>
    callJson<T>('GitHub', `${this.base}${at}`, { ...(json ? { json } : {}), ...(method ? { method } : {}), headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' } });
  private git = <T>(what: string, json?: object, method?: string) => this.ask<T>(`/repos/${this.repo}/git/${what}`, json, method);

  /** Commits carry the account's name and its private address, the way GitHub's own editor signs them. */
  private me() {
    this.who ??= this.ask<{ login: string; id: number }>('/user').then((u) => ({ name: u.login, email: `${u.id}+${u.login}@users.noreply.github.com` }));
    this.who.catch(() => (this.who = null));
    return this.who;
  }

  /** The versions of one job share most of their pictures, so each is only ever sent once. */
  private blob(data: Buffer): Promise<string> {
    const key = createHash('sha256').update(data).digest('hex');
    let p = this.blobs.get(key);
    if (!p) {
      p = this.git<Sha>('blobs', { content: data.toString('base64'), encoding: 'base64' }).then((b) => b.sha);
      this.blobs.set(key, p);
      p.catch(() => this.blobs.delete(key));
    }
    return p;
  }

  private async tree(files: FileOut[], on?: string): Promise<string> {
    const tree = await Promise.all(files.map(async (f) => ({ path: f.path, mode: '100644', type: 'blob', sha: await this.blob(f.data) })));
    return (await this.git<Sha>('trees', { tree, ...(on ? { base_tree: on } : {}) })).sha;
  }

  /** The same moment always makes the same commit, down to its name, so versions that share a past share its commits. */
  private async commit(message: string, tree: string, parents: string[], at: number): Promise<string> {
    const by = { ...(await this.me()), date: new Date(at).toISOString().replace(/\.\d+Z$/, 'Z') };
    return (await this.git<Sha>('commits', { message, tree, parents, author: by, committer: by })).sha;
  }

  private head = async () => (await this.git<{ object: Sha }>('ref/heads/main')).object.sha;

  /** Put a finished version on a branch of its own. Answers with the branch's address. */
  async branch(name: string, way: Moment[], files: FileOut[]): Promise<string> {
    const nothing = await this.tree(BLANK);
    let at = await this.root();
    for (const [i, m] of way.entries()) at = await this.commit(m.message, i === way.length - 1 ? await this.tree(files) : nothing, [at], m.at);
    try {
      await this.git('refs', { ref: `refs/heads/${name}`, sha: at });
    } catch (e) {
      if (!(e instanceof ServiceError) || e.status !== 422) throw e; // it is there already, from before a restart
      await this.git(`refs/heads/${name}`, { sha: at, force: true }, 'PATCH');
    }
    return `https://github.com/${this.repo}/tree/${name}`;
  }

  /** Every job starts where the repository did, so that the forks in the history are the agent's and nobody else's. */
  private first: Promise<string> | null = null;
  private root() {
    this.first ??= (async () => {
      for (let sha = await this.head(); ; ) {
        const { parents } = await this.git<{ parents: Sha[] }>(`commits/${sha}`);
        if (!parents.length) return sha;
        sha = parents[0]!.sha;
      }
    })();
    this.first.catch(() => (this.first = null));
    return this.first;
  }

  /** Merge a version into `main`, in a folder named after the job. GitHub Pages does the rest. Answers with where it is live. */
  publish(folder: string, branch: string, title: string, files: FileOut[]): Promise<string> {
    const next = this.line.then(async () => {
      const [head, theirs] = await Promise.all([this.head(), this.git<{ object: Sha }>(`ref/heads/${branch}`).then((r) => r.object.sha, () => null)]);
      const { tree } = await this.git<{ tree: Sha }>(`commits/${head}`);
      const now = await this.tree(files.map((f) => ({ ...f, path: `${folder}/${f.path}` })), tree.sha);
      const sha = await this.commit(`Make it real: ${title}`, now, [head, ...(theirs ? [theirs] : [])], Date.now());
      await this.git('refs/heads/main', { sha }, 'PATCH');
      const [owner, name] = this.repo.split('/') as [string, string];
      return `https://${owner.toLowerCase()}.github.io/${name}/${folder}/`;
    });
    this.line = next.catch(() => {});
    return next;
  }
}

/** Answers as part of a branch's name: `Biscuit up top!` is `biscuit-up-top`. */
export const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'that';
