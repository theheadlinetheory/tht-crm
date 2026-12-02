#!/usr/bin/env node
// Unit tests for js/sdr-time.js — which time-logged figure a day shows: JustCall's own (sdr_time_daily) once it has
// caught up with the day's last dial, else the dial-based estimate. Run: node scripts/test-sdr-time.mjs
import assert from 'node:assert/strict';
import { timeForDay } from '../js/sdr-time.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};

const calls = [{ calledAt: '2026-12-02T15:00:00Z', durationS: 60 }, { calledAt: '2026-12-02T15:10:00Z', durationS: 60 }];
const row = (synced) => ({ in_campaign_s: 8900, paused_s: 4652, talk_s: 2928, after_call_s: 1312, synced_at: synced });

test('JustCall figure once it synced after the last dial: active = in campaign − paused', () => {
  const t = timeForDay({ row: row('2026-12-02T20:00:00Z'), calls, targetHours: 6 });
  assert.deepEqual(t, { source: 'justcall', activeS: 4248, pausedS: 4652, talkS: 2928, afterCallS: 1312, targetS: 21600 });
});

test('stale JustCall row (synced before the last dial) -> dial estimate', () => {
  const t = timeForDay({ row: row('2026-12-02T15:05:00Z'), calls, targetHours: 6 });
  assert.equal(t.source, 'estimate');
  assert.equal(t.activeS, 660); // 15:00 -> 15:11
  assert.equal(t.pausedS, null);
});

test('no JustCall row -> estimate', () => {
  assert.equal(timeForDay({ row: null, calls, targetHours: 6 }).source, 'estimate');
});

test('no seat target -> targetS null', () => {
  assert.equal(timeForDay({ row: row('2026-12-02T20:00:00Z'), calls }).targetS, null);
});

test('a JustCall row with no dials of ours that day still counts', () => {
  assert.equal(timeForDay({ row: row('2026-12-02T20:00:00Z'), calls: [] }).source, 'justcall');
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
