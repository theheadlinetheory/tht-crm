// One request that never answers does not stop later refreshes. Loads the real api.js.
import assert from 'node:assert/strict';
import { fakeDb, app } from './lib/browser-env.mjs';

const realTimeout = setTimeout;
// The time limits (a minute or more) pass in a fraction of a second here.
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, ms >= 60000 ? 100 : Math.min(ms || 0, 5), ...a);
let hang = true, dealReads = 0;
fakeDb(q => {
  if (q.table === 'deals') { dealReads++; if (hang) { hang = false; return new Promise(() => {}); } }
  return { data: [], error: null };
});
await app('app.js');
const { initialSync } = await app('api.js');
const guard = realTimeout(() => { process.stderr.write('hung-read: a later sync never ran\n'); process.exit(1); }, 5000);
await initialSync(false);
await initialSync(false);
clearTimeout(guard);
assert.equal(dealReads, 2);
process.stdout.write('hung-read: all passed\n');
process.exit(0);
