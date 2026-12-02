#!/usr/bin/env node
// Unit tests for js/deal-timeline.js — the cold-call deal card's one merged Timeline
// (touchpoints + the card events the old bottom "Lead Timeline" listed).
// Run: node scripts/test-deal-timeline.mjs
import assert from 'node:assert/strict';
import { pushEvents, mergeTimeline } from '../js/deal-timeline.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};
const sys = (content, date) => ({ type: 'System', content, date, system: true });
const tp = (content, createdAt, type = 'Call') => ({ id: content, type, content, createdAt, system: false });

test('pushEvents lists the pushes and last updated, skipping empty ones', () => {
  const ev = pushEvents({ pushedToTracker: '2026-11-26T12:00:00Z', pushedToGhl: '', pushedToClientSheet: '2026-11-26T11:00:00Z',
    createdDate: '2026-11-20T15:00:00Z', lastUpdated: '2026-11-30T18:00:00Z' });
  assert.deepEqual(ev.map(e => e.content), ['Pushed to Lead Tracker', 'Pushed to Client Sheet', 'Last updated']);
});
test('last updated equal to created is not an event', () => {
  assert.deepEqual(pushEvents({ createdDate: 'x', lastUpdated: 'x' }), []);
});
test('merged list is newest first across both sources', () => {
  const all = mergeTimeline(
    [tp('Call one', '2026-11-22T17:00:00Z'), tp('Note two', '2026-11-24T17:00:00Z', 'Note')],
    [sys('Lead created — Client pipeline', '2026-11-20T15:00:00Z'), sys('Pushed to Lead Tracker', '2026-11-26T12:00:00Z')]);
  assert.deepEqual(all.map(e => e.content), ['Pushed to Lead Tracker', 'Note two', 'Call one', 'Lead created — Client pipeline']);
});
test('a card event already logged as a touchpoint that day shows once, as the touchpoint', () => {
  const all = mergeTimeline([tp('Forwarded to client', '2026-11-25T16:00:30Z', 'System')], [sys('Forwarded to client', '2026-11-25T16:00:00Z')]);
  assert.equal(all.length, 1);
  assert.equal(all[0].system, false);
});
test('the same wording on another day is a different event', () => {
  const all = mergeTimeline([tp('Forwarded to client', '2026-11-20T16:00:00Z', 'System')], [sys('Forwarded to client', '2026-11-25T16:00:00Z')]);
  assert.equal(all.length, 2);
});
test('two touchpoints with the same words on one day both stay', () => {
  const all = mergeTimeline([tp('No answer', '2026-11-25T16:00:00Z'), tp('No answer', '2026-11-25T18:00:00Z')], []);
  assert.equal(all.length, 2);
});
test('an event with no usable date goes last and is marked undated', () => {
  const all = mergeTimeline([tp('Call', '2026-11-22T17:00:00Z')], [sys('Pushed to Lead Tracker', true), sys('Lead created', '2026-11-20T15:00:00Z')]);
  assert.deepEqual(all.map(e => e.content), ['Call', 'Lead created', 'Pushed to Lead Tracker']);
  assert.equal(all[2].undated, true);
});

console.log(`\n${passed} passed`);
