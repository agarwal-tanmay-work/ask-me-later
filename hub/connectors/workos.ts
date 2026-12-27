// WorkOS: the right person answers the right question.
//
// "Can we go $24 over?" might be a question for your partner, and "Which day?" one for your sister. Each person
// signs in with AuthKit, and only the person a question was meant for can answer it.
//
// Signing in uses PKCE, so it needs no secret at all. Inviting someone does need the API key, so that goes
// through a Custom API connector called `workos`, which holds it.

import { createHash, randomBytes } from 'node:crypto';
import { callJson, ServiceError } from './gateway.ts';

const WORKOS = 'https://api.workos.com';

export type Person = { email: string; name: string };

export class WorkOS {
  private clientId: string;
  private gateway: string | null;
  private api: string;
  private going = new Map<string, { verifier: string; back: string; until: number }>();

  constructor(o: { clientId: string; gateway: string | null; api?: string }) {
    this.clientId = o.clientId;
    this.gateway = o.gateway;
    this.api = o.api ?? WORKOS;
  }

  /** Where to send someone to sign in. `back` is the page they were on. */
  start(redirect: string, back: string, hint?: string): string {
    const now = Date.now();
    for (const [k, v] of this.going) if (v.until < now) this.going.delete(k);
    const state = randomBytes(18).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    this.going.set(state, { verifier, back, until: now + 10 * 60_000 });
    const q = new URLSearchParams({
      client_id: this.clientId, redirect_uri: redirect, response_type: 'code', provider: 'authkit', state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      ...(hint ? { login_hint: hint } : {}),
    });
    return `${this.api}/user_management/authorize?${q}`;
  }

  /** They came back. Find out who they are. Each sign-in can be finished once. */
  async finish(code: string, state: string): Promise<{ person: Person; back: string }> {
    const g = this.going.get(state);
    this.going.delete(state);
    if (!g || g.until < Date.now()) throw new Error('That sign-in has expired. Start again.');
    const r = await callJson<{ user: { email: string; first_name?: string | null; last_name?: string | null } }>('WorkOS', `${this.api}/user_management/authenticate`, {
      json: { client_id: this.clientId, grant_type: 'authorization_code', code, code_verifier: g.verifier },
    });
    const name = [r.user.first_name, r.user.last_name].filter(Boolean).join(' ');
    return { person: { email: r.user.email.toLowerCase(), name: name || r.user.email.split('@')[0]! }, back: g.back };
  }

  get canInvite() {
    return this.gateway !== null;
  }

  /** Ask someone new to come and answer. WorkOS sends the email. */
  async invite(email: string): Promise<'invited' | 'already here'> {
    if (!this.gateway) throw new Error('Add the workos connector to invite people.');
    try {
      await callJson('WorkOS', `${this.gateway}/user_management/invitations`, { json: { email, expires_in_days: 7 } });
      return 'invited';
    } catch (e) {
      if (e instanceof ServiceError && (e.status === 409 || (e.status === 400 && /already|exists/i.test(e.message)) || e.status === 422)) return 'already here';
      throw e;
    }
  }
}
