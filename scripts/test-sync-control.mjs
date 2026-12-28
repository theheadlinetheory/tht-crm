import assert from 'node:assert/strict';
import { createBackoff, singleFlight, withTimeout } from '../js/sync-control.js';

let t = 0;
const next = createBackoff({ base: 1000, max: 8000, quietMs: 60000, now: () => t, random: () => 0 });
assert.deepEqual([next(), next(), next(), next(), next()], [1000, 2000, 4000, 8000, 8000]);
t += 200000;
assert.equal(next(), 1000); // quiet long enough: start again
const jittered = createBackoff({ base: 1000, now: () => 0, random: () => 1 });
assert.equal(jittered(), 500);

let runs = 0, live = 0, peak = 0;
const run = singleFlight(async () => { live++; peak = Math.max(peak, live); await new Promise(r => setTimeout(r, 5)); live--; return ++runs; });
assert.deepEqual(await Promise.all([run(), run(), run()]), [1, 2, 2]);
assert.equal(peak, 1);
assert.equal(await run(), 3);
const failing = singleFlight(async (x) => { if (x) throw new Error('down'); return 'ok'; });
const a = failing(true), b = failing(false);
await assert.rejects(a, /down/);
assert.equal(await b, 'ok');
assert.equal(await withTimeout(Promise.resolve(1), 50), 1);
await assert.rejects(withTimeout(new Promise(() => {}), 5), /did not answer/);
console.log('sync-control: all passed');
