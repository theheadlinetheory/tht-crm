#!/usr/bin/env node
// Unit tests for js/cold-call-assign.js — who calls which client, shared by Manager → SDR assignments and the rep
// picker on each "Clients this week" row. Import-free module, so node drives it directly.
// Run: node scripts/test-cold-call-assign.mjs
import assert from 'node:assert/strict';
import { normalizeAssignment, coversClient, repClientState, toggleChosenClient, toggleListValue, toChosenClients, switchMode, applyRepChange } from '../js/cold-call-assign.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};

const CLIENTS = [
  { name: 'Alpha', zone: 'Eastern' }, { name: 'Bravo', zone: 'Eastern' }, { name: 'Charlie', zone: 'Mountain' },
  { name: 'Delta', zone: 'Pacific' }, { name: 'Echo', zone: 'No time zone set' },
];
const covered = entry => CLIENTS.filter(c => coversClient(normalizeAssignment(entry), c)).map(c => c.name);
const ALPHA = CLIENTS[0], CHARLIE = CLIENTS[2];

test('no entry, a null entry and an unknown mode read as no clients; all clients only when the mode says so', () => {
  for (const e of [undefined, null, {}, { mode: 'everything' }]) {
    assert.deepEqual(normalizeAssignment(e), { mode: 'clients', zones: [], clients: [] });
    assert.deepEqual(covered(e), []);
  }
  for (const e of [{ mode: 'all' }, { mode: 'all', clients: ['Alpha'] }]) {
    assert.deepEqual(normalizeAssignment(e), { mode: 'all', zones: [], clients: [] });
    assert.equal(covered(e).length, CLIENTS.length);
  }
  assert.deepEqual(normalizeAssignment({ mode: 'clients', clients: 'oops' }), { mode: 'clients', zones: [], clients: [] });
});

test('coverage per mode', () => {
  assert.deepEqual(covered({ mode: 'all' }), ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']);
  assert.deepEqual(covered(undefined), []); // a new rep calls nobody
  assert.deepEqual(covered({ mode: 'zones', zones: ['Eastern', 'Pacific'] }), ['Alpha', 'Bravo', 'Delta']);
  assert.deepEqual(covered({ mode: 'clients', clients: ['Charlie', 'Gone Client'] }), ['Charlie']);
  assert.deepEqual(covered({ mode: 'clients', clients: [] }), []);
});

test('row state: only a rep on chosen clients can be ticked or unticked', () => {
  assert.deepEqual(repClientState(undefined, ALPHA), { assigned: false, editable: true, via: 'clients' });
  assert.deepEqual(repClientState({ mode: 'all' }, ALPHA), { assigned: true, editable: false, via: 'all' });
  assert.deepEqual(repClientState({ mode: 'zones', zones: ['Eastern'] }, ALPHA), { assigned: true, editable: false, via: 'zones' });
  assert.deepEqual(repClientState({ mode: 'zones', zones: ['Eastern'] }, CHARLIE), { assigned: false, editable: false, via: 'zones' });
  assert.deepEqual(repClientState({ mode: 'clients', clients: ['Alpha'] }, ALPHA), { assigned: true, editable: true, via: 'clients' });
  assert.deepEqual(repClientState({ mode: 'clients', clients: ['Alpha'] }, CHARLIE), { assigned: false, editable: true, via: 'clients' });
});

test('ticking adds the client once, unticking removes it, the rest of the list stays', () => {
  const e = { mode: 'clients', zones: ['Eastern'], clients: ['Alpha', 'Delta'] };
  assert.deepEqual(toggleChosenClient(e, 'Charlie', true), { mode: 'clients', zones: ['Eastern'], clients: ['Alpha', 'Delta', 'Charlie'] });
  assert.deepEqual(toggleChosenClient(e, 'Alpha', true).clients, ['Alpha', 'Delta']);
  assert.deepEqual(toggleChosenClient(e, 'Alpha', false).clients, ['Delta']);
  assert.deepEqual(toggleChosenClient(e, 'Nope', false).clients, ['Alpha', 'Delta']);
  assert.deepEqual(e.clients, ['Alpha', 'Delta']); // input untouched
});

test('a tick never changes a rule-based rep: not the mode, not who they call', () => {
  for (const e of [{ mode: 'all' }, { mode: 'zones', zones: ['Eastern'], clients: ['Delta'] }])
    for (const on of [true, false]) {
      const out = toggleChosenClient(e, 'Charlie', on);
      assert.deepEqual(out, normalizeAssignment(e));
      assert.deepEqual(covered(out), covered(e));
    }
});

test('moving a rep to chosen clients keeps exactly who they call now, whatever stale list was stored', () => {
  for (const e of [undefined, { mode: 'all', clients: ['Delta'] }, { mode: 'zones', zones: ['Eastern'], clients: ['Delta'] }, { mode: 'zones', zones: [] }]) {
    const out = toChosenClients(e, CLIENTS);
    assert.equal(out.mode, 'clients');
    assert.deepEqual(covered(out), covered(e));
  }
  // zones are remembered for a later switch back
  assert.deepEqual(toChosenClients({ mode: 'zones', zones: ['Eastern'] }, CLIENTS), { mode: 'clients', zones: ['Eastern'], clients: ['Alpha', 'Bravo'] });
  // already on chosen clients: nothing moves
  assert.deepEqual(toChosenClients({ mode: 'clients', clients: ['Delta'] }, CLIENTS), { mode: 'clients', zones: [], clients: ['Delta'] });
});

test('switch then tick: an all-clients rep unticked from one client keeps every other client', () => {
  const out = toggleChosenClient(toChosenClients({ mode: 'all' }, CLIENTS), 'Charlie', false);
  assert.deepEqual(covered(out), ['Alpha', 'Bravo', 'Delta', 'Echo']);
  const zoned = toggleChosenClient(toChosenClients({ mode: 'zones', zones: ['Eastern'] }, CLIENTS), 'Charlie', true);
  assert.deepEqual(covered(zoned), ['Alpha', 'Bravo', 'Charlie']);
});

test('the SDR assignments dropdown behaves as before (seeds an empty list from what they call now)', () => {
  assert.deepEqual(switchMode({ mode: 'all' }, 'clients', CLIENTS, 'No time zone set'), { mode: 'clients', zones: [], clients: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'] });
  assert.deepEqual(switchMode({ mode: 'all' }, 'zones', CLIENTS, 'No time zone set'), { mode: 'zones', zones: ['Eastern', 'Mountain', 'Pacific'], clients: [] });
  assert.deepEqual(switchMode({ mode: 'clients', clients: ['Delta'] }, 'zones', CLIENTS, 'No time zone set'), { mode: 'zones', zones: ['Pacific'], clients: ['Delta'] });
  assert.deepEqual(switchMode({ mode: 'zones', zones: ['Eastern'], clients: ['Delta'] }, 'clients', CLIENTS, 'No time zone set'), { mode: 'clients', zones: ['Eastern'], clients: ['Delta'] });
  assert.deepEqual(switchMode({ mode: 'clients', clients: ['Delta'] }, 'all', CLIENTS, 'No time zone set'), { mode: 'all', zones: [], clients: ['Delta'] });
});

test('the zone and client chips add and remove one value', () => {
  assert.deepEqual(toggleListValue({ mode: 'zones', zones: ['Eastern'] }, 'zones', 'Pacific', true).zones, ['Eastern', 'Pacific']);
  assert.deepEqual(toggleListValue({ mode: 'zones', zones: ['Eastern'] }, 'zones', 'Eastern', false).zones, []);
  assert.deepEqual(toggleListValue({ mode: 'clients', clients: ['Alpha'] }, 'clients', 'Alpha', true).clients, ['Alpha']);
});

test('a change replayed on a freshly read value keeps the other manager\'s edits', () => {
  const stamp = { by: 'Lars', at: '2026-12-01T00:00:00Z' };
  // Loaded when the page opened:
  const stale = { 'a@x.com': { mode: 'clients', clients: ['Alpha'] }, 'b@x.com': { mode: 'all' } };
  // Meanwhile someone else gave a@ Delta and moved b@ to Eastern:
  const latest = { 'a@x.com': { mode: 'clients', clients: ['Alpha', 'Delta'], by: 'Aidan' }, 'b@x.com': { mode: 'zones', zones: ['Eastern'], by: 'Aidan' } };
  const change = e => toggleChosenClient(e, 'Charlie', true);
  const out = applyRepChange(latest, 'A@X.com ', change, stamp);
  assert.deepEqual(out['a@x.com'], { mode: 'clients', zones: [], clients: ['Alpha', 'Delta', 'Charlie'], ...stamp });
  assert.equal(out['b@x.com'], latest['b@x.com']);
  assert.deepEqual(Object.keys(out), ['a@x.com', 'b@x.com']);
  // the stale copy would have dropped Delta and reverted b@
  assert.deepEqual(applyRepChange(stale, 'a@x.com', change, stamp)['a@x.com'].clients, ['Alpha', 'Charlie']);
});

test('a tick replayed after the rep was moved off chosen clients elsewhere changes nothing but the stamp', () => {
  const latest = { 'a@x.com': { mode: 'zones', zones: ['Eastern'], clients: ['Alpha'] } };
  const out = applyRepChange(latest, 'a@x.com', e => toggleChosenClient(e, 'Charlie', true), { by: 'Lars' });
  assert.deepEqual(out['a@x.com'], { mode: 'zones', zones: ['Eastern'], clients: ['Alpha'], by: 'Lars' });
});

test('applyRepChange survives a missing or broken stored value', () => {
  for (const bad of [null, undefined, [], 'x'])
    assert.deepEqual(applyRepChange(bad, 'a@x.com', e => toggleChosenClient(e, 'Alpha', true)), { 'a@x.com': { mode: 'clients', zones: [], clients: ['Alpha'] } });
});

console.log(`\n${passed} passed${process.exitCode ? ', with failures' : ''}`);
