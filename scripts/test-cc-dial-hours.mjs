#!/usr/bin/env node
// Unit tests for js/cc-dial-hours.js — the hour-of-day table and the day bar on Cold Calling → Manager.
// Run: node scripts/test-cc-dial-hours.mjs
import assert from 'node:assert/strict';
import { hourIn, minutesIn, hourLabel, hourTable, barSlice, periodRange, mondayOf, ianaOf, EASTERN } from '../js/cc-dial-hours.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};

test('hourIn reads one instant on each clock (winter: ET = UTC-5, PT = UTC-8)', () => {
  const iso = '2026-12-14T18:30:00+00:00';
  assert.equal(hourIn(iso, EASTERN), 13);
  assert.equal(hourIn(iso, 'America/Chicago'), 12);
  assert.equal(hourIn(iso, 'America/Denver'), 11);
  assert.equal(hourIn(iso, 'America/Los_Angeles'), 10);
});
test('hourIn follows daylight time (October: ET = UTC-4)', () => {
  assert.equal(hourIn('2026-10-13T14:05:00Z', EASTERN), 10);
  assert.equal(hourIn('2026-10-13T04:05:00Z', EASTERN), 0); // midnight is 0, not 24
});
test('ianaOf: the folded zone labels; anything else reads as Eastern', () => {
  assert.equal(ianaOf('Pacific'), 'America/Los_Angeles');
  assert.equal(ianaOf('Mountain'), 'America/Denver');
  assert.equal(ianaOf(''), EASTERN);
  assert.equal(ianaOf('No time zone set'), EASTERN);
});
test('hourLabel', () => { assert.deepEqual([0, 9, 12, 15].map(hourLabel), ['12a', '9a', '12p', '3p']); });

const call = (iso, tz, connected = false, meeting = false) => ({ calledAt: iso, tz, connected, meeting });
test('hourTable: a meeting sits in the hour of its dial; rate = meetings ÷ dials; totals add up', () => {
  const t = hourTable([
    call('2026-12-14T15:10:00Z', EASTERN),               // 10a ET
    call('2026-12-14T15:40:00Z', EASTERN, true),         // 10a ET
    call('2026-12-14T15:50:00Z', EASTERN, true, true),   // 10a ET, booked
    call('2026-12-14T19:00:00Z', EASTERN, true),         // 2p ET
  ]);
  assert.equal(t.rows[0].hour, 9); assert.equal(t.rows.at(-1).hour, 17); // never narrower than 9a–5p
  const ten = t.rows.find(r => r.hour === 10);
  assert.deepEqual([ten.dials, ten.connects, ten.meetings], [3, 2, 1]);
  assert.ok(Math.abs(ten.rate - 1 / 3) < 1e-9);
  assert.equal(t.rows.find(r => r.hour === 11).rate, null); // no dials, no rate
  assert.deepEqual([t.total.dials, t.total.connects, t.total.meetings], [4, 3, 1]);
  assert.equal(t.total.rate, 0.25);
});
test('hourTable: the same instant lands in different hours per prospect zone, and the axis widens for early/late dials', () => {
  const iso = '2026-12-14T23:30:00Z'; // 6:30p ET, 3:30p PT
  const t = hourTable([call(iso, EASTERN), call(iso, 'America/Los_Angeles')]);
  assert.equal(t.rows.find(r => r.hour === 18).dials, 1);
  assert.equal(t.rows.find(r => r.hour === 15).dials, 1);
  assert.equal(t.rows.at(-1).hour, 18);
});
test('barSlice: 10:00–11:30 ET on a 6a–9p axis', () => {
  const s = barSlice(Date.parse('2026-12-14T15:00:00Z'), Date.parse('2026-12-14T16:30:00Z'), EASTERN, 6, 21);
  assert.ok(Math.abs(s.left - 4 / 15 * 100) < 1e-9);
  assert.ok(Math.abs(s.width - 1.5 / 15 * 100) < 1e-9);
  assert.equal(minutesIn(Date.parse('2026-12-14T15:00:00Z'), EASTERN), 600);
});
test('barSlice: cut at the end of the axis, nothing before it', () => {
  const late = barSlice(Date.parse('2026-12-15T01:30:00Z'), Date.parse('2026-12-15T03:00:00Z'), EASTERN, 6, 21); // 8:30p–10p ET
  assert.ok(Math.abs(late.left + late.width - 100) < 1e-9);
  const early = barSlice(Date.parse('2026-12-14T09:00:00Z'), Date.parse('2026-12-14T10:00:00Z'), EASTERN, 6, 21); // 4a–5a ET
  assert.equal(early.width, 0);
});
test('periodRange: day, Monday–Sunday week, 30 and 90 days ending on the day, all', () => {
  assert.equal(mondayOf('2026-12-15'), '2026-12-14');
  assert.equal(mondayOf('2026-12-13'), '2026-12-07'); // a Sunday belongs to the week before
  assert.deepEqual(periodRange('day', '2026-12-15'), { from: '2026-12-15', to: '2026-12-15' });
  assert.deepEqual(periodRange('week', '2026-12-10'), { from: '2026-12-07', to: '2026-12-13' });
  assert.deepEqual(periodRange('30', '2026-12-15'), { from: '2026-11-16', to: '2026-12-15' });
  assert.deepEqual(periodRange('90', '2026-12-15'), { from: '2026-09-17', to: '2026-12-15' });
  assert.deepEqual(periodRange('all', '2026-12-15'), { from: '', to: '2026-12-15' });
});
console.log(`${passed} passed`);
