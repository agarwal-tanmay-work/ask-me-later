// A .tgz in forty lines. Every system has a `tar`, but no two of them agree about Windows paths.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

/** Everything under `parts`, as it lies in `root`, in a form that `tar -xzf` understands. */
export function pack(root: string, parts: string[]): Buffer {
  const out: Buffer[] = [];
  const add = (name: string) => {
    const full = path.join(root, name);
    if (statSync(full).isDirectory()) {
      for (const f of readdirSync(full).sort()) add(`${name}/${f}`);
      return;
    }
    const data = readFileSync(full);
    out.push(header(name, data.length), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  };
  for (const p of parts) add(p);
  return gzipSync(Buffer.concat([...out, Buffer.alloc(1024)]));
}

/** One 512 byte block of plain text fields, the way it has been since 1988. */
function header(name: string, size: number): Buffer {
  const b = Buffer.alloc(512);
  const octal = (n: number, at: number, len: number) => b.write(`${n.toString(8).padStart(len - 1, '0')}\0`, at, 'latin1');
  if (Buffer.byteLength(name) > 100) throw new Error(`${name} is too long a name for a tar file`);
  b.write(name, 0);
  octal(0o644, 100, 8); // who may read it
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(size, 124, 12);
  octal(Math.floor(Date.now() / 1000), 136, 12);
  b.write('        0', 148, 'latin1'); // the checksum counts itself as spaces; then "0", an ordinary file
  b.write('ustar\x0000', 257, 'latin1');
  octal(b.reduce((n, x) => n + x, 0), 148, 7);
  return b;
}
