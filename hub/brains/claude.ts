// A model, reached through a Sprites connector.
//
// The key lives in the Fly.io organization. The gateway adds it on the way out, so this code deliberately sends
// no credential at all. There are two ways through, and both speak Anthropic's Messages API: the Claude connector
// leads to Claude, and the OpenRouter one to nearly every model there is, including some that cost nothing. When
// the hub runs off a Sprite there is no gateway, and the SDK looks for a sign-in or a key in the environment in its
// usual way.

import Anthropic from '@anthropic-ai/sdk';
import type { Block } from '../../copy/types.ts';
import { toolsFor } from '../mind.ts';
import { Declined, Spent, type Brain, type Thought } from './types.ts';

/** US dollars per million tokens: fresh input, written to cache, read from cache, output. */
const PRICES: Record<string, [number, number, number, number]> = {
  'claude-haiku-5-5': [0.1, 0.125, 0.01, 0.5],
  'claude-sonnet-5-6': [2, 2.5, 0.1, 10],
  'claude-opus-5-6': [4, 5, 0.2, 20],
};

export type ClaudeOptions = {
  model: string;
  /** OpenRouter only: who to ask when that one is too busy. Free models often are. */
  spares?: string[];
  /** For tests: how much of the waiting to do. */
  haste?: number;
  effort: 'low' | 'medium' | 'high';
  /** The connector's address. Leave out to use credentials from the environment. */
  gateway?: string;
  /** That address leads to OpenRouter, and not straight to Anthropic. */
  router?: boolean;
  shell: boolean;
};

/** `claude-haiku-5-5` is `anthropic/claude-haiku-5.5` there. Anything with a slash in it is already one of theirs. */
export const routed = (model: string) => (model.includes('/') ? model : `anthropic/${model.replace(/-(\d+)-(\d+)$/, '-$1.$2')}`);

/** Too many people asking, or nobody there to answer. Either way the question was fine. */
const isBusy = (e: unknown) => e instanceof Anthropic.APIConnectionError || (e instanceof Anthropic.APIError && (e.status === 404 || e.status === 408 || e.status === 429 || (e.status ?? 0) >= 500));

/** `z-ai/glm-5.3:free` is a lot to read in the middle of a sentence. */
const short = (model: string) => model.replace(/^.*\//, '').replace(/:free$/, '');

export class Claude implements Brain {
  readonly name: string;
  private client: Anthropic;
  private o: ClaudeOptions;

  constructor(o: ClaudeOptions) {
    this.o = o;
    this.name = short(o.model);
    this.client = new Anthropic({
      maxRetries: o.spares?.length ? 0 : 4, // with somebody else to ask, asking the same one again is a waste of time
      timeout: 5 * 60_000,
      ...(o.gateway
        ? { baseURL: o.gateway, apiKey: null, authToken: null, credentials: null, defaultHeaders: { Authorization: null, 'X-Api-Key': null } }
        : {}),
    });
  }

  async think(t: Thought): Promise<{ content: Block[]; usd: number }> {
    let usd = 0;
    const line = [this.o.model, ...(this.o.spares ?? [])];
    for (let garbled = 0, busy = 0; ; ) {
      let m: Anthropic.Message;
      try {
        m = await this.once(t, line[busy % line.length]!);
      } catch (e) {
        // The free ones share one allowance for the day, so there is no point in asking the others.
        if (e instanceof Anthropic.APIError && e.status === 429 && /per-day/.test(e.message)) throw new Spent('The free models have done all they do in a day.');
        // Free models are often too busy for a moment. Ask the next one straight away. When they have all said no,
        // give them a little while: 4 seconds, then 8, then 16, then half a minute.
        if (line.length > 1 && isBusy(e) && ++busy < 5 * line.length) {
          if (busy % line.length === 0) await new Promise((r) => setTimeout(r, Math.min(30_000, 2000 * 2 ** (busy / line.length)) * (this.o.haste ?? 1)));
          continue;
        }
        // A reply that can't be parsed, or a line that dropped halfway, isn't an APIError. Ask again.
        if (e instanceof Anthropic.APIError || ++garbled > 2) throw e;
        continue;
      }
      // OpenRouter says what it charged, except sometimes when that was nothing.
      usd += (m.usage as { cost?: number | null }).cost ?? (this.o.model.endsWith(':free') ? 0 : this.cost(m.usage));
      if (m.stop_reason === 'refusal') throw new Declined('The model declined to work on this.');
      if (m.stop_reason === 'max_tokens') throw new Error('The reply was cut off.');
      if (m.stop_reason !== 'tool_use' && m.stop_reason !== 'end_turn') throw new Error(`The model stopped early: ${m.stop_reason}`);
      // Thinking blocks go back exactly as they came. The one thing the API won't take back is an empty text block.
      const content = (m.content as unknown as Block[]).filter((b) => b.type !== 'text' || String(b.text).trim());
      if (!content.length) { if (++garbled > 2) throw new Error('The model had nothing to say.'); continue; }
      return { content, usd };
    }
  }

  private async once(t: Thought, model: string): Promise<Anthropic.Message> {
    const { router } = this.o, tools = toolsFor({ shell: this.o.shell, lookUp: t.canLookUp });
    const ask = {
      model: router ? routed(model) : model,
      max_tokens: 32_000,
      output_config: { effort: this.o.effort },
      // Caches everything up to the last message. Copies share it: they all said the same things until they split.
      cache_control: { type: 'ephemeral' as const },
      system: t.system,
      messages: t.messages as Anthropic.MessageParam[],
      // Long files arrive as they are written. Nothing is checked on the way, so the copy checks every input itself.
      tools: router ? tools : tools.map((x) => ({ ...x, eager_input_streaming: true })),
    };
    let last = 0;
    const writing = (_: string, soFar: unknown) => {
      const w = soFar as { path?: unknown; text?: unknown } | null;
      if (typeof w?.path !== 'string' || typeof w.text !== 'string' || Date.now() - last < 250) return;
      last = Date.now();
      t.onWriting?.(w.path, Buffer.byteLength(w.text));
    };
    if (router || /haiku/.test(this.o.model)) return this.client.messages.stream(ask).on('inputJson', writing).finalMessage();
    // Larger models can hand a request they won't take to one that will, inside the same call.
    const stream = this.client.beta.messages.stream({
      ...ask, messages: t.messages as Anthropic.Beta.BetaMessageParam[], betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    });
    return (await stream.on('inputJson', writing).finalMessage()) as unknown as Anthropic.Message;
  }

  private cost(u: Anthropic.Usage): number {
    const [fresh, write, read, out] = PRICES[this.o.model] ?? PRICES['claude-opus-5-6']!;
    const w = u.cache_creation_input_tokens ?? 0;
    const r = u.cache_read_input_tokens ?? 0;
    const long = /haiku/.test(this.o.model) && u.input_tokens + w + r > 100_000 ? 5 : 1;
    return ((u.input_tokens * fresh + w * write + r * read + u.output_tokens * out) * long) / 1e6;
  }
}
