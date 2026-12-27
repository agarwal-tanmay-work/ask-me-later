// Deepgram: the agent asks out loud, and you answer everything in one breath.
//
// "Biscuit stars, all twenty-three, and yes to the sweater" settles three questions at once.

import { call, callJson } from './gateway.ts';

type Heard = { results?: { channels?: { alternatives?: { transcript?: string; confidence?: number }[] }[] } };

export class Deepgram {
  private base: string;

  constructor(base: string) {
    this.base = base;
  }

  /** What was said. `hints` are the possible answers, so that names like Biscuit come out right. */
  async listen(audio: Buffer, type: string, hints: string[]): Promise<string> {
    const q = new URLSearchParams({ model: 'nova-3', smart_format: 'true', language: 'en' });
    for (const h of hints.slice(0, 20)) q.append('keyterm', h);
    const r = await callJson<Heard>('Deepgram', `${this.base}/v1/listen?${q}`, {
      headers: { 'content-type': type }, body: new Uint8Array(audio), timeout: 40_000,
    });
    return r.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? '';
  }

  async speak(text: string): Promise<{ audio: Buffer; type: string }> {
    const res = await call('Deepgram', `${this.base}/v1/speak?model=aura-2-thalia-en`, { json: { text: text.slice(0, 1900) }, timeout: 40_000 });
    return { audio: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') ?? 'audio/mpeg' };
  }
}
