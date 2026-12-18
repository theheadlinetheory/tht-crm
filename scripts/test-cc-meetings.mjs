#!/usr/bin/env node
// Unit tests for js/cc-meetings.js — what counts as a cold-call meeting, and who and which client it belongs to.
// Run: node scripts/test-cc-meetings.mjs
import assert from 'node:assert/strict';
import { linkMeetings } from '../js/cc-meetings.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};
const EMAIL = { Ann: 'ann@x.com', Bob: 'bob@x.com' };
const emailForSetter = s => EMAIL[s] || '';
const dial = (call_id, deal_id, o = {}) => ({ call_id, deal_id, client_name: 'Acme', agent_email: 'ann@x.com', call_date: '2026-12-14', outcome: 'booked', not_counted: null, booked_on: null, ...o });
const row = (id, deal_id, o = {}) => ({ id, deal_id, client_name: 'Acme', lead_name: 'Lead ' + id, setter: 'Ann', callback_status: '', day: '2026-12-14', ...o });
const run = (tracker, calls) => linkMeetings({ tracker, calls, emailForSetter });
// What every screen ends up counting: marked dials plus stand-ins, per rep and per client.
const count = (out, calls, key) => {
  const n = {};
  for (const c of calls) if (out.marks.has(c.call_id)) n[c[key]] = (n[c[key]] || 0) + 1;
  for (const e of out.extras) n[e[key]] = (n[e[key]] || 0) + 1;
  return n;
};

test('a tracker row pins to the booked dial on its deal', () => {
  const calls = [dial(1, 'd1', { outcome: 'no_answer' }), dial(2, 'd1')];
  const out = run([row(10, 'd1')], calls);
  assert.deepEqual([...out.marks], [[2, '2026-12-14']]);
  assert.equal(out.extras.length, 0);
  assert.deepEqual(out.live, [{ client: 'Acme', day: '2026-12-14', email: 'ann@x.com', deal_id: 'd1' }]);
});

test('Called Back is not a meeting, whatever the dial says', () => {
  const out = run([row(10, 'd1', { callback_status: 'Called Back' }), row(11, 'd2', { callback_status: 'called back ' })], [dial(1, 'd1'), dial(2, 'd2')]);
  assert.equal(out.live.length + out.marks.size + out.extras.length, 0);
});

test('a removed card is not a meeting even if the tracker row was never marked', () => {
  const out = run([row(10, 'd1')], [dial(1, 'd1', { not_counted: 'Removed: cancelled · x · 2026-12-15' })]);
  assert.equal(out.live.length + out.marks.size + out.extras.length, 0);
});

test('a booked dial with no tracker row is not a meeting', () => {
  const out = run([], [dial(1, 'd1')]);
  assert.equal(out.marks.size + out.extras.length, 0);
});

test('two booked dials on one booking count once (the duplicate is skipped)', () => {
  const calls = [dial(1, 'd1'), dial(2, 'd1', { not_counted: 'Duplicate: second call on the same booking' })];
  const out = run([row(10, 'd1')], calls);
  assert.deepEqual([...out.marks.keys()], [1]);
  assert.equal(out.extras.length, 0);
});

test('a tracker row with no dial still counts, for its setter and client', () => {
  const out = run([row(10, 'd9', { setter: 'Bob', client_name: 'Zed' })], []);
  assert.equal(out.marks.size, 0);
  assert.equal(out.extras.length, 1);
  const e = out.extras[0];
  assert.deepEqual([e.agent_email, e.client_name, e._mtgDay, e.call_date], ['bob@x.com', 'Zed', '2026-12-14', undefined]);
});

test('the setter gets the meeting when someone else made the dial; the client is the tracker row\'s', () => {
  const calls = [dial(1, 'd1', { agent_email: 'bob@x.com' }), dial(2, 'd2', { client_name: 'Other' })];
  const out = run([row(10, 'd1'), row(11, 'd2')], calls);
  assert.equal(out.marks.size, 0);
  assert.deepEqual(count(out, calls, 'agent_email'), { 'ann@x.com': 2 });
  assert.deepEqual(count(out, calls, 'client_name'), { Acme: 2 });
});

test('per rep and per client always add up to the live tracker rows', () => {
  const calls = [dial(1, 'd1'), dial(2, 'd2', { agent_email: 'bob@x.com' }), dial(3, 'd3'), dial(4, 'd4'), dial(5, 'd5', { not_counted: 'Removed: x' }), dial(6, 'd6')];
  const tracker = [row(10, 'd1'), row(11, 'd2', { setter: 'Bob' }), row(12, 'd3', { callback_status: 'Called Back' }), row(13, 'd4', { client_name: 'Zed' }), row(14, 'd5'), row(15, 'gone'), row(16, 'd1')];
  const out = run(tracker, calls);
  assert.equal(out.live.length, 5); // 10, 11, 13, 15, 16
  assert.equal(out.marks.size + out.extras.length, 5);
  assert.deepEqual(count(out, calls, 'agent_email'), { 'ann@x.com': 4, 'bob@x.com': 1 });
  assert.deepEqual(count(out, calls, 'client_name'), { Acme: 4, Zed: 1 });
});

test('an unknown setter falls back to whoever made the booked dial', () => {
  const calls = [dial(1, 'd1', { agent_email: 'new@x.com' })];
  const out = run([row(10, 'd1', { setter: 'Somebody New' })], calls);
  assert.deepEqual([...out.marks.keys()], [1]);
});

console.log(`\n${passed} passed`);
