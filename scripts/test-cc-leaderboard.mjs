#!/usr/bin/env node
// Unit tests for js/cc-leaderboard.js — who is on the Cold Calling leaderboard, how it is ranked, which days it shows.
// Run: node scripts/test-cc-leaderboard.mjs
import assert from 'node:assert/strict';
import { previousWorkday, boardPeriods, boardEmails, rankByBooked } from '../js/cc-leaderboard.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};

test('yesterday is the working day before: Monday and the weekend look back to Friday', () => {
  assert.equal(previousWorkday('2026-12-18'), '2026-12-17'); // Fri → Thu
  assert.equal(previousWorkday('2026-12-21'), '2026-12-18'); // Mon → Fri
  assert.equal(previousWorkday('2026-12-20'), '2026-12-18'); // Sun → Fri
  assert.equal(previousWorkday('2026-12-19'), '2026-12-18'); // Sat → Fri
  assert.equal(previousWorkday('2027-01-01'), '2026-12-31'); // across the year
});

test('periods: weeks run Monday to Sunday, the month starts on the 1st', () => {
  const p = Object.fromEntries(boardPeriods('2026-12-18').map(x => [x.key, [x.from, x.to]]));
  assert.deepEqual(p.yesterday, ['2026-12-17', '2026-12-17']);
  assert.deepEqual(p.week, ['2026-12-14', '2026-12-18']);
  assert.deepEqual(p.lastWeek, ['2026-12-07', '2026-12-13']);
  assert.deepEqual(p.month, ['2026-12-01', '2026-12-18']);
  // A Monday: the week has only today in it, last week is the full seven days before.
  const m = Object.fromEntries(boardPeriods('2026-12-21').map(x => [x.key, [x.from, x.to]]));
  assert.deepEqual(m.week, ['2026-12-21', '2026-12-21']);
  assert.deepEqual(m.lastWeek, ['2026-12-14', '2026-12-20']);
});

test('admins are off the board; SDRs and employees stay, whatever the case of the email', () => {
  const users = [{ email: 'Boss@x.com', role: 'admin' }, { email: 'emp@x.com', role: 'employee' }, { email: 'rep@x.com', role: 'sdr' }];
  assert.deepEqual(boardEmails(['boss@x.com', 'emp@x.com', 'rep@x.com', 'nologin@x.com', ''], users), ['emp@x.com', 'rep@x.com', 'nologin@x.com']);
  assert.deepEqual(boardEmails(['a@x.com'], undefined), ['a@x.com']);
});

test('ranked on meetings booked only: dials never break a tie, equal meetings share a place', () => {
  const out = rankByBooked([
    { name: 'Cara', booked: 2, dials: 500 }, { name: 'Abe', booked: 4, dials: 20 },
    { name: 'Bo', booked: 2, dials: 10 }, { name: 'Dee', booked: 0, dials: 900 },
  ]);
  assert.deepEqual(out.map(r => [r.name, r.place]), [['Abe', 1], ['Bo', 2], ['Cara', 2], ['Dee', 4]]);
  assert.deepEqual(rankByBooked([]), []);
});

console.log(`\n${passed} passed`);
