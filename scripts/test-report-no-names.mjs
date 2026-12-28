// What is recorded in client_errors never names a company or a contact. Loads the real modules.
import assert from 'node:assert/strict';
import { fakeDb, app, notices } from './lib/browser-env.mjs';

const realTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, Math.min(ms || 0, 5), ...a);
const db = fakeDb(q => {
  if (q.table !== 'deals') return { data: [], error: null };
  // Someone else has moved the card to a client's column.
  return q.op === 'update' ? { data: [], error: null } : { data: { stage: 'Northwind Test Client', updated_at: 't', lead_status: 'active' }, error: null };
});
await app('app.js');
const { state } = await app('state.js');
const { moveDeal } = await app('deals.js');
state.deals = [{ id: 'd1', stage: 'A', company: 'Acme Test Co', contact: 'Pat Example', pipeline: 'Client' }];
await moveDeal('d1', 'B');
await new Promise(r => realTimeout(r, 100));

assert.match(notices()[0], /Acme Test Co.*Northwind Test Client/s); // the screen still says which card and where
assert.equal(db.reports.length, 1);
assert.doesNotMatch(JSON.stringify(db.reports), /Acme|Pat Example|Northwind/);
assert.equal(db.reports[0].context.deal, 'd1');
assert.equal(db.reports[0].context.op, 'Move card');

const { scrub } = await app('error-report.js');
assert.equal(scrub('duplicate key value violates unique constraint "activities_pkey"'), 'duplicate key value violates unique constraint "activities_pkey"');
assert.equal(scrub('no calendar for "Acme Test Co"'), 'no calendar for "[value]"');

process.stdout.write('report-no-names: all passed\n');
process.exit(0);
