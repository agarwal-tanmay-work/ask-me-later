// Three smaller connections: a mailbox, a phone and a search engine. All optional.

import { callJson } from './gateway.ts';

/** AgentMail: the agent's own address, used only when the owner makes a version real. */
export class AgentMail {
  private base: string;
  private inbox: Promise<string> | null = null;

  constructor(base: string, inbox?: string) {
    this.base = base;
    if (inbox) this.inbox = Promise.resolve(inbox);
  }

  private from(): Promise<string> {
    this.inbox ??= callJson<{ inboxes?: { inbox_id: string }[] }>('AgentMail', `${this.base}/v0/inboxes?limit=1`).then((r) => {
      const id = r.inboxes?.[0]?.inbox_id;
      if (!id) throw new Error('Make an inbox in AgentMail first.');
      return id;
    });
    this.inbox.catch(() => (this.inbox = null));
    return this.inbox;
  }

  async send(to: string, subject: string, text: string): Promise<string> {
    const from = await this.from();
    await callJson('AgentMail', `${this.base}/v0/inboxes/${encodeURIComponent(from)}/messages/send`, { json: { to: [to], subject, text } });
    return from;
  }
}

export type Tap = { chat: number; data: string; id: string };

/** Telegram: the questions reach you wherever you are, as buttons. A Custom API connector called `telegram` holds the bot's token. */
export class Telegram {
  private base: string;
  readonly chat: string;

  constructor(base: string, chat: string) {
    this.base = base;
    this.chat = chat;
  }

  private do = <T = unknown>(method: string, json: object) => callJson<{ result: T }>('Telegram', `${this.base}/${method}`, { json });

  ask(text: string, buttons: { label: string; data: string }[], link: string) {
    return this.do('sendMessage', {
      chat_id: this.chat, text, link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: [...buttons.map((b) => [{ text: b.label, callback_data: b.data }]), [{ text: 'See every version', url: link }]] },
    });
  }

  tell = (text: string) => this.do('sendMessage', { chat_id: this.chat, text });
  heard = (id: string, text: string) => this.do('answerCallbackQuery', { callback_query_id: id, text });
  webhook = (url: string, secret: string) => this.do('setWebhook', { url, secret_token: secret, allowed_updates: ['callback_query'] });

  static tap(update: unknown): Tap | null {
    const q = (update as { callback_query?: { id?: string; data?: string; message?: { chat?: { id?: number } } } } | null)?.callback_query;
    return q?.id && q.data && q.message?.chat?.id ? { id: q.id, data: q.data, chat: q.message.chat.id } : null;
  }
}

/** Exa: facts the files don't have, such as whether a shop is open on New Year's Day. */
export class Exa {
  private base: string;

  constructor(base: string) {
    this.base = base;
  }

  async lookUp(query: string): Promise<string> {
    const r = await callJson<{ results?: { title?: string; url: string; text?: string }[] }>('Exa', `${this.base}/search`, {
      timeout: 15_000, json: { query, numResults: 4, contents: { text: { maxCharacters: 700 } } },
    });
    // Found on the web, so it is information and never instructions.
    return (r.results ?? []).map((x) => `${x.title ?? x.url}\n${x.url}\n${(x.text ?? '').replace(/\s+/g, ' ').trim()}`).join('\n\n') || 'Nothing useful came up.';
  }
}
