// Splitting settings.js changes nothing: the same export names, the same window.* names, and the same HTML for every
// Settings tab as recorded from the unsplit file (scripts/fixtures/settings-render.json).
// Run: node scripts/test-settings-split.mjs      (--record only when a Settings screen is changed on purpose)
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fakeDb, app, place } from './lib/browser-env.mjs';

const RealDate = Date, NOW = RealDate.parse('2027-01-01T12:00:00Z');
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
process.env.TZ = 'UTC';
const realTimeout = setTimeout;
globalThis.setTimeout = () => 0; // no deferred loads: only what the render itself writes
globalThis.requestAnimationFrame = () => 0;
const db = fakeDb(async () => ({ data: [], error: null }));
const make = globalThis.document.createElement;
globalThis.document.createElement = tag => {
  const el = make(tag);
  el.querySelector = () => ({ style: {} });
  Object.defineProperty(el, 'textContent', { set(v) { el.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }, get: () => el.innerHTML });
  return el;
};

const before = new Set(Object.keys(globalThis));
await app('app.js');
const { state } = await app('state.js');
const settings = await app('settings.js');
const auth = await app('auth.js');
Math.random = () => 0.5;

state.clients = [
  { id: 'c1', name: 'Alpha', status: 'active', billingModel: 'per_lead', campaignKeywords: 'alpha', notifyEmails: 'a@client.test', leadMailCc: '', calendarGroup: '', color: '#111111' },
  { id: 'c2', name: 'Beta', status: 'active', billingModel: 'retainer', monthlyRetainer: '100', campaignKeywords: 'beta', color: '#222222' },
  { id: 'c3', name: 'Gone', status: 'inactive', billingModel: 'per_lead', color: '#333333' },
];
state.assignableUsers = [{ id: 'u1', name: 'Test User', email: 'u@tht.test', role: 'admin' }];

const out = {
  exports: Object.keys(settings).sort(),
  window: Object.keys(globalThis).filter(k => !before.has(k) && !k.startsWith('__')).sort(),
  tabs: {},
};
const html = () => globalThis.document.getElementById('settings-panel').innerHTML;
const digest = h => ({ length: h.length, sha256: createHash('sha256').update(h).digest('hex') });
const TABS = ['pipeline', 'clients', 'users', 'campaigns', 'dialer', 'ai', 'templates', 'staff'];
const renderAll = role => {
  for (const tab of TABS) {
    globalThis.openSettings(tab);
    out.tabs[`${role}:${tab}`] = digest(html());
  }
  for (const section of ['stages', 'activities', 'sop']) globalThis.togglePipelineSection(section);
  globalThis.openSettings('pipeline');
  out.tabs[`${role}:pipeline open`] = digest(html());
  for (const section of ['stages', 'activities', 'sop']) globalThis.togglePipelineSection(section);
};

// Sign in as each role that can open Settings, through the app's own listener.
const signIn = async role => {
  db.rpc = name => ({ then: (a, b) => Promise.resolve({ data: name === 'has_crm_access' ? true : [], error: null }).then(a, b) });
  let listener;
  db.auth.onAuthStateChange = fn => { listener = fn; return { data: { subscription: { unsubscribe() {} } } }; };
  db.auth.getSession = async () => ({ data: { session: null } });
  const from = db.from;
  db.from = table => table === 'profiles'
    ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role, name: 'Test' }, error: null }) }) }) }
    : from(table);
  const screen = place('login-screen'); place('app');
  screen.querySelector = () => ({ style: {} });
  auth.setupAuthListener(async () => {});
  await listener('SIGNED_IN', { user: { id: role, email: role + '@tht.test', user_metadata: {} } });
  await new Promise(r => realTimeout(r, 50));
  db.from = from;
  assert.ok(auth.isStaff(), `signed in as ${role}`);
};
for (const role of ['admin', 'employee']) { await signIn(role); renderAll(role); }

const file = new URL('./fixtures/settings-render.json', import.meta.url);
if (process.argv.includes('--record')) {
  writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
  process.stdout.write(`recorded ${Object.keys(out.tabs).length} renders, ${out.exports.length} exports, ${out.window.length} window names\n`);
  process.exit(0);
}
assert.ok(existsSync(file), 'no recording');
assert.deepEqual(out, JSON.parse(readFileSync(file, 'utf8')));
process.stdout.write('settings-split: all passed\n');
process.exit(0);
