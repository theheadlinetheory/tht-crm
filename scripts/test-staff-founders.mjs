// Settings › Staff: only a founder edits the list of founders. Another admin reads it, and neither its own save nor the
// panel's main Save button sends it. Loads the real modules. Run: node scripts/test-staff-founders.mjs
import assert from 'node:assert/strict';
import { fakeDb, app, place } from './lib/browser-env.mjs';

const KEY = 'staff_call_review_readers';
const stored = { [KEY]: '["boss@tht.test"]', staff_invoice_cc: '["a@tht.test"]' };
const db = fakeDb(async q => {
  if (q.table === 'crm_settings' && q.op === 'update') {
    const key = q.filters[0][2];
    if (stored[key] !== q.filters[1][2]) return { data: [], error: null };
    stored[key] = q.values.value;
    return { data: [{ key }], error: null };
  }
  if (q.table === 'crm_settings' && q.op === 'select') return { data: Object.entries(stored).map(([key, value]) => ({ key, value })), error: null };
  return { data: [], error: null };
});
const make = globalThis.document.createElement;
globalThis.document.createElement = tag => {
  const el = make(tag);
  Object.defineProperty(el, 'textContent', { set(v) { el.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }, get: () => el.innerHTML });
  el.querySelector = () => ({ style: {} });
  el.insertBefore = c => el.appendChild(c);
  return el;
};
const realTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, Math.min(ms || 0, 5), ...a);
globalThis.requestAnimationFrame = () => 0;
const wait = (ms = 30) => new Promise(r => realTimeout(r, ms));

await app('app.js');
const settings = await app('settings.js');
const auth = await app('auth.js');
const panel = await app('staff-settings-panel.js');

const signIn = async email => {
  db.rpc = name => ({ then: (a, b) => Promise.resolve({ data: name === 'has_crm_access' ? true : [], error: null }).then(a, b) });
  let listener;
  db.auth.onAuthStateChange = fn => { listener = fn; return { data: { subscription: { unsubscribe() {} } } }; };
  db.auth.getSession = async () => ({ data: { session: null } });
  const from = db.from;
  db.from = table => table === 'profiles'
    ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'admin', name: 'Test' }, error: null }) }) }) }
    : from(table);
  place('login-screen'); place('app');
  auth.setupAuthListener(async () => {});
  await listener('SIGNED_IN', { user: { id: email, email, user_metadata: {} } });
  await wait(50);
  db.from = from;
  assert.ok(auth.isAdmin(), 'signed in as admin');
};

const body = place('body-of-settings'), button = place('footer-button');
body.insertBefore = c => { body.banner = c; };
globalThis.document.querySelector = sel => sel === '.settings-body' ? Object.assign(body, { querySelectorAll: () => [] }) : sel === '.settings-footer .btn-primary' ? button : null;
const sentFor = key => db.calls.filter(q => q.table === 'crm_settings' && q.op === 'update' && q.filters[0][2] === key).length;
const saveAll = async () => { body.banner = null; await settings.saveSettingsToSheet(); return body.banner?.innerHTML || ''; };
const open = async () => { settings.openSettings('staff'); await wait(); return panel.renderStaffSettings(); };
const NOTE = /Only a founder can change this\./;
const field = html => html.match(new RegExp(`<textarea id="staff-field-${KEY}"[^>]*>`))[0];
const saveButton = key => new RegExp(`saveStaffSetting\\([^)]*${key}`);

// ─── An admin who is not a founder ───
await signIn('admin@tht.test');
let html = await open();
assert.match(html, /boss@tht\.test/, 'the list is shown');
assert.match(field(html), /\sreadonly\b/);
assert.match(html, NOTE);
assert.doesNotMatch(html, saveButton(KEY), 'no Save button for it');
assert.match(html, saveButton('staff_invoice_cc'), 'other settings as before');

// Its own save does not send it, whatever the field holds.
place('staff-field-' + KEY, { value: 'admin@tht.test' });
assert.equal(await panel.saveStaffSetting(KEY), false);
assert.equal(sentFor(KEY), 0);
globalThis.document.getElementById('staff-field-' + KEY).value = undefined;

// Nor does the main Save: text typed before the login came off the list is dropped and named, the rest is saved.
panel.editStaffSetting(KEY, 'admin@tht.test');
panel.editStaffSetting('staff_invoice_cc', 'b@tht.test');
assert.doesNotMatch(panel.renderStaffSettings(), />admin@tht\.test</, 'the stored list is shown, not the typed one');
const banner = await saveAll();
assert.equal(sentFor(KEY), 0);
assert.equal(stored[KEY], '["boss@tht.test"]');
assert.equal(stored.staff_invoice_cc, '["b@tht.test"]');
assert.match(banner, /Not saved: Founders/);
assert.match(await saveAll(), /Saved Successfully/, 'said once');

// ─── A founder ───
await signIn('Boss@tht.test');
html = await open();
assert.doesNotMatch(field(html), /readonly/);
assert.doesNotMatch(html, NOTE);
assert.match(html, saveButton(KEY));
panel.editStaffSetting(KEY, 'boss@tht.test\nsecond@tht.test');
assert.match(await saveAll(), /Saved Successfully/);
assert.equal(stored[KEY], '["boss@tht.test","second@tht.test"]');

process.stdout.write('staff-founders: all passed\n');
process.exit(0);
