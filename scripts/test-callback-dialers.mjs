// The Callbacks list asks the database who dialled each caller last; it does not read the call log itself.
import assert from 'node:assert/strict';
import { fakeDb, app } from './lib/browser-env.mjs';

const plain = document.createElement; // esc() reads back what it wrote
document.createElement = t => { const e = plain(t); Object.defineProperty(e, 'innerHTML', { get: () => e.textContent, set() {} }); return e; };
const at = min => new Date(Date.now() - min * 60000).toISOString();
const inbound = (id, phone) => ({ call_id: id, phone10: phone, called_at: at(id), status: 'open', side: 'client', call_type: 'missed',
  match_source: 'cold_call', last_dial_at: at(id + 60), last_dial_agent: 'Shared Seat' });
let fail = false;
const db = fakeDb(q => {
  if (q.table === 'inbound_calls') return { data: [inbound(1, '5550000001'), inbound(2, '5550000002')], error: null };
  if (q.table === 'callback_dialers') return fail ? { data: null, error: new Error('down') } : { data: [{ call_id: 1, agent_email: 'Rep@Example.com' }], error: null };
  return { data: [], error: null };
});
const { renderCallbacks, openCallbackCount } = await app('cold-call-callbacks.js');
openCallbackCount(() => true);
await new Promise(r => setTimeout(r, 50));
assert.equal(db.calls.filter(q => q.table === 'cold_calls').length, 0, 'the call log is not read');
assert.equal(db.calls.filter(q => q.table === 'callback_dialers' && q.op === 'rpc' && q.values.p_since).length, 1);
const html = (renderCallbacks((t, b) => t + b, () => true, [{ email: 'rep@example.com', name: 'Rep One' }])).replace(/<[^>]*>/g, '');
assert.ok(html.includes('Rep One dialled'), 'the login decides whose dial it was');
assert.ok(html.includes('Shared Seat dialled'), 'a caller without an answer keeps the recorded name');
process.stdout.write('ok callback dialers\n');
