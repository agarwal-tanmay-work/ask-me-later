// Every outside service is reached through the Sprites connector gateway.
//
// The gateway knows which Sprite is calling and adds the credential on the way out. There is no key for any
// service in this repository, in the environment, or on any disk. Only the hub is allowed to use the
// connectors. The copies can't, whatever the model tells them to try.

export type Found = {
  provider: string;
  name: string;
  base: string;
};

export class ServiceError extends Error {
  status: number;
  constructor(service: string, status: number, detail: string) {
    super(`${service} answered ${status}: ${detail.slice(0, 200)}`);
    this.status = status;
  }
}

const LIST = 'http://sprite.internal/v1/gateway/list';

async function listed(address: string): Promise<Record<'connections' | 'restricted' | 'available', Record<string, unknown>[]>> {
  const none = { connections: [], restricted: [], available: [] };
  try {
    const res = await fetch(address, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return none;
    const data = (await res.json()) as Record<string, unknown>;
    return Object.fromEntries(Object.keys(none).map((k) => [k, Array.isArray(data[k]) ? data[k] : []])) as typeof none;
  } catch {
    return none;
  }
}

const nameOf = (c: Record<string, unknown>, or: string) => String(c.name ?? c.display_name ?? c.connection_name ?? or);

/** Ask the gateway what this Sprite may use. Off a Sprite there is no gateway, and the answer is nothing. */
export async function discover(address = LIST): Promise<Found[]> {
  return (await listed(address)).connections.flatMap((c) => {
    const base = c.gateway_base_url;
    if (typeof base !== 'string') return [];
    const provider = String(c.provider ?? base.split('/gateway/')[1]?.split('/')[0] ?? '');
    return [{ provider, name: nameOf(c, provider), base: base.replace(/\/+$/, '') }];
  });
}

export type Offer = { provider: string; name: string; why: 'not allowed yet' | 'not connected yet'; link: string };

/** What it could use if somebody opened a link. The gateway knows the right page in the dashboard for each one. */
export async function offers(address = LIST): Promise<Offer[]> {
  const { restricted, available } = await listed(address);
  const offer = (why: Offer['why'], key: string) => (c: Record<string, unknown>): Offer[] => {
    const link = c[key], provider = String(c.provider ?? c.id ?? c.name ?? '');
    return typeof link === 'string' && /^https:\/\//.test(link) && provider ? [{ provider, name: nameOf(c, provider), why, link }] : [];
  };
  return [...restricted.flatMap(offer('not allowed yet', 'manage_url')), ...available.flatMap(offer('not connected yet', 'setup_url'))];
}

/** Find a built-in connector by provider, or a Custom API connector by the name it was given. */
export function pick(found: Found[], provider: string): string | null {
  const want = provider.toLowerCase();
  return (
    found.find((f) => f.provider.toLowerCase() === want) ??
    found.find((f) => f.provider.toLowerCase().startsWith('custom') && f.name.toLowerCase().includes(want))
  )?.base ?? null;
}

export type Call = { method?: string; headers?: Record<string, string>; body?: BodyInit; json?: unknown; timeout?: number };

/** One request to a service, with a second and third try when the trouble looks temporary. */
export async function call(service: string, url: string, c: Call = {}): Promise<Response> {
  const init: RequestInit = {
    method: c.method ?? (c.json !== undefined || c.body !== undefined ? 'POST' : 'GET'),
    headers: { ...(c.json !== undefined ? { 'content-type': 'application/json' } : {}), ...c.headers },
    ...(c.json !== undefined ? { body: JSON.stringify(c.json) } : c.body !== undefined ? { body: c.body } : {}),
  };
  for (let i = 0; ; i++) {
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(c.timeout ?? 30_000) });
    } catch (e) {
      if (i >= 2) throw new ServiceError(service, 0, (e as Error).message);
      await wait(i);
      continue;
    }
    if (res.ok) return res;
    if (i < 2 && [429, 500, 502, 503, 504].includes(res.status)) {
      await res.arrayBuffer().catch(() => {});
      await wait(i, Number(res.headers.get('retry-after')));
      continue;
    }
    throw new ServiceError(service, res.status, await res.text().catch(() => ''));
  }
}

export const callJson = async <T>(service: string, url: string, c?: Call): Promise<T> => (await call(service, url, c)).json() as Promise<T>;

const wait = (i: number, seconds = 0) => new Promise((r) => setTimeout(r, Math.min(seconds > 0 ? seconds * 1000 : 300 * 3 ** i, 8000)));
