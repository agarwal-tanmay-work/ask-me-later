// Start here: `node hub/main.ts`

import { discover, type Found } from './connectors/gateway.ts';
import { serve } from './web.ts';
import { setup } from './setup.ts';

const { hub, web, report, telegram, found } = await setup(process.env);
await hub.open();
const site = await serve(web, Number(process.env.PORT ?? 8080));

console.log(`Ask Me Later is up at ${hub.o.base}\n`);
for (const r of report) console.log(`  ${r.real ? 'real     ' : 'stand-in '} ${r.part.padEnd(10)} ${r.note}`);

if (telegram && web.telegramSecret) {
  await telegram.webhook(`${hub.o.base}/telegram`, web.telegramSecret).catch((e: Error) => console.error(`Telegram webhook: ${e.message}`));
}

let closing = false;
function stop() {
  if (closing) process.exit(1);
  closing = true;
  // Copies keep their own minds, so there is nothing to save but the last few lines of the diary.
  void site.close().then(() => hub.close()).then(() => process.exit(0));
}
for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, stop);

// Somebody may add a connector in the dashboard at any time. On a Sprite this program is a service that is always
// started again, so the simplest way to begin using it is to stop, once nothing is being worked on.
if (hub.o.computers.kind === 'sprites') {
  const name = (f: Found) => `${f.provider}:${f.name}`;
  const known = new Set(found.map(name));
  setInterval(async () => {
    const fresh = (await discover()).filter((f) => !known.has(name(f)));
    if (!fresh.length || hub.busyRuns || closing) return;
    console.log(`New here: ${fresh.map((f) => f.name).join(', ')}. Starting again to use it.`);
    stop();
  }, 60_000).unref();
}
process.on('unhandledRejection', (e) => console.error('unhandled:', e));
