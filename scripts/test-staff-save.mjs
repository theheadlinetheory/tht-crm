// The panel's main Save button and the staff and extra-copy fields: nothing is reported as saved that was not sent, a
// mistyped copy address does not block a client's other edits, and the company mailboxes are changed only on purpose.
// Loads the real modules. Run: node scripts/test-staff-save.mjs
import assert from 'node:assert/strict';
import { fakeDb, app, place } from './lib/browser-env.mjs';

const COMPANY = '@theheadlinetheory.com';
const owner = email => JSON.stringify({ name: 'Test Owner', email });
const stored = {
  staff_invoice_cc: '["a@tht.test"]',
  staff_owner: owner('one' + COMPANY),
  staff_checkin_guest: ' "g@tht.test" ', // written with spaces, as seeded values can be
};
let reads = 0;
const db = fakeDb(async q => {
  if (q.table === 'clients' && q.op === 'update') return { data: [{ id: 'c1' }], error: null };
  if (q.table === 'crm_settings' && q.op === 'update') {
    const key = q.filters[0][2];
    if (stored[key] !== q.filters[1][2]) return { data: [], error: null };
    stored[key] = q.values.value;
    return { data: [{ key }], error: null };
  }
  if (q.table === 'crm_settings' && q.op === 'select') {
    reads++;
    return { data: Object.entries(stored).map(([key, value]) => ({ key, value })), error: null };
  }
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
const { state } = await app('state.js');
const settings = await app('settings.js');
const auth = await app('auth.js');
const staff = await app('staff.js');
const panel = await app('staff-settings-panel.js');

// ─── The rules ───
assert.deepEqual(staff.tidyCc('a@x.test, '), { value: 'a@x.test', list: ['a@x.test'], problem: '' }, 'a trailing comma');
assert.equal(staff.tidyCc('a@x.test; b@x.test;').value, 'a@x.test, b@x.test', 'semicolons');
assert.equal(staff.tidyCc('Ann Lee <a@x.test>, "Lee, Bo" <b@x.test>').value, 'a@x.test, b@x.test', 'a name with an address');
assert.equal(staff.tidyCc('').problem, '');
for (const text of ['a@x', 'a@x.test b@x.test', 'a@x.test Ann <b@x.test>', 'Ann <>', '<a@x.test> <b@x.test>']) {
  assert.match(staff.tidyCc(text).problem, /not an email address/, text);
}
for (const key of ['staff_mail_sender', 'staff_owner']) {
  assert.match(staff.staffSaveProblem(key, { name: 'N', email: 'n@elsewhere.test' }), /company/, key);
  assert.equal(staff.staffSaveProblem(key, { name: 'N', email: 'n' + COMPANY }), '', key);
}
for (const key of ['staff_checkin_hosts', 'staff_checkin_mailboxes', 'staff_third_call_calendars']) {
  assert.match(staff.staffSaveProblem(key, ['n' + COMPANY, 'n' + COMPANY + '.test']), /company/, key);
  assert.equal(staff.staffSaveProblem(key, ['n' + COMPANY]), '', key);
}
assert.equal(staff.staffSaveProblem('staff_invoice_cc', ['n@elsewhere.test']), '', 'copies may go outside');
assert.equal(staff.readStaff({ staff_checkin_hosts: ['n@elsewhere.test'] }, 'staff_checkin_hosts')[0], 'n@elsewhere.test', 'a stored value is shown as the server reads it');
assert.notEqual(staff.staffProblem('staff_owner', staff.staffFromText('staff_owner', 'N\nn@tht.test\nextra')), '', 'a third line is not dropped');

// ─── Sign in as admin ───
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
await listener('SIGNED_IN', { user: { id: 'admin', email: 'admin@tht.test', user_metadata: {} } });
await wait(50);
db.from = from;
assert.ok(auth.isAdmin(), 'signed in as admin');

// The page around the panel: its body (where the banner goes) and its main button.
const body = place('body-of-settings'), button = place('footer-button');
body.insertBefore = c => { body.banner = c; };
globalThis.document.querySelector = sel => sel === '.settings-body' ? Object.assign(body, { querySelectorAll: () => [] }) : sel === '.settings-footer .btn-primary' ? button : null;
const updates = table => db.calls.filter(q => q.table === table && q.op === 'update');
const saveAll = async () => { body.banner = null; await settings.saveSettingsToSheet(); return body.banner?.innerHTML || ''; };
const dialog = () => globalThis.document.body.children.filter(c => c.id === 'staff-confirm' && c.isConnected).at(-1);
const answer = async text => {
  for (let i = 0; i < 100 && !dialog(); i++) await wait(2);
  const box = dialog().children[0];
  const words = box.children.map(c => c.textContent).join('\n');
  box.children.find(c => c.textContent === text).onclick();
  return words;
};

state.clients = [{ id: 'c1', name: 'Alpha', status: 'active', leadCost: '1', leadMailCc: '' }];
settings.openSettings('staff');
await wait();

// ─── The main Save button sends what was typed on the Staff tab ───
panel.editStaffSetting('staff_invoice_cc', 'b@tht.test');
assert.match(panel.renderStaffSettings(), /b@tht\.test/, 'typed text survives a redraw');
assert.match(await saveAll(), /Saved Successfully/);
assert.equal(stored.staff_invoice_cc, '["b@tht.test"]', 'the typed value is sent');

panel.editStaffSetting('staff_invoice_cc', 'not an address');
let banner = await saveAll();
assert.doesNotMatch(banner, /Saved Successfully/);
assert.match(banner, /Not saved: Copied on invoices/);
assert.equal(stored.staff_invoice_cc, '["b@tht.test"]');
settings.openSettings('staff'); // leaving and coming back drops what was not saved
await wait();

// Unchanged text that is only written differently is neither sent nor logged.
const sentBefore = updates('crm_settings').filter(q => q.filters[0][2] === 'staff_checkin_guest').length;
place('staff-field-staff_checkin_guest', { value: 'g@tht.test' });
assert.equal(await panel.saveStaffSetting('staff_checkin_guest'), true);
assert.equal(updates('crm_settings').filter(q => q.filters[0][2] === 'staff_checkin_guest').length, sentBefore);
globalThis.document.getElementById('staff-field-staff_checkin_guest').value = undefined;

// ─── A company mailbox: only a company address, and only after a yes that shows old and new ───
panel.editStaffSetting('staff_owner', 'Test Owner\ntwo@elsewhere.test');
assert.match(await saveAll(), /Not saved: Mailbox for invoices/);
assert.equal(dialog(), undefined, 'an outside address is not even offered');
assert.equal(stored.staff_owner, owner('one' + COMPANY));

panel.editStaffSetting('staff_owner', 'Test Owner\ntwo' + COMPANY);
let saving = saveAll();
const words = await answer('Cancel');
assert.match(words, /one@/);
assert.match(words, /two@/);
assert.match(await saving, /Not saved: Mailbox for invoices/);
assert.equal(stored.staff_owner, owner('one' + COMPANY), 'cancelled: nothing changes');

saving = saveAll();
await answer('Change it');
assert.match(await saving, /Saved Successfully/);
assert.equal(stored.staff_owner, owner('two' + COMPANY));

// ─── Reopening straight on the Staff tab reads again ───
const readsBefore = reads;
settings.openSettings('staff');
await wait();
assert.ok(reads > readsBefore);

// ─── A mistyped copy address keeps back only itself ───
settings.openSettings('clients');
settings.updateClientField('c1', 'leadMailCc', 'Ann <ann@client.test');
settings.updateClientField('c1', 'leadCost', '2');
banner = await saveAll();
let sent = updates('clients').at(-1).values;
assert.equal(sent.lead_cost, '2', 'the other edit is saved');
assert.ok(!('lead_mail_cc' in sent), 'the wrong text is not sent');
assert.match(banner, /Not saved: Also copy on lead emails \(Alpha\)/);
settings.openSettings('clients');
assert.match(globalThis.document.getElementById('settings-panel').innerHTML, /lead-cc-problem-c1"[^>]*>Not saved: [^<]*not an email address/, 'the reason is at the field');

settings.updateClientField('c1', 'leadMailCc', 'Ann <ann@client.test>; bo@client.test,');
assert.match(await saveAll(), /Saved Successfully/);
sent = updates('clients').at(-1).values;
assert.equal(sent.lead_mail_cc, 'ann@client.test, bo@client.test');

// The field says why, under it.
const note = place('lead-cc-problem-c1');
settings.updateClientField('c1', 'leadMailCc', 'nobody');
assert.match(note.textContent, /not an email address/);
const input = { value: 'x@client.test;' };
settings.tidyLeadMailCc('c1', input);
assert.equal(input.value, 'x@client.test');
assert.equal(note.textContent, '');

// ─── A field typed over a value that somebody else changed since is still refused ───
const typeIn = (key, text) => panel.editStaffSetting(key, text);
settings.openSettings('staff');
await wait();
stored.staff_invoice_cc = '["base@tht.test"]';
settings.openSettings('staff');
await wait();
typeIn('staff_invoice_cc', 'mine@tht.test');
stored.staff_invoice_cc = '["theirs@tht.test"]'; // another admin
typeIn('staff_checkin_guest', 'other@tht.test');
assert.equal(await panel.saveStaffSetting('staff_checkin_guest'), true, 'saving another setting reads again');
typeIn('staff_invoice_cc', 'base@tht.test');
// Saved like that, nothing is written, and the field is redrawn to show what is stored now.
const realRefresh = globalThis.refreshSettingsBody;
let shown = 0;
globalThis.refreshSettingsBody = () => { shown++; };
assert.equal(await panel.saveStaffSetting('staff_invoice_cc'), true);
globalThis.refreshSettingsBody = realRefresh;
assert.equal(shown, 1);
assert.equal(stored.staff_invoice_cc, '["theirs@tht.test"]');
// Typed over the same old text again, then changed: refused.
stored.staff_invoice_cc = '["base@tht.test"]';
settings.openSettings('staff');
await wait();
typeIn('staff_invoice_cc', 'mine@tht.test');
stored.staff_invoice_cc = '["theirs@tht.test"]';
typeIn('staff_checkin_guest', 'again@tht.test');
assert.equal(await panel.saveStaffSetting('staff_checkin_guest'), true);
typeIn('staff_invoice_cc', 'base@tht.test');
typeIn('staff_invoice_cc', 'new@tht.test');
assert.equal(await panel.saveStaffSetting('staff_invoice_cc'), false);
assert.equal(stored.staff_invoice_cc, '["theirs@tht.test"]', 'their change is not replaced unseen');

// ─── Typing on while a save is running: the later text is kept and reported ───
typeIn('staff_invoice_cc', 'first@tht.test');
const answerDb = db.handler;
let release;
db.handler = async q => {
  if (q.table === 'crm_settings' && q.op === 'update') await new Promise(r => { release = r; });
  return answerDb(q);
};
saving = saveAll();
for (let i = 0; i < 100 && !release; i++) await wait(2);
typeIn('staff_invoice_cc', 'second@tht.test');
db.handler = answerDb;
release();
banner = await saving;
assert.equal(stored.staff_invoice_cc, '["first@tht.test"]');
assert.doesNotMatch(banner, /Saved Successfully/);
assert.match(banner, /Not saved: Copied on invoices/);
assert.match(panel.renderStaffSettings(), /second@tht\.test/);
assert.match(await saveAll(), /Saved Successfully/);
assert.equal(stored.staff_invoice_cc, '["second@tht.test"]');

// ─── A copy address finished after an autosave sent the shorter one follows on leaving the field ───
const copySent = () => updates('clients').at(-1).values.lead_mail_cc;
settings.openSettings('clients');
settings.updateClientField('c1', 'leadMailCc', 'ann@client.co');
settings.debouncedAutoSave(); // started by another field
await wait();
assert.equal(copySent(), 'ann@client.co');
settings.updateClientField('c1', 'leadMailCc', 'ann@client.com');
settings.tidyLeadMailCc('c1', { value: 'ann@client.com' });
await wait();
assert.equal(copySent(), 'ann@client.com');

// ─── A staff answer does not redraw another tab ───
const redrawBody = globalThis.refreshSettingsBody;
let redraws = 0;
settings.openSettings('staff');
await wait();
typeIn('staff_invoice_cc', 'third@tht.test');
globalThis.settingsTab = 'templates';
globalThis.refreshSettingsBody = () => { redraws++; };
assert.match(await saveAll(), /Saved Successfully/);
assert.equal(stored.staff_invoice_cc, '["third@tht.test"]');
assert.equal(redraws, 0, 'what is being typed on the open tab stays');
globalThis.settingsTab = 'staff';
panel.redraw();
assert.equal(redraws, 1, 'the Staff tab itself is redrawn');
globalThis.refreshSettingsBody = redrawBody;

process.stdout.write('staff-save: all passed\n');
process.exit(0);
