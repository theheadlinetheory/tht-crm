// What the browser keeps between visits has an owner, a date and an end. Loads the real modules.
// Run: node scripts/test-kept-data.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fakeDb, app } from './lib/browser-env.mjs';

fakeDb(async () => ({ data: [], error: null }));
const dir = new URL('../js/', import.meta.url);

// ── 1. Every key is on the list, or is a view preference (or an id list that is emptied at start) ──
const PREFERENCES = new Set(['tht_cp_prop_cols', 'tht_countryFilter', 'hiringView', 'funnelPeriod', 'funnelOffer', 'funnelChannel',
  'funnelNiche', 'funnelView', 'tht_deletedDeals', 'tht_deletedActs', 'tht_completedActs']);
const direct = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.js') && f !== 'kept-data.js')) {
  const src = readFileSync(new URL(f, dir), 'utf8');
  for (const [, arg] of src.matchAll(/localStorage\.setItem\(\s*([^,]+),/g)) {
    if (f === 'funnel-daily.js' && arg === 'k') continue; // its own helper, for chart settings
    const key = /^['"]/.test(arg) ? arg.slice(1, -1) : src.match(new RegExp(arg + "\\s*=\\s*['\"]([^'\"]+)"))?.[1];
    if (!PREFERENCES.has(key)) direct.push(`${f}: ${key || arg}`);
  }
}
assert.deepEqual(direct, [], 'stored without owner and end date');

// ── 2. The rules ──
const { openKept, closeKept, readKept, writeKept, dropKept, keptDates, INDEX_KEY, KEPT } = await app('kept-data.js');
const realNow = Date.now;
const later = days => { Date.now = () => realNow() + days * 86400000; };
const W = 'tht_weekly_draft', R = 'tht_analysis_runs';

localStorage.setItem(W, 'old'); localStorage.setItem('tht_weekly_draft_at', new Date(realNow() - 3 * 86400000).toISOString());
assert.equal(readKept(W), null, 'nobody signed in: nothing readable');
assert.equal(writeKept(W, 'x'), false, 'and nothing stored');
openKept('ann');
assert.equal(readKept(W), 'old', 'a draft from before the index is kept');
assert.equal(Math.round((Date.parse(keptDates(W).until) - realNow()) / 86400000), KEPT[W].days - 3, 'and its end counts from its own date');

assert.ok(writeKept(W, 'ann-draft') && writeKept(R, 'ann-runs') && writeKept('tht_pendingActivities', '[1]'));
assert.equal(localStorage.getItem(W), 'ann-draft', 'the stored format is unchanged');
closeKept();
assert.equal(localStorage.getItem(R), null, 'sign-out removes what can be fetched again');
openKept('ann');
assert.equal(readKept(W), 'ann-draft', 'unsaved work survives the sign-out');

writeKept(R, 'ann-runs');
assert.equal(openKept('bob'), true, 'another login on the same page');
assert.deepEqual([readKept(W), readKept(R), readKept('tht_pendingActivities'), localStorage.getItem(R)], [null, null, null, null], 'bob sees none of it');
writeKept(W, 'bob-draft'); writeKept('tht_pendingActivities', '[2]');
openKept('ann');
assert.deepEqual([readKept(W), readKept('tht_pendingActivities')], ['ann-draft', '[1]'], 'each login gets its own work back');
openKept('bob');
assert.equal(readKept(W), 'bob-draft');
dropKept(W);
assert.equal(localStorage.getItem(W), null);

later(KEPT[W].days + 1);
assert.equal(readKept(W), null);
openKept('cy');
assert.ok(![...Object.keys(JSON.parse(localStorage.getItem(INDEX_KEY)))].some(k => k.startsWith(W)), 'past its date: removed, whoever opens the app');
assert.equal(localStorage.getItem(W + '@ann'), null);
Date.now = realNow;
localStorage.setItem(INDEX_KEY, 'not json'); openKept('ann'); assert.ok(writeKept(W, 'x'), 'a damaged index does not block the app');
dropKept(W);

// ── 3. The weekly screen with the real module ──
globalThis.document.createElement = tag => ({ tag, style: {}, set textContent(v) { this.innerHTML = String(v); }, innerHTML: '', append() {}, appendChild() {}, setAttribute() {}, addEventListener() {} });
await app('app.js');
const { state } = await app('state.js');
const { renderWeeklyUpdates } = await app('weekly-updates.js');
state.clients = []; state.weekly = null;
writeKept(W, JSON.stringify({ step: 'review', rows: [{ name: 'Acme Test Co' }] }));
assert.match(renderWeeklyUpdates(), /Saved draft found[\s\S]*Only you see it in this browser, until/);
openKept('bob');
assert.doesNotMatch(renderWeeklyUpdates(), /Saved draft found/);

process.stdout.write('kept-data: all passed\n');
process.exit(0);
