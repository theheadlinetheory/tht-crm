// The archive draws a page, not everything; it loads once; a dropdown counts once; a number switched on stays on.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeDb, app, place } from './lib/browser-env.mjs';
import { ARCHIVE_PAGE, archiveMatches, archivePage, archiveMoreHtml } from '../js/archive-page.js';

const rows = Array.from({ length: 6000 }, (_, i) => ({ id: 'a' + i, company: 'Company ' + i, contact: 'Pat Doe', email: `p${i}@example.com`, clientName: i % 2 ? 'Acme Grounds' : 'Zeta', stage: '' }));
let p = archivePage(rows, '', 0);
assert.deepEqual([p.rows.length, p.total, p.more], [ARCHIVE_PAGE, 6000, ARCHIVE_PAGE]);
p = archivePage(rows, 'company 5999', 0);
assert.deepEqual([p.rows.map(r => r.id), p.total, p.more, archiveMoreHtml(p)], [['a5999'], 1, 0, ''], 'the search looks past the page');
p = archivePage(rows, '', 5950);
assert.deepEqual([p.rows.length, p.more], [5950, 50]);
assert.match(archiveMoreHtml(p), /Showing 5950 of 6000[\s\S]*archiveShowMore[\s\S]*Show 50 more/);
assert.equal(archivePage(null, 'x', 0).total, 0);
assert.ok(archiveMatches(rows[1], ' ACME  pat ') && !archiveMatches(rows[0], 'acme') && archiveMatches({}, '  '));

assert.ok(archiveMatches({ archiveStatus: 'Passed Off' }, 'passed') && archiveMatches({ id: 1 }, 'no-show dec', () => 'Dec 3, 26 No-show'));

let updates = [], refuse = false, archiveReads = 0; // archiveReads: how many times the list itself was asked for
let hang = false;
const db = fakeDb(q => {
  if (hang && /^archive/.test(q.table)) return new Promise(() => {});
  if (/^(get_)?archive/.test(q.table) && q.op !== 'update') archiveReads++;
  if (q.table === 'number_health' && q.op === 'update') { updates.push(q.values); return { data: refuse ? [] : [{ number: '+1' }], error: null }; }
  if (q.op === 'rpc' && /^number_health/.test(q.table)) return { data: null, error: { code: 'PGRST202' } };
  if (q.table === 'number_health') return { data: [{ number: '+1', disabled: true, disabled_at: 'then', region: 'X' }], error: null };
  return { data: [], error: null };
});
await app('app.js');
const { state } = await app('state.js');
const archive = await app('archive.js');

// every redraw asks while the list is on its way: one load
const [a, b, c] = [archive.loadArchive(true), archive.loadArchive(true), archive.loadArchive()];
assert.ok(a === b && b === c);
await a;
const once = archiveReads;
await archive.loadArchive(true);
assert.ok(once > 0 && archiveReads === 2 * once, 'a later load reads again');

// a read that never answers does not block the next load for ever
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, ms >= 60000 ? 5 : ms, ...a);
hang = true; await archive.loadArchive(true); hang = false;
assert.equal(state.archiveLoaded, true);
assert.equal(document.getElementById('api-toast').textContent, 'Archive could not be loaded. Press Refresh to try again.');
const before = archiveReads; await archive.loadArchive(true); assert.ok(archiveReads > before);
globalThis.setTimeout = realTimeout;

// show more, and back to the first page with every filter
const act = globalThis.__actions;
act.archiveShowMore(); assert.equal(state.archiveShown, 2 * ARCHIVE_PAGE);
act.archiveShowMore(); assert.equal(state.archiveShown, 3 * ARCHIVE_PAGE);
for (const name of Object.keys(act).filter(k => /^archive(Filter|Sort|ToggleSort|SearchInput|BackToBoard)/.test(k))) {
  state.archiveShown = 500; act[name]({ value: 'v' + name });
  assert.equal(state.archiveShown, 0, name);
}
state.archiveShown = 500; act.archiveSearchInput({ value: state.archiveSearch });
assert.equal(state.archiveShown, 500, 'leaving the search field changes nothing');

// Re-enable: drawn at once, a second click does nothing, a refused save is put back
const nh = await app('number-health.js');
await nh.loadNumberHealth();
let drawn = 0;
const first = nh.enableNumber('+1', () => drawn++);
assert.deepEqual([nh.getNumberStats()['+1'].disabled, drawn], [false, 1]);
assert.equal(await nh.enableNumber('+1'), false);
assert.equal(await first, true);
assert.deepEqual(updates, [{ disabled: false, disabled_at: null }]);
await nh.loadNumberHealth(); refuse = true;
await assert.rejects(nh.enableNumber('+1', () => drawn++));
assert.deepEqual([nh.getNumberStats()['+1'].disabled, nh.getNumberStats()['+1'].disabled_at, drawn], [true, 'then', 3]);

// one choice in a dropdown fires input and change; typing fires input
const listeners = {};
const src = readFileSync(new URL('../js/delegate.js', import.meta.url), 'utf8');
const d = await import('data:text/javascript,' + encodeURIComponent(src));
document.body.addEventListener = (t, fn) => { (listeners[t] ||= []).push(fn); };
d.initDelegation();
const hits = []; d.registerActions({ x: (_, e) => hits.push(e.type) });
const fire = (type, tagName) => listeners[type].forEach(fn => fn({ type, target: { tagName, dataset: { action: 'x' } } }));
fire('input', 'SELECT'); fire('change', 'SELECT'); assert.deepEqual(hits, ['change']);
fire('input', 'INPUT'); fire('click', 'BUTTON'); assert.deepEqual(hits, ['change', 'input', 'click']);

process.stdout.write('archive-page: all passed\n');
process.exit(0);
