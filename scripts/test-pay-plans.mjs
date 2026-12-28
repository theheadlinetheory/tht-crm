#!/usr/bin/env node
// Unit tests for js/pay-plans.js and how pay reads without a plan. All figures are made up.
// Run: node scripts/test-pay-plans.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setterRates, leadPayout } from '../js/lead-payout.js';

// Same ?v= token as lead-setter.js uses, so both see one module instance.
const token = readFileSync(new URL('../js/lead-setter.js', import.meta.url), 'utf8').match(/pay-plans\.js(\?v=\w+)/)[1];
const P = await import('../js/pay-plans.js' + token);
globalThis.window = globalThis; // utils.js (under lead-setter.js) hangs helpers on window
globalThis.document = { addEventListener() {} };
const { setterInfo } = await import('../js/lead-setter.js');

const row = (extra) => ({ setter: 'Ali', paypal: null, biweekly_base: null, email_pay: 3, cold_call_pay: 4, tier_at: null, tier_pay: null, ...extra });

assert.equal(P.rowToPlan(row()).biweeklyBase, null);
assert.equal(P.rowToPlan(row({ biweekly_base: 0 })).biweeklyBase, 0);
assert.equal(P.rowToPlan(row({ biweekly_base: '0.00' })).biweeklyBase, 0);
assert.equal(P.rowToPlan(row()).tier, undefined);
assert.deepEqual([P.rowToPlan(row()).startDate, P.rowToPlan(row()).endDate], [null, null]);
assert.deepEqual([P.rowToPlan(row({ start_date: '2026-11-30' })).startDate, P.rowToPlan(row({ end_date: '2027-01-15' })).endDate], ['2026-11-30', '2027-01-15']);
assert.deepEqual(P.rowToPlan(row({ tier_at: 9, tier_pay: '6.50' })).tier, { at: 9, pay: 6.5 });
const s = P.rowToPlan(row({ biweekly_base: '12.00', email_pay: '3.00', cold_call_pay: null }));
assert.deepEqual([s.biweeklyBase, s.emailPay, s.coldCallPay], [12, 3, null]);

// No plan: no rates, no money.
for (const setter of [undefined, {}, setterInfo('Ali'), setterInfo('Nobody')]) {
  assert.deepEqual(setterRates(setter, 100), { email: null, coldCall: null });
  assert.equal(leadPayout({ leadSource: 'cold_call' }, setter), null);
}

// Loading: a failure is an error (not "no plan") and can be retried.
assert.equal(P.payPlansState(), 'idle');
const warn = console.warn; console.warn = () => {};
await P.loadPayPlans(async () => { throw new Error('offline'); });
console.warn = warn;
assert.equal(P.payPlansState(), 'error');
assert.equal(P.needsPayPlans(), false); // not again on the very next re-render
P.clearPayPlansError();
assert.equal(P.needsPayPlans(), true);
await P.loadPayPlans(async () => [row({ biweekly_base: 5, tier_at: 2, tier_pay: 8 })]);
assert.equal(P.payPlansState(), 'ready');
assert.equal(P.planFor('Nobody'), null);
assert.equal(setterInfo('Nobody').biweeklyBase, null);
assert.equal(setterInfo('Ali').biweeklyBase, 5);
assert.ok(setterInfo('Ali').color);
assert.deepEqual(setterRates(setterInfo('Ali'), 1), { email: 3, coldCall: 4 });
assert.deepEqual(setterRates(setterInfo('Ali'), 2), { email: 8, coldCall: 8 });

// Reset forgets everything, runs the hooks, and drops a load still in flight.
let hooks = 0;
P.onPayPlansReset(() => hooks++);
P.resetPayPlans();
assert.deepEqual([P.payPlansState(), P.planFor('Ali'), hooks], ['idle', null, 1]);
let release;
const late = P.loadPayPlans(() => new Promise((r) => { release = r; }));
await Promise.resolve();
P.resetPayPlans();
release([row()]);
await late;
assert.deepEqual([P.payPlansState(), P.planFor('Ali')], ['idle', null]);

console.log('pay-plans: all passed');
