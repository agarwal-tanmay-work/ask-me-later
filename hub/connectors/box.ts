// Box: every version is filed, and the folders are the decisions.
//
//   Ask Me Later / A website for my bakery, Dec 27 / Every road / The five / Biscuit stars / Ugly sweater / index.html
//                                                  / The road you took / index.html
//
// The path to a file is the list of answers that made it. Jobs can start here too: put a folder in
// "Ask Me Later / Jobs" and the agent gets a copy of what is in it.
//
// The connector can list, read, make folders and upload. It can't delete, move or rename, which suits us:
// nothing the agent files can replace something of yours.

import { call, callJson, ServiceError } from './gateway.ts';

type Item = { type: string; id: string; name: string; size?: number };

export class Box {
  private base: string;
  private known = new Map<string, Promise<string>>();

  constructor(base: string) {
    this.base = base;
  }

  async items(folder: string): Promise<Item[]> {
    const r = await callJson<{ entries?: Item[] }>('Box', `${this.base}/2.0/folders/${folder}/items?fields=name,type,size&limit=1000`);
    return r.entries ?? [];
  }

  /** Find a folder by name, or make it. Two versions finishing together ask for the same folder only once. */
  private folder(name: string, parent: string): Promise<string> {
    const key = `${parent}/${name}`;
    let p = this.known.get(key);
    if (!p) {
      p = this.findOrMake(name, parent);
      this.known.set(key, p);
      p.catch(() => this.known.delete(key));
    }
    return p;
  }

  private async findOrMake(name: string, parent: string): Promise<string> {
    const there = (await this.items(parent)).find((i) => i.type === 'folder' && i.name === name);
    if (there) return there.id;
    try {
      return (await callJson<{ id: string }>('Box', `${this.base}/2.0/folders`, { json: { name, parent: { id: parent } } })).id;
    } catch (e) {
      if (!(e instanceof ServiceError) || e.status !== 409) throw e;
      const again = (await this.items(parent)).find((i) => i.type === 'folder' && i.name === name); // somebody just made it
      if (!again) throw e;
      return again.id;
    }
  }

  async path(...names: string[]): Promise<string> {
    let at = '0';
    for (const n of names) at = await this.folder(safe(n), at);
    return at;
  }

  async upload(folder: string, name: string, data: Buffer): Promise<void> {
    const form = new FormData();
    form.append('attributes', JSON.stringify({ name: safe(name), parent: { id: folder } })); // must come before the file
    form.append('file', new Blob([new Uint8Array(data)]), safe(name));
    try {
      await call('Box', `${this.base}/upload/files/content`, { body: form, timeout: 90_000 });
    } catch (e) {
      if (!(e instanceof ServiceError) || e.status !== 409) throw e; // 409: it is already there, from an earlier try
    }
  }

  /** File one version. Returns where it went, in words. */
  async file(where: string[], files: { path: string; data: Buffer }[]): Promise<string> {
    const folder = await this.path(...where);
    for (const f of files) {
      const parts = f.path.split('/');
      let at = folder;
      for (const dir of parts.slice(0, -1)) at = await this.folder(safe(dir), at);
      await this.upload(at, parts.at(-1)!, f.data);
    }
    return where.map(safe).join(' / ');
  }

  /** Everything in a job folder, up to a sensible size. */
  async download(folder: string, room = 8_000_000, prefix = ''): Promise<{ path: string; data: Buffer }[]> {
    const out: { path: string; data: Buffer }[] = [];
    for (const i of await this.items(folder)) {
      if (i.type === 'folder' && prefix.split('/').length < 4) {
        const inner = await this.download(i.id, room, `${prefix}${i.name}/`);
        for (const f of inner) room -= f.data.length;
        out.push(...inner);
      } else if (i.type === 'file' && (i.size ?? 0) <= room) {
        const data = Buffer.from(await (await call('Box', `${this.base}/2.0/files/${i.id}/content`, { timeout: 90_000 })).arrayBuffer());
        room -= data.length;
        out.push({ path: prefix + i.name, data });
      }
    }
    return out;
  }
}

/** Box won't take slashes, or names that begin or end with a space. */
const safe = (s: string) => s.replace(/[\\/]/g, '-').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120) || 'Untitled';
