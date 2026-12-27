// Knocks on one of the doors only this computer can open. The Sprite's alarm clock runs this.
//
//   node hub/poke.ts night              start the jobs left in Box, and stay up until they are done
//   node hub/poke.ts morning            say what is waiting
//   node hub/poke.ts sweep              give back computers nobody needs any more
//   node hub/poke.ts rest               give back every computer that isn't working right now
//   node hub/poke.ts start bakery       start a demo job as the owner, and print its address
//   node hub/poke.ts stop <run id>      stop that run where it is, and give its computers back
//   node hub/poke.ts pin <run id>       put that run on the front page

import path from 'node:path';
import { ROOT } from './setup.ts';
import { Seal } from './store.ts';

const [door = '', arg] = process.argv.slice(2);
const bodies: Record<string, object> = { night: {}, morning: {}, sweep: {}, rest: {}, start: { job: arg, nobodyHome: true }, stop: { id: arg }, pin: { id: arg } };
if (!bodies[door]) {
  console.error('Say night, morning, sweep, rest, start <job>, stop <run id> or pin <run id>.');
  process.exit(2);
}
const seal = await Seal.open(path.resolve(process.env.AML_DATA ?? path.join(ROOT, 'data')));
const res = await fetch(`http://127.0.0.1:${process.env.PORT ?? 8080}/inside/${door}`, {
  method: 'POST', headers: { 'x-inside': seal.secret('inside'), 'content-type': 'application/json' }, body: JSON.stringify(bodies[door]),
});
for await (const chunk of res.body ?? []) process.stdout.write(Buffer.from(chunk));
console.log();
process.exit(res.ok ? 0 : 1);
