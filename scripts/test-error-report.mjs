import assert from 'node:assert/strict';
import { createReporter, scrub } from '../js/error-report.js';

assert.equal(scrub('mail a.b@example.com or +1 (555) 123-4567'), 'mail [email] or [number]');
assert.equal(scrub('x'.repeat(900)).length, 500);

let t = 0; const sent = [];
const r = createReporter({ send: row => { sent.push(row); }, now: () => t, maxPerMinute: 3, maxPerTab: 5 });
assert.equal(r.report('k', new Error('boom'), { id: 1, nested: { no: 1 } }), true);
assert.equal(r.report('k', new Error('boom')), false); // same failure within a minute
assert.equal(r.report('k', 'b'), true);
assert.equal(r.report('k', 'c'), true);
assert.equal(r.report('k', 'd'), false); // per-minute limit
t += 61000;
assert.equal(r.report('k', 'boom'), true);
assert.equal(r.report('k', 'e'), true);
assert.equal(r.report('k', 'f'), false); // per-tab limit
await new Promise(res => setTimeout(res, 0));
assert.equal(sent.length, 5);
assert.deepEqual(sent[0].context, { id: 1 });
// a failing send never throws
const bad = createReporter({ send: () => Promise.reject(new Error('down')) });
assert.equal(bad.report('k', 'x'), true);
assert.equal(createReporter({ send: () => { throw new Error('sync'); } }).report('k', null), true);
await new Promise(res => setTimeout(res, 0));
console.log('error-report: all passed');
