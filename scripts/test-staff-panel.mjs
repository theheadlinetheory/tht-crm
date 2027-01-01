// Settings › Staff: only an admin gets it, it saves only what is valid and still unchanged, and it lists the changes.
// Loads the real modules. Run: node scripts/test-staff-panel.mjs
import assert from 'node:assert/strict';
import { fakeDb, app, place } from './lib/browser-env.mjs';

let stored = '["a@tht.test"]', changedMeanwhile = false;
const db = fakeDb(async q => {
  if (q.table === 'crm_settings' && q.op === 'update') {
    if (changedMeanwhile) return { data: [], error: null };
    stored = q.values.value;
    return { data: [{ key: 'staff_invoice_cc' }], error: null };
  }
  if (q.table === 'crm_settings') return { data: [{ key: 'staff_invoice_cc', value: stored }], error: null };
  if (q.table === 'staff_settings_log') return { data: [{ key: 'staff_invoice_cc', old_value: '["b@tht.test"]', new_value: stored, changed_by_email: null, changed_at: '2027-01-01T00:00:00Z' }], error: null };
  return { data: [], error: null };
});
// esc() goes through an element: give the page's elements a textContent that escapes.
const make = globalThis.document.createElement;
globalThis.document.createElement = tag => {
  const el = make(tag);
  Object.defineProperty(el, 'textContent', { set(v) { el.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }, get: () => el.innerHTML });
  el.querySelector = () => ({ style: {} });
  return el;
};
const realTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, Math.min(ms || 0, 5), ...a);

await app('app.js');
const auth = await app('auth.js');
const { renderStaffSettings, loadStaffPanel, saveStaffSetting } = await app('staff-settings-panel.js');

assert.equal(renderStaffSettings(), '', 'nobody signed in: nothing');
assert.equal(auth.isFounder(), false);

// The panel's own admin check reads the signed-in user, which only signing in sets: sign in through the listener.
const signIn = async role => {
  db.rpc = name => ({ then: (a, b) => Promise.resolve({ data: name === 'has_crm_access' ? true : [], error: null }).then(a, b) });
  let listener;
  db.auth.onAuthStateChange = fn => { listener = fn; return { data: { subscription: { unsubscribe() {} } } }; };
  db.auth.getSession = async () => ({ data: { session: null } });
  const from = db.from;
  db.from = table => table === 'profiles'
    ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role, name: 'Test' }, error: null }) }) }) }
    : from(table);
  place('login-screen'); place('app');
  auth.setupAuthListener(async () => {});
  await listener('SIGNED_IN', { user: { id: role, email: role + '@tht.test', user_metadata: {} } });
  await new Promise(r => realTimeout(r, 50));
  db.from = from;
};
await signIn('admin');
assert.ok(auth.isAdmin(), 'signed in as admin');

let redraws = 0;
await loadStaffPanel(() => redraws++);
assert.equal(redraws, 1);
let html = renderStaffSettings();
assert.match(html, /Copied on invoices/);
assert.match(html, /a@tht\.test/);
assert.match(html, /the server/, 'a change without a person is shown as the server\'s');

const field = place('staff-field-staff_invoice_cc', { value: 'not an address' });
assert.equal(await saveStaffSetting('staff_invoice_cc'), false);
assert.equal(db.calls.filter(q => q.op === 'update').length, 0, 'an invalid value is not sent');
field.value = 'c@tht.test';
assert.equal(await saveStaffSetting('staff_invoice_cc'), true);
const sent = db.calls.filter(q => q.op === 'update').at(-1);
assert.deepEqual(sent.filters, [['eq', 'key', 'staff_invoice_cc'], ['eq', 'value', '["a@tht.test"]']], 'saved only over what was shown');
assert.equal(stored, '["c@tht.test"]');
changedMeanwhile = true; field.value = 'd@tht.test';
assert.equal(await saveStaffSetting('staff_invoice_cc'), false, 'somebody else changed it: nothing is overwritten');

process.stdout.write('staff-panel: all passed\n');
process.exit(0);
