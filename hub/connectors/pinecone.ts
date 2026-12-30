// Pinecone: the memory behind the guesses. See ../guess.ts for what it is used for.
//
// The index does its own embedding, so there is no second service to run. Every record says whose decision it
// was, and a search only ever looks at the right person's.

import { createHash } from 'node:crypto';
import type { Memory, Past } from '../guess.ts';
import { decision } from '../guess.ts';
import { call, callJson, ServiceError } from './gateway.ts';

const INDEX = 'ask-me-later';
const HEADERS = { 'X-Pinecone-Api-Version': '2025-10' };

type Hit = { _id: string; _score: number; fields?: Record<string, string> };

export class Pinecone implements Memory {
  readonly kind = 'Pinecone';
  // This model's scores sit close together: unrelated text is around 0.78, a real match 0.86 and up.
  readonly spread = 0.02;
  readonly close = 0.86;
  private base: string;
  private ready: Promise<void> | null = null;

  constructor(base: string) {
    this.base = base;
  }

  private get space() {
    return `${this.base}/indexes/${INDEX}/records/namespaces/decisions`;
  }

  /** Make the index the first time it is needed. */
  private open(): Promise<void> {
    this.ready ??= (async () => {
      try {
        await call('Pinecone', `${this.base}/indexes/${INDEX}`, { headers: HEADERS });
      } catch (e) {
        if (!(e instanceof ServiceError) || e.status !== 404) throw e;
        await call('Pinecone', `${this.base}/indexes/create-for-model`, {
          headers: HEADERS,
          json: { name: INDEX, cloud: 'aws', region: 'us-east-1', embed: { model: 'multilingual-e5-large', field_map: { text: 'text' } } },
        });
        // A new index says yes before it can be used.
        for (let i = 0; i < 40; i++) {
          const { status } = await callJson<{ status?: { ready?: boolean } }>('Pinecone', `${this.base}/indexes/${INDEX}`, { headers: HEADERS });
          if (status?.ready) break;
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    })();
    this.ready.catch(() => (this.ready = null));
    return this.ready;
  }

  async nearest(who: string[], might: Past) {
    return (await this.search(who, decision(might), 1))[0] ?? null;
  }

  async search(who: string[], words: string, most: number) {
    await this.open();
    const r = await callJson<{ result?: { hits?: Hit[] } }>('Pinecone', `${this.space}/search`, {
      headers: HEADERS, timeout: 6000, json: { query: { inputs: { text: words }, top_k: most, filter: { who: { $in: who } } }, fields: ['ask', 'chose', 'means'] },
    });
    return (r.result?.hits ?? []).flatMap((h) => (h.fields ? [{ near: h._score, past: { ask: h.fields.ask ?? '', chose: h.fields.chose ?? '', means: h.fields.means ?? '' } }] : []));
  }

  async remember(who: string, p: Past) {
    await this.open();
    // The same decision made twice is one memory, not two.
    const id = createHash('sha256').update(`${who}|${p.ask}|${p.chose}`).digest('hex').slice(0, 40);
    await call('Pinecone', `${this.space}/upsert`, {
      headers: { ...HEADERS, 'content-type': 'application/x-ndjson' }, body: JSON.stringify({ _id: id, who, text: decision(p), ...p }),
    });
  }
}
