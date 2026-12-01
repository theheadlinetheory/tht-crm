#!/usr/bin/env node
// Unit tests for js/cold-call-order.js — the call-queue order shared by the Manager table and the rep's Call Queue.
// Import-free module, so node drives it directly. Run: node scripts/test-cold-call-order.mjs
import assert from 'node:assert/strict';
import { savedRepOrder, effectiveOrder, sortClientRows, repQueue, moveName, pinInRepOrders } from '../js/cold-call-order.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};

const row = (name, o = {}) => ({ name, capped: false, snow: { active: false }, retainer: false, pinned: false, bookedWeek: 0, ...o });
const names = rows => rows.map(r => r.name);
const ROWS = [row('Alpha'), row('Bravo', { bookedWeek: 1 }), row('Charlie'), row('Delta', { retainer: true }), row('Echo'), row('Foxtrot', { bookedWeek: 2 })];
const KRISHA = 'krisha@x.com';
const mine = new Set(['Alpha', 'Charlie', 'Echo']);
const covers = r => mine.has(r.name);
// The comparator exactly as it stood in rankedClients() before the per-rep order (2026-11-30), kept here as the reference.
const legacy = (rows, order) => {
  const pos = name => { const i = order.indexOf(name); return i < 0 ? 1e6 : i; };
  const manual = order.length > 0;
  return [...rows].sort((a, b) =>
    (a.capped - b.capped) || (b.snow.active - a.snow.active) || (b.retainer - a.retainer) ||
    (manual ? (pos(a.name) - pos(b.name)) : 0) || (b.pinned - a.pinned) ||
    (a.bookedWeek - b.bookedWeek) || a.name.localeCompare(b.name));
};

test('all-clients order is the old comparator, with and without a dragged order', () => {
  for (const order of [[], ['Echo', 'Foxtrot', 'Alpha'], ['Foxtrot', 'Echo', 'Delta', 'Charlie', 'Bravo', 'Alpha']])
    assert.deepEqual(names(sortClientRows(ROWS, order)), names(legacy(ROWS, order)));
});

test('a rep with no saved order gets the all-clients order filtered to their clients (old behaviour)', () => {
  for (const order of [[], ['Echo', 'Foxtrot', 'Alpha']])
    for (const orderByRep of [{}, { 'someone@else.com': ['Charlie', 'Alpha'] }, { [KRISHA]: [] }])
      assert.deepEqual(names(repQueue(ROWS, { email: KRISHA, covers, order, orderByRep })), names(legacy(ROWS, order).filter(covers)));
});

test('a saved rep order decides that rep\'s queue and nobody else\'s', () => {
  const order = ['Alpha', 'Charlie', 'Echo'];
  const orderByRep = { [KRISHA]: ['Echo', 'Charlie', 'Alpha'] };
  assert.deepEqual(names(repQueue(ROWS, { email: KRISHA, covers, order, orderByRep })), ['Echo', 'Charlie', 'Alpha']);
  assert.deepEqual(names(repQueue(ROWS, { email: 'other@x.com', covers, order, orderByRep })), ['Alpha', 'Charlie', 'Echo']);
  assert.deepEqual(names(sortClientRows(ROWS, order)), names(legacy(ROWS, order)));
});

test('the rep email is matched whatever its case', () => {
  assert.deepEqual(savedRepOrder({ [KRISHA]: ['Echo'] }, ' Krisha@X.com '), ['Echo']);
  assert.deepEqual(savedRepOrder({}, KRISHA), []);
  assert.deepEqual(savedRepOrder(null, KRISHA), []);
});

test('retainers, snowstorms and caps still outrank a rep order', () => {
  const rows = [row('Alpha'), row('Ret', { retainer: true }), row('Snow', { snow: { active: true } }), row('Capped', { capped: true }), row('Echo')];
  const q = repQueue(rows, { email: KRISHA, covers: () => true, order: [], orderByRep: { [KRISHA]: ['Capped', 'Echo', 'Alpha', 'Ret', 'Snow'] } });
  assert.deepEqual(names(q), ['Snow', 'Ret', 'Echo', 'Alpha', 'Capped']);
});

test('a client given to the rep after their order was saved still shows, behind the saved ones, in the all-clients order', () => {
  const cov = r => ['Alpha', 'Charlie', 'Echo', 'Bravo', 'Foxtrot'].includes(r.name);
  const q = repQueue(ROWS, { email: KRISHA, covers: cov, order: ['Foxtrot', 'Bravo', 'Alpha'], orderByRep: { [KRISHA]: ['Echo', 'Charlie', 'Alpha'] } });
  assert.deepEqual(names(q), ['Echo', 'Charlie', 'Alpha', 'Foxtrot', 'Bravo']);
  // in neither order: after everything dragged, by the automatic rules
  const q2 = repQueue(ROWS, { email: KRISHA, covers: cov, order: [], orderByRep: { [KRISHA]: ['Echo', 'Charlie', 'Alpha'] } });
  assert.deepEqual(names(q2), ['Echo', 'Charlie', 'Alpha', 'Bravo', 'Foxtrot']);
});

test('a client taken away from the rep is ignored even though it is still in their saved order', () => {
  const q = repQueue(ROWS, { email: KRISHA, covers: r => r.name !== 'Charlie' && covers(r), order: [], orderByRep: { [KRISHA]: ['Echo', 'Charlie', 'Alpha', 'Gone Client'] } });
  assert.deepEqual(names(q), ['Echo', 'Alpha']);
});

test('effectiveOrder leaves the all-clients order untouched', () => {
  const g = ['A', 'B', 'C'];
  assert.equal(effectiveOrder(g, []), g);
  assert.deepEqual(effectiveOrder(g, ['C', 'X']), ['C', 'X', 'A', 'B']);
  assert.deepEqual(g, ['A', 'B', 'C']);
});

test('moveName drops before or after the target', () => {
  assert.deepEqual(moveName(['A', 'B', 'C'], 'C', 'A', false), ['C', 'A', 'B']);
  assert.deepEqual(moveName(['A', 'B', 'C'], 'A', 'C', true), ['B', 'C', 'A']);
  assert.deepEqual(moveName(['A', 'B', 'C'], 'A', 'B', true), ['B', 'A', 'C']);
  assert.deepEqual(moveName(['A', 'B', 'C'], 'A', 'Nope', true), ['A', 'B', 'C']);
});

test('pinning moves the client to the top of the saved orders of reps who call it, and only those', () => {
  const by = { a: ['X', 'Y', 'Z'], b: ['Y', 'Z'], c: [], d: ['Z', 'X'] };
  const out = pinInRepOrders(by, 'Z', email => email !== 'b');
  assert.deepEqual(out, { a: ['Z', 'X', 'Y'], b: ['Y', 'Z'], c: [], d: ['Z', 'X'] });
  assert.equal(pinInRepOrders(by, 'Z', () => false), by);
  assert.deepEqual(pinInRepOrders({ a: ['X'] }, 'New', () => true), { a: ['New', 'X'] });
});

console.log(`\n${passed} passed${process.exitCode ? ', with failures' : ''}`);
