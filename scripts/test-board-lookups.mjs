// Cold Calling board: the lookups made once per redraw give what the search per card and per column gave.
import assert from 'node:assert/strict';
import { fakeDb, app, place } from './lib/browser-env.mjs';

const day = n => { const d = new Date(Date.now() + n * 864e5); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-'); };
const names = Array.from({ length: 30 }, (_, i) => `Client ${i}`);
const meetings = Array.from({ length: 90 }, (_, i) => ({ id: 't' + i, deal_id: 'm' + i, client_name: names[i * i % 23], setter: '', date_added: '', created_at: day(0) }));
const db = fakeDb(q => ({
  data: q.table === 'has_crm_access' ? true : q.table === 'profiles' ? { role: 'admin' }
    : q.table === 'cc_core_cube' ? { full: true, rows: [], server_time: new Date().toISOString() }
    : q.table === 'cc_meeting_inputs' ? { tracker: meetings, calls: [], version: '1' }
    : q.table === 'cc_meta' ? { agents: [], clients: [] } : [],
  error: null,
}));
await app('app.js');
const { state } = await app('state.js');
const auth = await app('auth.js');
const cold = await app('cold-calling-tab.js');
const { getActivityBadge } = await app('search.js');
place('login-screen');
place('app');
let signIn;
db.auth.onAuthStateChange = fn => { signIn = fn; return { data: { subscription: { unsubscribe() {} } } }; };
auth.setupAuthListener(async () => {});
await signIn('SIGNED_IN', { user: { id: 'u1', email: 'a@example.com' } });

state.clients = names.map((name, i) => ({ id: 'c' + i, name, status: i % 9 ? 'active' : 'inactive', coldCalling: i % 4 !== 3, billingModel: i % 5 ? 'ppm' : 'retainer' }));
const stages = ['Cold Call Callback', 'Client Not Distributed', ...names];
state.deals = Array.from({ length: 600 }, (_, i) => ({ id: 'd' + i, pipeline: i % 6 ? 'Client' : 'Acquisition', stage: stages[i * 7 % 40] || stages[0], leadSource: i % 3 ? 'cold_call' : 'email' }));
state.activities = Array.from({ length: 2000 }, (_, i) => ({
  id: 'a' + i, dealId: i % 50 ? 'd' + i * 13 % 600 : undefined, done: [false, true, 'TRUE', null, ''][i % 5],
  subject: ['Call back — under contract', 'Follow up', 'Call 1'][i * 11 % 3], dueDate: [day(-2), day(0), day(9), '', null][i * 3 % 7 % 5],
}));
state.pipeline = 'cold_calling';
cold.ensureColdCallData();
await new Promise(r => setTimeout(r, 30));

// what the board did before: search every activity for every card
const oldOpen = id => state.activities.filter(a => a.dealId === id && !a.done && String(a.done) !== 'TRUE');
function oldBadge(id) {
  const open = oldOpen(id), due = open.map(a => (a.dueDate || '').slice(0, 10)), today = day(0);
  if (!open.length) return null;
  if (due.some(d => d < today)) return { color: '#ef4444', count: open.length, label: 'overdue' };
  return due.includes(today) ? { color: '#22c55e', count: open.length, label: 'due today' } : { color: '#9ca3af', count: open.length, label: 'upcoming' };
}
const board = () => ({
  stages: cold.coldCallStages(),
  deals: cold.coldCallDeals().map(d => d.id),
  meta: cold.coldCallStages().map(s => cold.coldCallColumnMeta(s.id)),
  tags: state.deals.map(d => cold.coldCallCardTag(d)),
  parked: state.deals.map(d => cold.isParkedUnderContract(d)),
});
function same(what) {
  const plain = board(); // outside a redraw nothing is kept: every answer is searched for
  cold.withRedrawLookups(() => {
    assert.deepEqual(board(), plain, what);
    for (const d of state.deals) {
      assert.deepEqual(cold.openActs(d.id), oldOpen(d.id), what);
      assert.deepEqual(getActivityBadge(d.id), oldBadge(d.id), what);
    }
  });
  return plain;
}

const first = same('first');
assert.ok(first.deals.length > 100 && first.parked.includes(true) && first.meta.some(m => /this week/.test(m)) && / due</.test(first.meta[0]));
assert.ok(['booked', 'Follow up', 'Contract'].every(w => first.tags.some(t => t && t.label.includes(w))));
state.ccAllLeads = true;
assert.ok(same('all leads').deals.length > first.deals.length);

// an edit or a rename between two redraws shows in the next one
const card = state.deals.find(d => d.pipeline === 'Client');
state.activities.push({ id: 'n', dealId: card.id, subject: 'Call back — under contract', dueDate: day(30), done: false });
assert.ok(!same('new activity').deals.includes(card.id));
state.activities.at(-1).done = true;
same('activity done');
for (const d of state.deals) if (d.stage === names[1]) d.stage = 'Renamed';
state.clients[1].name = 'Renamed';
assert.ok(same('renamed').stages.some(s => s.id === 'Renamed'));

// a redraw inside a redraw works with what is there now, and a failed one leaves nothing behind
cold.withRedrawLookups(() => {
  cold.openActs(card.id);
  state.activities.at(-1).done = false;
  cold.withRedrawLookups(() => assert.deepEqual(cold.openActs(card.id), oldOpen(card.id)));
});
assert.throws(() => cold.withRedrawLookups(() => { cold.openActs(card.id); throw new Error('x'); }));
state.activities.at(-1).done = true;
assert.deepEqual(cold.openActs(card.id), oldOpen(card.id));

process.stdout.write('board-lookups: all passed\n');
process.exit(0);
