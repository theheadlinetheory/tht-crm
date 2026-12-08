#!/usr/bin/env node
// Unit tests for js/acq-metrics.js — Acquisition cold calling numbers (Cold Calling → Acquisition).
// Run: node scripts/test-acq-metrics.mjs
import assert from 'node:assert/strict';
import { ACQ_OUTCOME_LABELS, isConnect, acqLeaderboard, acqOutcomes, listFeedback } from '../js/acq-metrics.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};

const r = (agent, list, company, outcome) => ({ agent_email: agent, campaign_name: list, company, phone10: null, outcome, called_at: '2026-12-02T15:00:00Z', call_date: '2026-12-02' });
const I = 'contact@theheadlinetheory.com', B = 'b@x.com', L1 = 'Acquisition - DC Landscaping - List 1', L2 = 'Acquisition - Chicago - List 1';
const ROWS = [
  r(I, L1, 'Roche', 'no_answer'), r(I, L1, 'Roche', 'voicemail'), r(I, L1, 'Blue Sky', 'acq_gatekeeper'),
  r(I, L1, 'Benitez', 'acq_disco'), r(I, L1, 'Oaklawn', 'acq_dq_install'), r(I, L1, 'Heritage', 'acq_ni_other'),
  r(B, L2, 'A', 'no_answer'), r(B, L2, 'B', 'bad_number'), r(B, L2, 'C', 'acq_callback'), r(B, L2, 'D', 'acq_wrong_person'),
];
const NAMES = new Map([[I, 'Ioannis Serafeim']]);

test('labels cover every acquisition outcome', () => {
  for (const o of ['acq_demo', 'acq_disco', 'acq_callback', 'acq_not_now', 'acq_ni_enough_work', 'acq_ni_has_marketing', 'acq_ni_other',
    'acq_dq_residential', 'acq_dq_install', 'acq_dq_too_small', 'acq_dq_wrong_trade', 'acq_gatekeeper', 'acq_wrong_person', 'acq_dnc', 'acq_dm_spoke', 'acq_desk_dq',
    'no_answer', 'voicemail', 'bad_number', 'picked_up']) assert.ok(ACQ_OUTCOME_LABELS[o], o);
  assert.equal(ACQ_OUTCOME_LABELS.acq_disco, 'Disco booked');
});

test('connect = everything but no answer, voicemail, bad number', () => {
  assert.equal(isConnect('acq_gatekeeper'), true);
  assert.equal(isConnect('voicemail'), false);
  assert.equal(isConnect('bad_number'), false);
  assert.equal(isConnect('acq_desk_dq'), false);
});

test('DM conversations: each company once; gatekeeper, wrong person, do-not-call, desk DQ are not one', () => {
  const rows = [r(I, L1, 'Roche (1/2)', 'acq_dm_spoke'), r(I, L1, 'roche', 'acq_disco'), r(I, L1, 'X', 'acq_dnc'),
    r(I, L1, 'Y', 'acq_desk_dq'), r(I, L1, 'Z', 'picked_up'), r(I, L1, 'W', 'acq_dq_too_small')];
  assert.equal(acqLeaderboard(rows, NAMES)[0].dmConversations, 2);
});

test('leaderboard per caller, by dials; unknown login shows its email', () => {
  const [a, b] = acqLeaderboard(ROWS, NAMES);
  assert.deepEqual(a, { email: I, name: 'Ioannis Serafeim', dials: 6, connects: 4, connectRate: 4 / 6, gatekeepers: 1, dmConversations: 3, discos: 1, demos: 0, callbacks: 0 });
  assert.deepEqual(b, { email: B, name: B, dials: 4, connects: 2, connectRate: 0.5, gatekeepers: 0, dmConversations: 1, discos: 0, demos: 0, callbacks: 1 });
  assert.equal((a.connects + b.connects) / (a.dials + b.dials), 0.6);
});

test('outcomes: count and share, biggest first', () => {
  const o = acqOutcomes(ROWS);
  assert.deepEqual(o[0], { outcome: 'no_answer', label: 'No answer', count: 2, share: 0.2 });
  assert.equal(o.reduce((s, x) => s + x.count, 0), 10);
});

test('list feedback: shares of each list\'s dials', () => {
  const [l1, l2] = listFeedback(ROWS);
  assert.equal(l1.list, L1);
  assert.equal(l1.dials, 6);
  assert.equal(l1.companies, 5);
  assert.equal(l1.gatekeeper, 1 / 6);
  assert.equal(l1.dq.install, 1 / 6);
  assert.equal(l1.notInterested, 1 / 6);
  assert.equal(l1.warm, 1 / 6);
  assert.equal(l2.badNumber, 0.25);
  assert.equal(l2.wrongPerson, 0.25);
  assert.equal(l2.warm, 0.25);
});

test('list feedback: a desk DQ still counts under the reason the rep picked', () => {
  const [l] = listFeedback([
    { campaign_name: 'L', phone10: '1', outcome: 'acq_desk_dq', disposition: 'Install/hardscape/construction only' },
    { campaign_name: 'L', phone10: '2', outcome: 'acq_desk_dq', disposition: 'Desk DQ' },
  ]);
  assert.equal(l.deskDq, 1);
  assert.equal(l.dq.install, 0.5);
  assert.equal(l.dq.wrongTrade, 0);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
