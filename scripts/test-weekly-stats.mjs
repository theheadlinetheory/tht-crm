// The weekly emails show how old their stats are and can fetch them again without losing what was typed.
// Loads the real weekly-updates.js. Run: node scripts/test-weekly-stats.mjs
import assert from 'node:assert/strict';
import { fakeDb, app } from './lib/browser-env.mjs';

const realTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, Math.min(ms || 0, 5), ...a);
const db = fakeDb(async () => ({ data: [], error: null }));
db.auth.getSession = async () => ({ data: { session: { access_token: 'test' } } });
// esc() goes through an element; give it one that escapes.
globalThis.document.createElement = tag => ({ tag, style: {}, innerHTML: '', append() {}, appendChild() {}, setAttribute() {}, addEventListener() {}, remove() {},
  set textContent(v) { this.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'); } });
const asked = []; globalThis.confirm = m => { asked.push(m); return false; };

let campaigns, down = false;
globalThis.fetch = async (url, o) => {
  const body = JSON.parse(o.body);
  const json = d => ({ ok: true, status: 200, json: async () => d });
  if (body.action === 'weekly_client_stats') return down ? { ok: false, status: 502, json: async () => ({ error: 'down' }) } : json({ data: campaigns });
  if (body.action === 'preview') return json({ clients: Object.fromEntries(body.client_names.map(n => [n, { to: 'x@example.com', first: 'Pat' }])) });
  return json({ clients: {} });
};

await app('app.js');
const { state } = await app('state.js');
const { renderWeeklyUpdates, weeklyPrepare, weeklySendAll, weeklyRefreshStats } = await app('weekly-updates.js');
const client = (id, name, extra = {}) => ({ id, name, campaignKeywords: name.toLowerCase(), status: 'active', ...extra });
state.clients = [client('1', 'Alpha'), client('2', 'Beta'), client('3', 'Gamma'), client('4', 'North Oak', { weeklyUpdateGroup: 'Oak' }), client('5', 'South Oak', { weeklyUpdateGroup: 'Oak' })];
const row = n => state.weekly.rows.find(r => r.name === n || (r.members || []).includes(n));
const c = (name, sent, replies = 1, positives = 0) => ({ name, sent, replies, positives });

campaigns = [c('alpha 1', 100), c('beta 1', 200), c('gamma 1', 0, 0), c('north oak', 10), c('south oak', 20)];
await weeklyPrepare();
assert.equal(state.weekly.step, 'review');
let html = renderWeeklyUpdates();
assert.match(html, /Stats fetched just now/, 'the age is on the screen');
assert.match(html, /weeklyRefreshStats\(\)/);
await weeklySendAll();
assert.doesNotMatch(asked.pop(), /stats in these emails were fetched/, 'fresh stats: no extra warning');

// A refresh: untouched emails follow the numbers, a typed one keeps its text and is marked, a sent one is left alone.
row('Beta').body = 'My own text about 200 emails';
campaigns = [c('alpha 1', 150), c('beta 1', 250), c('gamma 1', 5), c('north oak', 11), c('south oak', 20)];
await weeklyRefreshStats();
assert.equal(row('Alpha').sent, 150); assert.match(row('Alpha').body, /150/);
assert.deepEqual([row('Beta').sent, row('Beta').body], [250, 'My own text about 200 emails']);
assert.match(renderWeeklyUpdates(), /The stats changed\. Was 200 sent/);
assert.equal(row('Gamma').include, true, 'a client whose first sends arrived is selected, as in a new run');
assert.equal(row('North Oak').sent, 31); assert.match(row('North Oak').body, /11/);

row('Alpha').sendStatus = 'sent';
campaigns = [c('alpha 1', 999), { name: 'beta 1', error: 'timeout' }, c('gamma 1', 6), c('north oak', 11), c('south oak', 20)];
await weeklyRefreshStats();
assert.deepEqual([row('Alpha').sent, row('Beta').sent, row('Gamma').sent], [150, 250, 6], 'sent emails and half-loaded clients keep their numbers');

// The service is down or answers with nothing: the earlier numbers and their age stay.
const at = state.weekly.statsAt;
down = true; await weeklyRefreshStats();
down = false; campaigns = []; await weeklyRefreshStats();
assert.deepEqual([state.weekly.statsAt, row('Gamma').sent, state.weekly.statsRefreshing], [at, 6, false]);

// The service marks an answer from its own copy.
campaigns = [c('gamma 1', 6)];
assert.doesNotMatch(renderWeeklyUpdates(), /from the cache/);
const plain = globalThis.fetch;
globalThis.fetch = async (url, o) => { const r = await plain(url, o); if (JSON.parse(o.body).action !== 'weekly_client_stats') return r; const d = await r.json(); return { ...r, json: async () => ({ ...d, cached: true }) }; };
await weeklyRefreshStats();
assert.match(renderWeeklyUpdates(), /from the cache/);
globalThis.fetch = plain;
await weeklyRefreshStats();
assert.doesNotMatch(renderWeeklyUpdates(), /from the cache/, 'a fresh answer takes the mark away');

// Two days later.
state.weekly.statsAt = new Date(Date.now() - 2 * 86400000).toISOString();
assert.match(renderWeeklyUpdates(), /Stats fetched 2 days ago/);
await weeklySendAll();
assert.match(asked.pop(), /stats in these emails were fetched 2 days ago/);
delete state.weekly.statsAt; // a draft saved before this existed
assert.match(renderWeeklyUpdates(), /Stats fetched at an unknown time/);

process.stdout.write('weekly-stats: all passed\n');
process.exit(0);
