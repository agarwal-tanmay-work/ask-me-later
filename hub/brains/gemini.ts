// Google's Gemini, through its connector, for when the first model has nothing left to give.
//
// A small model there is free every day, with an allowance of its own. It speaks a different language from the rest
// of this program, so this turns the conversation into Google's shape and the reply back into ours.

import type { Block, Msg } from '../../copy/types.ts';
import { callJson, ServiceError } from '../connectors/gateway.ts';
import { toolsFor } from '../mind.ts';
import { Declined, Spent, type Brain, type Thought } from './types.ts';

type Part = { text?: string; thought?: boolean; functionCall?: { name: string; args?: unknown }; functionResponse?: { name: string; response: unknown }; thoughtSignature?: string };
type Reply = { candidates?: { content?: { parts?: Part[] }; finishReason?: string }[]; promptFeedback?: { blockReason?: string } };

let made = 0;

export class Gemini implements Brain {
  readonly name: string;
  private o: { gateway: string; model: string; shell: boolean };

  constructor(o: { gateway: string; model: string; shell: boolean }) {
    this.o = o;
    this.name = o.model;
  }

  async think(t: Thought): Promise<{ content: Block[]; usd: number }> {
    const tools = toolsFor({ shell: this.o.shell, lookUp: t.canLookUp });
    for (let tries = 0; ; tries++) {
      let r: Reply;
      try {
        r = await callJson<Reply>('Gemini', `${this.o.gateway}/v1beta/models/${this.o.model}:generateContent`, {
          timeout: 240_000,
          json: {
            systemInstruction: { parts: [{ text: t.system }] }, contents: contents(t.messages), generationConfig: { maxOutputTokens: 32_000 },
            tools: [{ functionDeclarations: tools.map((x) => ({ name: x.name, description: x.description, parametersJsonSchema: x.input_schema })) }],
          },
        });
      } catch (e) {
        if (e instanceof ServiceError && e.status === 429 && /per ?day|daily/i.test(e.message)) throw new Spent('Gemini has done all it does for free in a day.');
        // Its allowance is also counted by the minute, and a minute passes.
        if (e instanceof ServiceError && [429, 503].includes(e.status) && tries < 4) { await new Promise((ok) => setTimeout(ok, 15_000)); continue; }
        throw e;
      }
      const c = r.candidates?.[0];
      if (r.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCKLIST|RECITATION/.test(c?.finishReason ?? '')) throw new Declined('The model declined to work on this.');
      if (c?.finishReason === 'MAX_TOKENS') throw new Error('The reply was cut off.');
      const content = (c?.content?.parts ?? []).flatMap((p): Block[] =>
        p.functionCall ? [{ type: 'tool_use', id: `g${Date.now().toString(36)}${++made}`, name: p.functionCall.name, input: p.functionCall.args ?? {} }]
        : p.text?.trim() && !p.thought ? [{ type: 'text', text: p.text }] : []);
      if (content.length) return { content, usd: 0 };
      if (tries >= 2) throw new Error('The model had nothing to say.'); // it sometimes garbles a call and sends nothing
    }
  }
}

/** The conversation so far, whoever has been having it. */
export function contents(messages: Msg[]): { role: 'user' | 'model'; parts: Part[] }[] {
  const names = new Map<string, string>();
  return messages.map((m) => {
    const parts = typeof m.content === 'string' ? [{ text: m.content }] : m.content.flatMap((b): Part[] => {
      if (b.type === 'text') return [{ text: String(b.text) }];
      if (b.type === 'tool_use') {
        names.set(String(b.id), String(b.name));
        // Google signs its own calls and wants the signature back. This is its word for "somebody else made this one".
        return [{ functionCall: { name: String(b.name), args: b.input ?? {} }, thoughtSignature: 'skip_thought_signature_validator' }];
      }
      if (b.type === 'tool_result') return [{ functionResponse: { name: names.get(String(b.tool_use_id)) ?? 'tool', response: { result: said(b.content) } } }];
      return []; // another model's private thinking
    });
    return { role: m.role === 'assistant' ? 'model' as const : 'user' as const, parts: parts.length ? parts : [{ text: '…' }] };
  });
}

const said = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => String((x as { text?: unknown }).text ?? '')).join('\n') : String(c ?? ''));
