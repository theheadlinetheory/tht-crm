// node scripts/test-stripe-customer.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripeCustomerFieldHtml, saveStripeCustomerId } from '../js/stripe-customer.js';

const run = async (current, value, { answer = { data: { ok: true } }, yes = true } = {}) => {
  const client = { id: 'c1', name: 'Client', stripeCustomerId: current };
  const calls = [], said = [], asked = [];
  const saved = await saveStripeCustomerId({ client, value,
    rpc: async (fn, args) => { calls.push([fn, args]); return answer; },
    confirm: (q) => { asked.push(q); return yes; }, toast: (m) => said.push(m) });
  return { saved, calls, said, asked, now: client.stripeCustomerId };
};

let r = await run('', ' cus_AAAAAAAAAAAA ');
assert.deepEqual([r.saved, r.now, r.asked.length], [true, 'cus_AAAAAAAAAAAA', 0]);
assert.deepEqual(r.calls, [['set_client_stripe_customer', { p_client_id: 'c1', p_customer_id: 'cus_AAAAAAAAAAAA' }]]);
r = await run('', 'in_AAAAAAAAAAAA');
assert.deepEqual([r.saved, r.calls.length], [false, 0]);
r = await run('cus_AAAAAAAAAAAA', 'cus_BBBBBBBBBBBB', { yes: false }); // changing asks first
assert.deepEqual([r.saved, r.calls.length, r.asked.length], [false, 0, 1]);
r = await run('', 'cus_BBBBBBBBBBBB', { answer: { data: { ok: false, error: 'Other already uses that Stripe customer.' } } });
assert.deepEqual([r.saved, r.now], [false, '']);
assert.match(r.said[0], /Other already uses/);
r = await run('', 'cus_BBBBBBBBBBBB', { answer: { error: { message: 'admins only' } } });
assert.deepEqual([r.saved, r.now], [false, '']);

const esc = (s) => String(s).replace(/"/g, '&quot;').replace(/</g, '&lt;');
const html = stripeCustomerFieldHtml({ id: 'c1', stripeCustomerId: '"><x' }, { esc, jsArg: (s) => `'${s}'` });
assert.ok(html.includes('>Stripe customer</label>') && !html.includes('"><x'));
// The field is only drawn for admins.
const settings = readFileSync(new URL('../js/settings.js', import.meta.url), 'utf8');
const uses = settings.split('\n').filter((l) => l.includes('stripeCustomerFieldHtml('));
assert.ok(uses.length >= 1 && uses.every((l) => l.includes('isAdmin()')));
console.log('stripe customer field: ok');
