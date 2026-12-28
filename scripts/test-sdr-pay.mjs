// node scripts/test-sdr-pay.mjs
import assert from 'node:assert/strict';
import { mdyToIso, monthPay, prevMonth, proratedBase } from '../js/sdr-pay.js';

assert.equal(mdyToIso('11/6/26'), '2026-11-06');
assert.equal(mdyToIso('2026-11-06'), null);
assert.equal(mdyToIso(''), null);
assert.equal(prevMonth('2026-11'), '2026-10');
assert.equal(prevMonth('2026-01'), '2025-12');

const rates = { email: 25, coldCall: 25 };
const rows = [
  { lead_name: 'Held', appt_date: '11/10/26', date_added: '11/9/26', lead_source: 'cold_call', callback_status: '' },
  { lead_name: 'Upcoming', appt_date: '11/30/26', date_added: '11/24/26', lead_source: 'cold_call', callback_status: '' },
  { lead_name: 'Called back', appt_date: '11/12/26', date_added: '11/9/26', lead_source: 'cold_call', callback_status: 'Called Back' },
  { lead_name: 'No appt date', appt_date: '', date_added: '11/20/26', lead_source: 'email', callback_status: null },
  { lead_name: 'December', appt_date: '12/2/26', date_added: '11/24/26', lead_source: 'cold_call', callback_status: '' },
];
const p = monthPay(rows, { rates, monthlyBase: 250, ym: '2026-11', today: '2026-11-25' });
assert.equal(p.leads.length, 4);
assert.equal(p.heldCount, 2);
assert.equal(p.upcomingCount, 1);
assert.equal(p.calledBackCount, 1);
assert.equal(p.earned, 300);
assert.equal(p.onTrack, 325);
assert.deepEqual(p.leads.map((l) => l.lead_name), ['Held', 'Called back', 'No appt date', 'Upcoming']);

// Tier (Ali): $35 a meeting, no base; a month with 50 paid meetings pays $50 for every one. Called-back ones do not count.
const tier = { at: 50, pay: 50 };
const ali = { rates: { email: 35, coldCall: 35 }, monthlyBase: 0, ym: '2026-12', tier };
const mk = (n, day, cb = '') => Array.from({ length: n }, (_, i) => ({ lead_name: 'L' + day + i, appt_date: `12/${day}/26`, lead_source: i % 2 ? 'email' : 'cold_call', callback_status: cb }));
const t49 = monthPay([...mk(49, 5), ...mk(3, 6, 'Called Back')], { ...ali, today: '2026-12-31' });
assert.equal(t49.earned, 49 * 35);
const t50 = monthPay([...mk(50, 5), ...mk(3, 6, 'Called Back')], { ...ali, today: '2026-12-31' });
assert.equal(t50.earned, 50 * 50);
assert.equal(t50.onTrack, 2500);
assert.equal(t50.leads.filter((l) => l.status === 'called_back').every((l) => l.pay === 0), true);
// mid-month: 45 held + 5 upcoming. Earned stays at $35 (only 45 have happened); on track is all 50 at $50.
const mid = monthPay([...mk(45, 5), ...mk(5, 28)], { ...ali, today: '2026-12-20' });
assert.equal(mid.earned, 45 * 35);
assert.equal(mid.onTrack, 2500);
assert.equal(mid.upcoming, 2500 - 45 * 35);
// resets each month, and a setter with no tier is untouched by 50 meetings
assert.equal(monthPay([...mk(50, 5), { lead_name: 'Jan', appt_date: '1/4/27', lead_source: 'cold_call' }], { ...ali, ym: '2027-01', today: '2027-01-31' }).earned, 35);
assert.equal(monthPay(mk(50, 5), { rates, monthlyBase: 250, ym: '2026-12', today: '2026-12-31' }).earned, 250 + 50 * 25);

// Partial months: base prorated by business days, same cases as payroll ledger-sync base.test.ts.
assert.deepEqual(proratedBase(250, '2026-12', '2026-11-30'), { amount: 250, worked: 23, total: 23 });
assert.deepEqual(proratedBase(250, '2026-11', '2026-11-30'), { amount: 11.9, worked: 1, total: 21 });
assert.equal(proratedBase(250, '2026-11', '2026-11-02').amount, 250);
assert.equal(proratedBase(250, '2027-01', undefined, '2027-01-15').amount, 130.95);
assert.equal(proratedBase(250, '2027-02', undefined, '2027-01-15').amount, 0);

console.log('sdr-pay: all passed');
