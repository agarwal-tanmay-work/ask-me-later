// Where things are. On the hub, everything is at the address the hub gives it.
//
// There is also a copy of this page that is only files, made by scripts/export.ts, for when the hub isn't there. It
// can play what the hub recorded and it can't start anything new, so its first thought is always to look for the hub.

/** The hub this copy was made from. Empty when this is the hub. */
export const HOME = globalThis.document?.documentElement.dataset.home ?? '';

export const at = (path) => (HOME ? path.slice(1).replace(/^api\/(state|runs\/[\w-]+\/log)$/, '$1.json') : path);

/** Is the hub up? One that was asleep takes a few seconds to say so. */
export const awake = () => fetch(`${HOME}/healthz`, { signal: AbortSignal.timeout(9000) }).then((r) => r.ok, () => false);
