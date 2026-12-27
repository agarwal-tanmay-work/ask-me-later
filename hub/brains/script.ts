// A stand-in for the model: it follows a script written for each demo job.
//
// It exists so the whole machine can be tested, and tried, without an account. Everything around it is the real
// thing: the same engine, the same copies, the same files. The page says "Rehearsal" whenever it is in use.

import type { Block, Msg } from '../../copy/types.ts';
import type { Brain, Thought } from './types.ts';

/** Given what the owner has said so far, the replies up to the next question or the finish. */
export type Script = (said: string[]) => Block[][];

let n = 0;
export const use = (name: string, input: unknown): Block => ({ type: 'tool_use', id: `toolu_script_${++n}`, name, input });
export const read = (path: string) => use('read_file', { path });

/** Like a real model, it knows only what is in the messages: what it was told, and how much it has said since. */
export function where(messages: Msg[]): { said: string[]; since: number } {
  const said: string[] = [];
  let since = 0;
  for (const m of messages) {
    if (m.role === 'assistant') since++;
    else if (typeof m.content !== 'string') {
      for (const b of m.content) {
        const hit = /^The owner (?:chose: (.*?)\. \(|said something else: (.*)$)/s.exec(String(b.content ?? ''));
        if (hit) { said.push(hit[1] ?? hit[2]!); since = 0; }
      }
    }
  }
  return { said, since };
}

export class Scripted implements Brain {
  readonly name = 'a script';
  private scripts: Record<string, Script>;
  private pace: number;

  /** `pace` is roughly how many milliseconds a reply takes. Zero for tests. */
  constructor(scripts: Record<string, Script>, pace = 0) {
    this.scripts = scripts;
    this.pace = pace;
  }

  async think(t: Thought): Promise<{ content: Block[]; usd: number }> {
    const { said, since } = where(t.messages);
    const replies = this.scripts[t.job]!(said);
    const content = replies[Math.min(since, replies.length - 1)]!;
    if (this.pace) {
      const file = content.find((b) => b.name === 'write_file')?.input as { path: string; text: string } | undefined;
      const beats = file ? 6 : 2;
      for (let i = 1; i <= beats; i++) {
        await new Promise((r) => setTimeout(r, (this.pace / beats) * (0.6 + Math.random() * 0.8)));
        if (file) t.onWriting?.(file.path, Math.round((Buffer.byteLength(file.text) * i) / beats));
      }
    }
    return { content, usd: 0 };
  }
}
