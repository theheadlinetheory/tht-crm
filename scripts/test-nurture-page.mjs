// Each Nurture table draws a page; counts and exports cover everything; a journey read that never answers ends.
import assert from 'node:assert/strict';
import { fakeDb, app, place } from './lib/browser-env.mjs';
import { ARCHIVE_PAGE } from '../js/archive-page.js';

let hang = false, journeyReads = 0;
const waiting = []; // reads that have not been answered yet
const db = fakeDb(q => {
  if (q.table === 'pipeline_leads') { journeyReads++; if (hang) return new Promise(done => waiting.push(done)); }
  return { data: [], error: null };
});
await app('app.js');
const { state } = await app('state.js');

// a journey read that never answers does not block the next one for ever
const journeys = await app('archive-journey.js');
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, ms >= 60000 ? 5 : ms, ...a);
hang = true; await journeys.loadJourneys(); hang = false;
globalThis.setTimeout = realTimeout;
assert.equal(journeys.journeysLoaded(), false);
const before = journeyReads; await journeys.loadJourneys();
assert.ok(journeyReads > before && journeys.journeysLoaded(), 'a later call reads again');

// an answer that comes after the wait is over is used, unless a newer read has answered since
const held = id => ({ data: [{ deal_id: id, disco_conducted_at: '2026-01-01' }], error: null });
const settle = () => new Promise(r => realTimeout(r, 5));
const el = place('app');
waiting.shift()(held('old')); await settle();
assert.ok(!journeys.journeyFor('old').hadMeeting, 'a newer read answered first');
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, ms >= 60000 ? 5 : ms, ...a);
hang = true; await journeys.loadJourneys(true); hang = false;
globalThis.setTimeout = realTimeout;
el.innerHTML = '';
waiting.shift()(held('late')); await settle();
assert.ok(journeys.journeyFor('late').hadMeeting);
assert.notEqual(el.innerHTML, '', 'the screen is drawn again with the late answer');

const rerun = await app('rerun.js');
const N = 1200;
const make = (prefix, fields) => Array.from({ length: N }, (_, i) => ({ id: prefix + i, ...fields(i) }));
const item = (bucket, followUpDate) => i => ({ status: 'active', bucket, followUpDate, dealId: bucket + followUpDate + i, dealName: `Lead ${i}`, email: `p${i}@example.com` });
state.clients = [];
state.demoEntries = [];
state.activities = [];
state.rerunQueue = [
  ...make('due', item('not_now', '2000-01-01')),
  ...make('wait', item('not_now', '2999-01-01')),
  ...make('pool', item('not_now', '')),
  ...make('sat', item('service_area_taken', '')),
];
// due and waiting leads held a demo, so they are worked by hand
state.demoEntries = state.rerunQueue.filter(r => r.followUpDate).map(r => ({ dealId: r.dealId, showStatus: 'Showed' }));
state.deals = make('re', () => ({ pipeline: 'Acquisition', stage: 'Reactivating', company: 'Co' }));

const act = globalThis.__actions;
const count = (html, re) => (html.match(re) || []).length;
const rowsOf = html => count(html, /<tr>\s*<td/g);

// searching state.deals row by row is what this replaced
let finds = 0;
state.deals.find = function (...a) { finds++; return Array.prototype.find.apply(this, a); };

state.nurtureSubTab = 'manual';
let h = rerun.renderNurtureTab();
assert.equal(rowsOf(h), 3 * ARCHIVE_PAGE);
for (const title of ['In progress', 'Due', 'Waiting']) assert.match(h, new RegExp(`${title} \\(${N}\\)`));
assert.equal(count(h, /Showing 100 of 1200/g), 3);

// each table grows on its own, and every row can be reached
act.nurtureShowMore({ dataset: { table: 'due' } });
h = rerun.renderNurtureTab();
assert.equal(rowsOf(h), 4 * ARCHIVE_PAGE);
for (let i = 0; i < 10; i++) act.nurtureShowMore({ dataset: { table: 'due' } });
h = rerun.renderNurtureTab();
assert.equal(rowsOf(h), N + 2 * ARCHIVE_PAGE);
assert.equal(count(h, /data-table="due"/g), 0);

act.switchNurtureView({ dataset: { view: 'automated' } });
assert.deepEqual(state.nurtureShown, {});
h = rerun.renderNurtureTab();
assert.equal(rowsOf(h), 2 * ARCHIVE_PAGE);
assert.match(h, new RegExp(`automation pool \\(${N}\\)`));
assert.match(h, new RegExp(`Service Area Taken \\(${N}\\)`));
assert.match(h, new RegExp(`${2 * N} active items`));
assert.equal(finds, 0);

for (const name of ['nurtureFilterCampaign', 'nurtureFilterBucket', 'nurtureFilterIndustry']) {
  state.nurtureShown = { pool: 500 };
  act[name]({ value: '' });
  assert.deepEqual(state.nurtureShown, {}, name);
}

// select all takes the whole list, not just the drawn rows
act.toggleAllSAT({ checked: true });
assert.equal(state.satSelected.size, N);
act.bulkReactivateSAT();
assert.match(rerun.renderReactivateModal(state._reactivateNurtureId, state._reactivateDealId), new RegExp(`return these ${N} leads to`));
state.satSelected = new Set([state.rerunQueue[0].id]);
assert.match(rerun.renderReactivateModal('__bulk__', 'x'), /return this deal to/);
assert.match(rerun.renderReactivateModal('due0', 'x'), /return this deal to/);
act.closeReactivateModal();

// exports cover everything
const auth = await app('auth.js');
place('login-screen');
place('app');
const blobs = [];
globalThis.Blob = class { constructor(parts) { blobs.push(parts.join('')); } };
URL.createObjectURL = () => 'blob:x';
URL.revokeObjectURL = () => {};
const create = document.createElement;
document.createElement = tag => Object.assign(create(tag), { click() {} });
// sign in as an admin: exports are admin only
db.handler = q => ({ data: q.table === 'has_crm_access' ? true : q.table === 'profiles' ? { role: 'admin' } : [], error: null });
let signIn;
db.auth.onAuthStateChange = fn => { signIn = fn; return { data: { subscription: { unsubscribe() {} } } }; };
auth.setupAuthListener(async () => {});
await signIn('SIGNED_IN', { user: { id: 'u1', email: 'a@example.com' } });
rerun.exportAutomationPool();
rerun.exportNurtureForSmartlead();
assert.deepEqual(blobs.map(b => b.trim().split('\n').length), [N + 1, N + 1]);

state.nurtureShown = { pool: 300 };
auth.resetAppState();
assert.deepEqual(state.nurtureShown, {});

process.stdout.write('nurture-page: all passed\n');
process.exit(0);
