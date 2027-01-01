// node scripts/test-invoice-resend.mjs — a second invoice email says it is a deliberate resend, and an answer of
// "already sent" is never shown as a new send. Runs the real js/invoice.js with its imports replaced by stubs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clientByName, clientOf, rowIsClients } from '../js/client-identity.js';

const calls = [], alerts = [];
let reply = () => ({ ok: true });
const entries = [];
const state = { trackerEntries: entries, clients: [], invoiceModal: null };
globalThis.window = globalThis;
globalThis.alert = (m) => alerts.push(m);
globalThis.document = { getElementById: () => null };
globalThis.__stubs = {
  clientByName, clientOf, rowIsClients,
  state, pendingWrites: { value: 0 }, render: () => {}, esc: (s) => String(s ?? ''), str: (s) => String(s ?? ''),
  jsArg: (s) => JSON.stringify(s), disputeNote: () => '', renderTimeline: () => '',
  invokeEdgeFunction: async (fn, body) => { calls.push([fn, body]); return reply(); },
};
const source = readFileSync(new URL('../js/invoice.js', import.meta.url), 'utf8')
  .replace(/^import\s*\{([^}]*)\}\s*from\s*'[^']*';$/gm, 'const {$1} = globalThis.__stubs;');
await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

let passed = 0;
async function test(name, fn) {
  calls.length = 0; alerts.length = 0; entries.length = 0; reply = () => ({ ok: true, sentTo: 'a@example.com' });
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.error('FAIL  ' + name + '\n      ' + (e && e.stack || e)); process.exitCode = 1; }
}
const row = (extra = {}) => entries.push({ id: 'r1', stripeInvoiceId: 'in_1', ...extra });
const single = () => state.invoiceModal = { client: 'Client', month: 'December/26', step: 'emailPreview',
  result: { invoiceId: 'in_1' }, finalized: { hostedInvoiceUrl: 'u', amountDue: 1, currency: 'usd' }, emailBody: 'x' };
const bulk = () => state.invoiceModal = { month: 'December/26', step: 'bulkReview', bulkReviewIndex: 0, emailBody: 'x',
  bulkResults: [{ clientName: 'Client', invoiceId: 'in_1', hostedInvoiceUrl: 'u', totalCents: 1, currency: 'usd' }] };

await test('first send does not ask for a resend; Send Again does', async () => {
  row(); single();
  await window.invoiceSendEmail();
  window.invoiceSendAgain();
  await window.invoiceSendEmail();
  assert.equal(calls[0][1].resend, undefined);
  assert.equal(calls[1][1].resend, true);
});

await test('an invoice emailed earlier (reopened from the list) is sent as a resend', async () => {
  row({ invoiceEmailedAt: '2026-12-01T00:00:00Z' }); single();
  await window.invoiceSendEmail();
  assert.equal(calls[0][1].resend, true);
});

await test('bulk review: Send Again is a resend', async () => {
  row({ invoiceEmailedAt: '2026-12-01T00:00:00Z' }); bulk();
  await window.invoiceBulkSendEmail();
  assert.equal(calls[0][1].resend, true);
});

await test('"already sent" is not shown as sent; the next press is a resend', async () => {
  row(); single();
  reply = () => ({ ok: true, alreadySent: true, sentTo: 'old@example.com' });
  await window.invoiceSendEmail();
  assert.equal(state.invoiceModal.step, 'emailPreview');
  assert.match(alerts[0], /nothing new was sent/i);
  reply = () => ({ ok: true, sentTo: 'new@example.com' });
  await window.invoiceSendEmail();
  assert.equal(calls[1][1].resend, true);
  assert.equal(state.invoiceModal.step, 'emailSent');
});

await test('bulk: "already sent" stays on the same client', async () => {
  row(); bulk();
  reply = () => ({ ok: true, alreadySent: true, sentTo: 'old@example.com' });
  await window.invoiceBulkSendEmail();
  assert.equal(state.invoiceModal.bulkReviewIndex, 0);
  assert.match(alerts[0], /nothing new was sent/i);
});

await test('an unclear earlier send asks, and only an OK repeats it with retryUnsure', async () => {
  const unsure = () => { throw Object.assign(new Error('may or may not have arrived'), { body: { code: 'send_unsure' } }); };
  for (const ok of [false, true]) {
    calls.length = 0; row(); single();
    let n = 0;
    reply = () => (n++ === 0 ? unsure() : { ok: true, sentTo: 'a@example.com' });
    globalThis.confirm = () => ok;
    await window.invoiceSendEmail();
    assert.equal(calls.length, ok ? 2 : 1);
    assert.equal(!!calls[1]?.[1].retryUnsure, ok);
    assert.equal(state.invoiceModal.step, ok ? 'emailSent' : 'emailPreview');
    entries.length = 0;
  }
});

console.log(`${passed} passed`);
