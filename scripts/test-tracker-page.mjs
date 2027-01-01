// The Lead Tracker draws a page of rows; totals, select all, bulk edit, fill down, payout and invoices use every row.
import assert from 'node:assert/strict';
import { fakeDb, app, place } from './lib/browser-env.mjs';
import { ARCHIVE_PAGE as PAGE } from '../js/archive-page.js';

const db = fakeDb(q => ({ data: [], error: null }));
await app('app.js');
const { state } = await app('state.js');
const auth = await app('auth.js');
const tracker = await app('lead-tracker.js');
const billing = await app('invoice.js');
place('login-screen');
place('app');

// sign in as an admin: select all, bulk edit and money are admin only
const plan = { setter: 'Ioannis', paypal: 'p@example.com', biweekly_base: 0, email_pay: 10, cold_call_pay: 20 };
const N = 1200;
db.handler = q => {
  if (q.op === 'update' || q.op === 'delete') return { data: [{ id: q.filters[0][2] }], error: null };
  if (q.op === 'insert') return { data: { id: 'new' }, error: null };
  if (q.table === 'tracker_visible' && q.filters.length) return { data: null, error: null };
  return { data: q.table === 'has_crm_access' ? true : q.table === 'profiles' ? { role: 'admin' } : q.table === 'setter_pay_plans' ? [plan] : [], error: null };
};
let signIn;
db.auth.onAuthStateChange = fn => { signIn = fn; return { data: { subscription: { unsubscribe() {} } } }; };
auth.setupAuthListener(async () => {});
await signIn('SIGNED_IN', { user: { id: 'u1', email: 'a@example.com' } });

const fresh = () => {
  state.clients = [{ id: 'a', name: 'Client A' }, { id: 'b', name: 'Client B', setupFeeTotal: 100, setupFeeDeposit: 0, setupFeeSpreadCount: 10 }];
  state.trackerEntries = Array.from({ length: N }, (_, i) => ({
    id: 'e' + i, dealId: 'd' + i, clientId: i % 2 ? 'b' : 'a', clientName: i % 2 ? 'Client B' : 'Client A', leadName: 'Lead ' + i,
    dateAdded: `5/${1 + i % 28}/26`, apptDate: `5/${1 + i % 28}/26`, month: 'May/26', leadCost: '$' + (1 + i % 3),
    callbackStatus: i % 10 ? '' : 'Called Back', paidStatus: '', createdAt: String(100000 + i),
  }));
  state.trackerSelected = new Set();
  state.trackerShown = 0;
  state.trackerSort = { field: 'createdAt', dir: 'asc' };
  db.calls.length = 0;
};
const draw = () => tracker.renderLeadTracker();
const drawn = h => [...h.matchAll(/trackerToggleSelect\('([^']+)'\)/g)].map(m => m[1]);
const total = h => h.match(/Total · (\d+) leads?<\/td>[\s\S]*?color:#059669[^>]*>([^<]+)</).slice(1);
const ids = (op) => db.calls.filter(q => q.table === 'lead_tracker' && q.op === op).map(q => q.filters[0][2]).sort();
const sorted = list => list.map(e => e.id).sort();
const settle = () => new Promise(r => setTimeout(r, 20));

fresh();
const good = state.trackerEntries.filter(e => !e.callbackStatus);
const money = good.reduce((s, e) => s + Number(e.leadCost.slice(1)), 0) + 100; // plus the set-up fee, spread over 10 leads
let h = draw();
assert.equal(drawn(h).length, PAGE);
assert.match(h, /1200 PPM meetings booked/);
assert.match(h, /Showing 100 of 1200/);
assert.deepEqual(total(h), [String(good.length), '$' + money]);

// every row can be reached, once, in order; the totals do not move
for (let want = 2 * PAGE; want <= N; want += PAGE) { trackerShowMore(); assert.equal(drawn(draw()).length, want); }
h = draw();
assert.deepEqual(drawn(h), state.trackerEntries.map(e => e.id));
assert.doesNotMatch(h, /trackerShowMore/);
assert.deepEqual(total(h), [String(good.length), '$' + money]);

// filters, sort and the sub-tabs start at the first page again; edits and redraws do not
const back = {
  trackerSearch: '', trackerFilterClient: '', trackerFilterSetter: '', trackerFilterSource: '', trackerFilterPaid: '', trackerFilterQuality: '', trackerFilterDateFrom: '',
  trackerFilterDateTo: '', trackerClearDates: '', trackerSetDateBasis: 'appt', trackerSort: 'createdAt', switchTrackerView: 'entries', switchClientLeadsTab: 'lead_tracker',
};
for (const [name, v] of Object.entries(back)) { state.trackerShown = 500; globalThis[name](v); assert.equal(state.trackerShown, 0, name); }
fresh();
state.trackerShown = 300;
trackerEditCell('e5', 'notes'); trackerSaveCell('e5', 'notes', 'hello'); trackerMarkPaid('e6'); trackerToggleCallback('e7'); trackerToggleSelect('e8'); draw();
await settle();
assert.equal(state.trackerShown, 300);
assert.equal(drawn(draw()).length, 300);

// the row being typed in stays drawn when newer rows push it down
fresh();
trackerEditCell('e99', 'notes');
state.trackerEntries.unshift(...Array.from({ length: 5 }, (_, i) => ({ ...state.trackerEntries[0], id: 'x' + i, createdAt: '0' + i })));
h = draw();
assert.match(h, /class="tracker-cell-input"/);
assert.ok(drawn(h).includes('e99'));
trackerSaveCell('e99', 'notes', 'x');
assert.ok(drawn(draw()).includes('e99'));

// a saved value that sorts the row past the page: it stays drawn
fresh();
state.trackerSort = { field: 'dateAdded', dir: 'desc' };
const first = drawn(draw())[0];
trackerEditCell(first, 'dateAdded'); trackerSaveCell(first, 'dateAdded', '1/2/20');
assert.ok(drawn(draw()).includes(first));
await settle();
assert.ok(drawn(draw()).includes(first));
fresh();
state.trackerSort = { field: 'paidStatus', dir: 'asc' };
trackerMarkPaid('e3');
assert.ok(drawn(draw()).includes('e3'));

// the search covers rows that are not drawn, and is a filter like the others
fresh();
trackerSearch(' client b  LEAD 1199 ');
assert.deepEqual(drawn(draw()), ['e1199']);
assert.match(draw(), /1 PPM meetings booked/);
trackerSearch('<b>"x');
assert.ok(!draw().includes('value="<b>"'));
trackerSearch('lead 5 5/6/2026'); // as the screen shows it
assert.ok(drawn(draw()).includes('e5'));
trackerSearch('lead 1199');
const searchBox = place('tracker-search', { value: 'lead 1199' });
await trackerAddRow();
assert.equal(searchBox.value, '');
assert.deepEqual([state.trackerFilters.search, state.trackerEntries.some(e => e.id === 'new')], ['', true], 'adding a row ends the search');
state.trackerFilters.search = '';

// a row added by hand is drawn, wherever the sort puts it
fresh();
state.trackerSort = { field: 'leadName', dir: 'desc' }; // a row without a name sorts last
await trackerAddRow();
const added = state.trackerEntries.at(-1).id;
assert.equal(state.trackerEntries.length, N + 1);
assert.ok(drawn(draw()).includes(added));

// select all takes every filtered row, drawn or not, says how many, and bulk edit saves exactly those
fresh();
trackerFilterClient('Client B');
const ofB = state.trackerEntries.filter(e => e.clientName === 'Client B');
trackerSelectAll(true);
assert.deepEqual([...state.trackerSelected].sort(), sorted(ofB));
assert.match(draw(), /600 selected \(500 not shown below\)/);
let asked = [];
globalThis.confirm = m => { asked.push(m); return true; };
trackerBulkFieldChange('invoice'); trackerBulkValueChange('I-1');
await trackerBulkApply();
assert.match(asked.pop(), /for 600 entries/);
assert.deepEqual(ids('update'), sorted(ofB));

// fill down goes to the end of the filtered list and says what is not on screen
db.calls.length = 0;
await trackerFillDown(ofB[90].id, 'notes', 'n');
assert.match(asked.pop(), /down to 510 rows for notes\? 500 of them are not shown/);
assert.deepEqual(ids('update'), sorted(ofB.slice(90)));

trackerSelectAll(true);
await trackerBulkDelete();
assert.match(asked.pop(), /Delete 600 entries/);
assert.deepEqual(ids('delete'), sorted(ofB));
assert.equal(state.trackerEntries.length, N - 600);
trackerFilterClient('');

// Payout Report and invoice: the whole month, whatever is drawn
const reports = [];
for (const shown of [0, N]) {
  fresh();
  state.trackerShown = shown;
  openPayoutReport(); payoutSetYear(2026); payoutSetMonth(5);
  await settle();
  const report = document.getElementById('payout-overlay').innerHTML;
  assert.match(report, new RegExp(`>${good.length}</div>[\\s\\S]*Good Leads[\\s\\S]*>${N}</div>[\\s\\S]*Total`));
  state.invoiceModal = { step: 'select', entries: [], excluded: new Set() };
  place('invoice-client', { value: 'Client B' }); place('invoice-month', { value: 'May/26' });
  invoicePreview();
  assert.deepEqual(sorted(state.invoiceModal.entries), sorted(state.trackerEntries.filter(e => e.clientName === 'Client B' && !e.callbackStatus)));
  state.invoiceModal = null;
  reports.push(report);
}
assert.equal(reports[0], reports[1]);
assert.ok(billing);

state.trackerShown = 300;
auth.resetAppState();
assert.equal(state.trackerShown, 0);

process.stdout.write('tracker-page: all passed\n');
process.exit(0);
