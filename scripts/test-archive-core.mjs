// node scripts/test-archive-core.mjs — archive / restore decisions (js/archive-core.js).
// Bulk archive stored snapshots with no lead in them; Restore on one destroyed the lead (2026-12).
import assert from 'node:assert/strict';
import { parseSnapshot, snapshotHasLead, completeSnapshot } from '../js/archive-core.js';

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.error('FAIL  ' + name + '\n      ' + (e && e.stack || e)); process.exitCode = 1; }
}

const CARD = { id: 'd1', company: 'Acme HOA', contact: 'Pat', email: 'pat@acme.test', pipeline: 'Client', stage: 'Lightning' };

await test('parseSnapshot reads an object, a JSON string, and a double-encoded string', () => {
  assert.deepEqual(parseSnapshot(CARD), CARD);
  assert.deepEqual(parseSnapshot(JSON.stringify(CARD)), CARD);
  assert.deepEqual(parseSnapshot(JSON.stringify(JSON.stringify(CARD))), CARD);
});

await test('parseSnapshot never throws: junk, null, arrays and scalars are null', () => {
  for (const v of [null, undefined, '', 'not json', '[1,2]', [1, 2], 7, true, '"just a string"']) assert.equal(parseSnapshot(v), null, String(v));
});

await test('a snapshot with a card in it has a lead', () => {
  assert.equal(snapshotHasLead(CARD), true);
  assert.equal(snapshotHasLead(JSON.stringify({ ...CARD, archiveStatus: 'Closed Lost' })), true);
  assert.equal(snapshotHasLead({ id: 'd2', phone: '555-0100' }), true);
});

await test('the two broken shapes found in production have no lead', () => {
  // bulk archive: the card was read after it left memory
  assert.equal(snapshotHasLead(JSON.stringify({ archiveStatus: 'Deleted/Lost' })), false);
  // single archive of a card this tab never loaded
  assert.equal(snapshotHasLead(JSON.stringify({ pipeline: '', clientName: 'Some Client', archiveStatus: 'Meeting Booked' })), false);
  assert.equal(snapshotHasLead(null), false);
  assert.equal(snapshotHasLead('{}'), false);
  assert.equal(snapshotHasLead({ id: 'd3', company: '', contact: '  ', email: null }), false);
  assert.equal(snapshotHasLead({ company: 'No id' }), false);
});

await test('completeSnapshot: the database card plus the archive-only keys the caller gave', () => {
  const out = completeSnapshot(CARD, JSON.stringify({ pipeline: '', clientName: 'Some Client', archiveStatus: 'Meeting Booked' }));
  assert.equal(out.id, 'd1');
  assert.equal(out.company, 'Acme HOA');
  assert.equal(out.pipeline, 'Client', "an empty pipeline in the broken copy must not blank the card's");
  assert.equal(out.clientName, 'Some Client');
  assert.equal(out.archiveStatus, 'Meeting Booked');
  assert.equal(snapshotHasLead(out), true);
});

await test('completeSnapshot with nothing from the caller is just the card', () => {
  assert.deepEqual(completeSnapshot(CARD, null), CARD);
  assert.deepEqual(completeSnapshot(CARD, 'not json'), CARD);
});

console.log(`\n${passed} passed`);
