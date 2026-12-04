#!/usr/bin/env node
// Unit tests for js/cold-call-order.js — the call-queue order shared by the Manager table and the rep's Call Queue.
// Import-free module, so node drives it directly. Run: node scripts/test-cold-call-order.mjs
import assert from 'node:assert/strict';
import { savedRepOrder, effectiveOrder, sortClientRows, repQueue, moveName, pinInRepOrders, sortByAllMeetings, nextMeetingsSort } from '../js/cold-call-order.js';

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
// Reference comparator for rows with no snowstorm and no new client: the dragged order as it is, then retainers, pins, fewest meetings, name.
const legacy = (rows, order) => {
  const pos = name => { const i = order.indexOf(name); return i < 0 ? 1e6 : i; };
  const manual = order.length > 0;
  return [...rows].sort((a, b) =>
    (manual ? (pos(a.name) - pos(b.name)) : 0) || (b.retainer - a.retainer) || (b.pinned - a.pinned) ||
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

test('a dragged order is kept exactly: capped and pay-per-meeting clients can sit anywhere, only a snowstorm jumps it', () => {
  const rows = [row('Alpha'), row('Ret', { retainer: true }), row('Snow', { snow: { active: true } }), row('Capped', { capped: true }), row('Echo')];
  const q = repQueue(rows, { email: KRISHA, covers: () => true, order: [], orderByRep: { [KRISHA]: ['Capped', 'Echo', 'Alpha', 'Ret', 'Snow'] } });
  assert.deepEqual(names(q), ['Snow', 'Capped', 'Echo', 'Alpha', 'Ret']);
});

test('capped clients no longer sink in the automatic order either', () => {
  const rows = [row('Zed'), row('Capped', { capped: true })];
  assert.deepEqual(names(sortClientRows(rows, [])), ['Capped', 'Zed']);
});

test('a new client (first two weeks) starts on top, in front of a dragged order it is not in yet, and can then be dragged anywhere', () => {
  const nc = { start: '2026-12-01', until: '2026-12-15' };
  const rows = [row('Alpha'), row('Ret', { retainer: true }), row('Snow', { snow: { active: true } }), row('New', { newClient: nc })];
  assert.deepEqual(names(sortClientRows(rows, [])), ['Snow', 'New', 'Ret', 'Alpha']);
  assert.deepEqual(names(sortClientRows(rows, ['Alpha', 'Ret'])), ['Snow', 'New', 'Alpha', 'Ret']);
  assert.deepEqual(names(sortClientRows(rows, ['Alpha', 'New', 'Ret'])), ['Snow', 'Alpha', 'New', 'Ret']);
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

// ─── Manager table: view-only sort on "All meetings", and saving that view as the call order ───
const totals = { Alpha: 2, Bravo: 0, Charlie: 2, Delta: 5, Echo: 0, Foxtrot: null };
const totalOf = r => totals[r.name];

test('All meetings sort: fewest first, most first, and off', () => {
  assert.deepEqual(names(sortByAllMeetings(ROWS, totalOf, 'asc')), ['Bravo', 'Echo', 'Foxtrot', 'Alpha', 'Charlie', 'Delta']);
  assert.deepEqual(names(sortByAllMeetings(ROWS, totalOf, 'desc')), ['Delta', 'Alpha', 'Charlie', 'Bravo', 'Echo', 'Foxtrot']);
  assert.deepEqual(names(sortByAllMeetings(ROWS, totalOf, '')), names(ROWS));
});

test('All meetings sort: ties keep the call order both ways, a missing number counts as 0, input is not changed', () => {
  const before = names(ROWS);
  const flipped = [...ROWS].reverse();
  assert.deepEqual(names(sortByAllMeetings(flipped, totalOf, 'asc')), ['Foxtrot', 'Echo', 'Bravo', 'Charlie', 'Alpha', 'Delta']);
  assert.deepEqual(names(sortByAllMeetings(flipped, totalOf, 'desc')), ['Delta', 'Charlie', 'Alpha', 'Foxtrot', 'Echo', 'Bravo']);
  assert.deepEqual(names(sortByAllMeetings(ROWS, () => 0, 'asc')), before);
  assert.deepEqual(names(sortByAllMeetings(ROWS, () => undefined, 'desc')), before);
  assert.deepEqual(names(sortByAllMeetings([], totalOf, 'asc')), []);
  assert.deepEqual(names(ROWS), before);
});

test('the header click cycle: call order, fewest first, most first, call order', () => {
  assert.equal(nextMeetingsSort(''), 'asc');
  assert.equal(nextMeetingsSort('asc'), 'desc');
  assert.equal(nextMeetingsSort('desc'), '');
  assert.equal(nextMeetingsSort(undefined), 'asc');
});

test('sorted view saved as the order: the queue is that order with the rules on top, same as dragging into it', () => {
  const rows = [row('Alpha'), row('Ret', { retainer: true }), row('Snow', { snow: { active: true } }), row('Capped', { capped: true }), row('Pin', { pinned: true }), row('Echo')];
  const t = { Alpha: 3, Ret: 4, Snow: 6, Capped: 0, Pin: 5, Echo: 1 };
  const current = sortClientRows(rows, []);
  const view = names(sortByAllMeetings(current, r => t[r.name], 'asc'));
  assert.deepEqual(view, ['Capped', 'Echo', 'Alpha', 'Ret', 'Pin', 'Snow']);
  // Saved as the dragged order: snowstorm first, the rest exactly as sorted.
  assert.deepEqual(names(sortClientRows(rows, view)), ['Snow', 'Capped', 'Echo', 'Alpha', 'Ret', 'Pin']);
  // With no rule in play the saved queue is the sorted view itself.
  const plain = sortClientRows(ROWS.filter(r => !r.retainer), []);
  const plainView = names(sortByAllMeetings(plain, totalOf, 'asc'));
  assert.deepEqual(names(sortClientRows(plain, plainView)), plainView);
  // One rep's queue: saved as that rep's own order, nobody else's queue moves.
  const mineNow = repQueue(ROWS, { email: KRISHA, covers, order: [], orderByRep: {} });
  const repView = names(sortByAllMeetings(mineNow, totalOf, 'desc'));
  assert.deepEqual(repView, ['Alpha', 'Charlie', 'Echo']);
  const orderByRep = { [KRISHA]: names(sortByAllMeetings(mineNow, totalOf, 'asc')) };
  assert.deepEqual(names(repQueue(ROWS, { email: KRISHA, covers, order: [], orderByRep })), ['Echo', 'Alpha', 'Charlie']);
  assert.deepEqual(names(repQueue(ROWS, { email: 'other@x.com', covers, order: [], orderByRep })), names(mineNow));
});

console.log(`\n${passed} passed${process.exitCode ? ', with failures' : ''}`);
