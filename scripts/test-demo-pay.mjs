#!/usr/bin/env node
// Unit tests for js/demo-pay.js: demo terms come from the pay plan, none from the code. All figures are made up.
// Run: node scripts/test-demo-pay.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { demoPayout, demoRates } from '../js/demo-pay.js';
import { rowToPlan } from '../js/pay-plans.js';

const row = (extra) => ({ email_pay: 1, cold_call_pay: 1, demo_show_pay: '7.00', demo_close_bonus: 2,
  demo_terms_from: '2001-05-05', demo_prior_show_pay: 3, demo_prior_close_bonus: 4, ...extra });
const plan = rowToPlan(row());
const demo = (extra, p = plan) => demoPayout(p, { bookedBy: 'A', showStatus: 'Showed', outcome: 'Qualified — Pending', callDate: '2001-06-01', ...extra });
const won = 'Qualified — Closed Won';

assert.equal(demo(), 7);
assert.equal(demo({ outcome: won }), 9);
assert.equal(demo({ outcome: 'Qualified — Closed Lost' }), 7);
assert.equal(demo({ callDate: '2001-05-05' }), 7);
assert.equal(demo({ callDate: '' }), 7); // not dated yet = current terms
assert.equal(demo({ callDate: '2001-05-04' }), 3);
assert.equal(demo({ callDate: '2001-05-04', outcome: won }), 7);
assert.deepEqual(demoRates(rowToPlan(row({ demo_terms_from: null })).demo, '1990-01-01'), { show: 7, bonus: 2 });

// Nothing owed, whoever booked it.
for (const extra of [{ showStatus: 'No-Show' }, { showStatus: '' }, { outcome: '' }, { outcome: 'Not Qualified' }, { bookedBy: '' }]) {
  assert.equal(demo(extra, null), 0);
}
// A plan without demo terms is not paid per demo; no plan at all is unknown, not zero and not another plan's figure.
assert.equal(demo({}, rowToPlan(row({ demo_show_pay: null, demo_close_bonus: null }))), 0);
assert.equal(demo({}, null), null);

// The tracker holds no terms of its own.
const src = readFileSync(new URL('../js/demo-tracker.js', import.meta.url), 'utf8');
assert.doesNotMatch(src, /(PAYOUT|BONUS|TERMS_FROM)\w*\s*=|PAID_REPS|amt\s*>=\s*\d\d/);
assert.match(src, /demoPayout\(planFor\(/);

console.log('demo-pay: all passed');
