// node scripts/test-client-rename.mjs — renaming a client changes what is shown and nothing else.
// The real app loads the same rows twice: as they are, and after a rename (the rows still carry the old name, as they
// do in the database). Invoices, tracker rows, client emails and the calendar must ask the server for exactly the same.
import assert from 'node:assert/strict';
import { fakeDb, app, place } from './lib/browser-env.mjs';

const A = 'Acme', B = 'Acme Lawn', C = 'Calm Co', A2 = 'Zeta Grounds', C2 = 'Dune Co';
const now = new Date(), day = new Date(now - now.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const mdy = `${now.getMonth() + 1}/${now.getDate()}/${String(now.getFullYear()).slice(-2)}`;
const MONTH = `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][now.getMonth()]}/${String(now.getFullYear()).slice(-2)}`;
const soon = `${+day.slice(5, 7)}/${+day.slice(8)}/${day.slice(2, 4)}`;
let renamed = false;
const T = { enable_tracker: 'TRUE', status: 'active', payment_terms: 'Net 7' };
const rows = {
  clients_visible: () => [
    { id: 'a', name: renamed ? A2 : A, lead_cost: '100', billing_model: 'per_lead', notify_emails: 'a@example.com', setup_fee_total: 100, setup_fee_deposit: 0, setup_fee_spread_count: 2, setup_fee_leads_billed: 1, calendar_group: 'g', ...T },
    { id: 'b', name: B, lead_cost: '250', billing_model: 'per_lead', notify_emails: 'b@example.com', calendar_group: 'g', ...T },
    { id: 'c', name: renamed ? C2 : C, lead_cost: '0', billing_model: 'retainer', retainer_currency: 'cad', notify_emails: 'c@example.com', ...T, enable_tracker: '', enable_passoff: 'TRUE' },
  ],
  deals: () => [
    { id: 'd1', client_id: 'a', pipeline: 'Client', stage: A, company: 'One', booked_date: day, lead_status: 'active' },
    { id: 'd2', client_id: 'b', pipeline: 'Client', stage: B, company: 'Two', booked_date: day, lead_status: 'active' },
    { id: 'd3', client_id: 'c', pipeline: 'Client', stage: 'Cold Call Callback', cold_call_client: C, company: 'Three', lead_source: 'cold_call', lead_status: 'active' },
    { id: 'd4', client_id: null, pipeline: 'Client', stage: 'Client Not Distributed', sl_campaign_id: '77', campaign_name: 'no name in it', company: 'Four', lead_status: 'active' },
    { id: 'd5', client_id: null, pipeline: 'Renewal', stage: 'Onboarded', company: A, lead_status: 'active' },
  ],
  tracker_visible: () => [
    { id: 't1', deal_id: 'x1', client_id: 'a', client_name: A, lead_name: 'P', date_added: mdy, month: MONTH, appt_date: soon, lead_cost: '$100' },
    { id: 't2', deal_id: 'x2', client_id: 'a', client_name: A2, lead_name: 'Q', date_added: mdy, month: MONTH, lead_cost: '$100' },
    { id: 't3', deal_id: 'x3', client_id: 'b', client_name: B, lead_name: 'R', date_added: mdy, month: MONTH, lead_cost: '$250' },
    { id: 't4', deal_id: 'x4', client_id: null, client_name: A, lead_name: 'S', date_added: mdy, month: MONTH, lead_cost: '$100' },
  ],
  appointments: () => [{ id: 'p1', client_id: 'a', client_name: A, lead_name: 'T', appt_date: day, appt_time: '10:00' }],
  pass_offs: () => [{ id: 'o1', client_id: 'c', client_name: C, company: 'U', date_passed: mdy }],
  client_aliases: () => (renamed ? [{ alias: A.toLowerCase(), client_id: 'a' }, { alias: C.toLowerCase(), client_id: 'c' }] : []),
  client_campaigns: () => [{ sl_campaign_id: '77', client_id: 'b' }],
};
const inserts = [];
const db = fakeDb(async q => {
  if (q.op === 'insert') { inserts.push([q.table, q.values]); return { data: { id: 'new' }, error: null }; }
  if (q.op !== 'select' && q.op !== 'rpc') return { data: [{ id: 1, updated_at: 't' }], error: null };
  if (q.table === 'client_light_columns') return { data: null, error: { code: 'PGRST202', message: 'no such function' } };
  if (q.filters.some(f => f[1] === 'id')) return { data: null, error: null };
  return { data: rows[q.table] ? rows[q.table]() : [], error: null, count: 0 };
});
db.auth.getSession = async () => ({ data: { session: { access_token: 't', user: { id: 'u', email: 'u@example.com' } } } });
const sent = [];
globalThis.fetch = async (url, o) => {
  const fn = String(url).split('/').pop(), body = JSON.parse(o?.body || '{}');
  sent.push([fn, body]);
  const answer = { ok: true, success: true, invoiceId: 'in_1', lineItems: 1, amountDue: 100, currency: 'usd', hostedInvoiceUrl: 'u' };
  return { ok: true, status: 200, json: async () => answer, text: async () => JSON.stringify(answer), headers: new Map() };
};

await app('app.js');
const { state } = await app('state.js');
const api = await app('api.js');
const info = await app('client-info.js');
const { autoPushToTracker } = await app('email.js');
const { doSendToClientThread } = await app('threads.js');
const { calendarAppointments } = await app('shared-calendar.js');
await app('invoice.js');
const g = globalThis;

async function replay() {
  sent.length = 0; inserts.length = 0;
  for (const k of ['deals', 'trackerEntries', 'appointments', 'passOffs', 'clients']) state[k] = [];
  await api.initialSync(true);
  assert.equal(state.clients.length, 3, 'the app loaded');
  const out = {};
  const nameOf = id => state.clients.find(c => c.id === id).name;
  const deal = id => state.deals.find(d => d.id === id);
  out.cards = ['d1', 'd2', 'd3', 'd4', 'd5'].map(id => [id, info.findClientForDeal(deal(id))?.id ?? null, info.isRetainerClient(deal(id))]);
  out.columns = [deal('d1').stage === nameOf('a'), deal('d3').coldCallClient === nameOf('c')];
  out.calendar = ['a', 'b'].map(id => calendarAppointments(state.appointments, state.deals, state.clients, nameOf(id), day, state.trackerEntries).map(a => a.leadName + (a.sharedFrom ? '*' : '')));

  // one client's invoice, created and emailed
  g.openInvoiceModal();
  place('invoice-client', { value: nameOf('a') });
  place('invoice-month', { value: MONTH });
  g.invoicePreview();
  out.invoiceRows = state.invoiceModal.entries.map(e => e.id).sort();
  await g.invoiceCreateDraft();
  Object.assign(state.invoiceModal, { finalized: { hostedInvoiceUrl: 'u', amountDue: 1, currency: 'usd' }, emailBody: 'x', step: 'emailPreview' });
  await g.invoiceSendEmail();

  // every client at once
  for (const e of state.trackerEntries) { e.stripeInvoiceId = ''; e.paidStatus = ''; }
  state.invoiceModal = { step: 'select', month: MONTH, excluded: new Set(), entries: [] };
  place('invoice-month', { value: MONTH });
  g.invoiceBulkStart();
  out.bulk = state.invoiceModal.bulkClients.map(c => [state.clients.find(x => x.name === c.clientName).id, c.entries.map(e => e.id).sort(), c.total]).sort();

  // the tracker row of a booked lead, and the pass-off email
  for (const id of ['d1', 'd2']) await autoPushToTracker(deal(id));
  out.tracker = inserts.filter(i => i[0] === 'lead_tracker').map(i => i[1].client_id);
  for (const [id, c] of [['d1', 'a'], ['d3', 'c']]) { place('send-preview-body', { value: 'Hello' }); await doSendToClientThread(id, nameOf(c), ''); }
  // what went to the server, without the name that is only shown
  out.sent = sent.filter(s => ['create-stripe-invoice', 'send-email'].includes(s[0])).map(([fn, { clientName, ...b }]) => [fn, b]);
  return out;
}

const before = await replay();
assert.deepEqual(before.cards, [['d1', 'a', false], ['d2', 'b', false], ['d3', 'c', true], ['d4', 'b', false], ['d5', null, false]]);
assert.deepEqual(before.invoiceRows, ['t1', 't2', 't4'], 'rows of the client by id, and by name where a row has no id; never the client whose name starts the same');
assert.deepEqual(before.tracker, ['a', 'b']);
assert.deepEqual(before.sent.map(s => [s[0], s[1].clientId]), [['create-stripe-invoice', 'a'], ['send-email', 'a'], ['send-email', 'a'], ['send-email', 'c']]);
renamed = true;
const after = await replay();
assert.deepEqual(after, before);
assert.ok(state.deals.find(d => d.id === 'd1').stage === A2 && state.passOffs[0].clientName === C2, 'shown under the new name');
process.stdout.write('client-rename: all passed\n');
process.exit(0);
