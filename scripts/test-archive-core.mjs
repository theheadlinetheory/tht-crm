// node scripts/test-archive-core.mjs — archive / restore decisions (js/archive-core.js).
// Bulk archive stored snapshots with no lead in them; Restore on one destroyed the lead (2026-12).
import assert from 'node:assert/strict';
import {
  parseSnapshot, snapshotHasLead, completeSnapshot, snapshotToCard, legacyArchiveArgs,
  archiveOutcome, requireArchived, bulkArchiveOutcome, restoreOutcome, requireRestored, restoreClears, archiveCard,
  archiveWithVersion, knownVersion, deliveredOn,
} from '../js/archive-core.js';
import { indexWonCards, buildAcquisitionCard } from '../js/client-acquisition.js';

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

// ── Readers accept both stored shapes ──

// What archive_deal stores: the deals row with its column names, plus the archive-only keys.
const SERVER_SNAPSHOT = {
  id: 'd9', company: 'Birch Dental', contact: 'Sam', email: 'sam@birch.test', phone: '555-0101',
  mobile_phone: '555-0102', linkedin_url: 'https://linkedin.test/in/sam', contact2: 'Lee', phone2: '555-0103',
  sl_lead_id: '42', reply_snippet: 'yes please', created_at: '2026-11-02T10:00:00+00:00', updated_at: '2026-12-01T09:00:00+00:00',
  pipeline: 'Acquisition', stage: 'Demo Scheduled', invoice_id: 'in_1', website: null,
  archiveStatus: 'Closed Won', clientName: 'Birch Dental Group',
};
// What the browser used to store: its own camelCase copy, as a JSON string.
const LEGACY_SNAPSHOT = JSON.stringify({
  id: 'd8', company: 'Oak HOA', contact: 'Kim', email: 'kim@oak.test', phone: '555-0201', mobilePhone: '555-0202',
  linkedinUrl: 'https://linkedin.test/in/kim', slLeadId: '7', reply_snippet: 'call me', createdDate: '2026-10-01',
  pipeline: 'Acquisition', stage: 'Follow-up', archiveStatus: 'Closed Won', clientName: 'Oak HOA Mgmt',
});

await test('snapshotToCard: a server snapshot gains the camelCase names the app reads, and loses nothing', () => {
  const c = snapshotToCard(SERVER_SNAPSHOT);
  assert.equal(c.mobilePhone, '555-0102');
  assert.equal(c.linkedinUrl, 'https://linkedin.test/in/sam');
  assert.equal(c.slLeadId, '42');
  assert.equal(c.createdDate, '2026-11-02T10:00:00+00:00');
  assert.equal(c.lastUpdated, '2026-12-01T09:00:00+00:00');
  assert.equal(c.invoiceId, 'in_1');
  // the fields the app reads by column name are still there
  assert.equal(c.reply_snippet, 'yes please');
  assert.equal(c.mobile_phone, '555-0102');
  assert.equal(c.clientName, 'Birch Dental Group');
  for (const k of Object.keys(SERVER_SNAPSHOT)) assert.ok(k in c, k);
});

await test('snapshotToCard: a legacy string snapshot keeps every key and value it had', () => {
  const c = snapshotToCard(LEGACY_SNAPSHOT);
  for (const [k, v] of Object.entries(JSON.parse(LEGACY_SNAPSHOT))) assert.equal(c[k], v, k);
  assert.equal(c.mobilePhone, '555-0202');
  assert.equal(snapshotToCard(JSON.stringify(LEGACY_SNAPSHOT)).mobilePhone, '555-0202', 'double-encoded too');
  assert.equal(snapshotToCard('nope'), null);
  assert.equal(snapshotToCard(null), null);
});

await test('snapshotToCard never overwrites a key the snapshot already has', () => {
  const c = snapshotToCard({ id: 'x', mobile_phone: 'col', mobilePhone: 'app' });
  assert.equal(c.mobilePhone, 'app');
  assert.equal(c.mobile_phone, 'col');
});

await test('the won-card index reads both shapes (object with column names, legacy string)', () => {
  const idx = indexWonCards([
    { id: 'd9', original_data: SERVER_SNAPSHOT },
    { id: 'd8', original_data: LEGACY_SNAPSHOT },
    { id: 'bad', original_data: 'not json' },
    { id: 'empty', original_data: null },
  ]);
  const birch = idx.get('birch dental group') || [...idx.values()].find((d) => d.id === 'd9');
  const oak = [...idx.values()].find((d) => d.id === 'd8');
  assert.ok(birch && oak, 'both cards indexed');
  const a = buildAcquisitionCard(birch), b = buildAcquisitionCard(oak);
  assert.equal(JSON.stringify(a).includes('555-0102'), true, 'mobile from a server snapshot (mobile_phone)');
  assert.equal(a.linkedinUrl, 'https://linkedin.test/in/sam');
  assert.equal(JSON.stringify(a).includes('555-0103'), true, 'second contact phone');
  assert.equal(JSON.stringify(b).includes('555-0202'), true, 'mobile from a legacy snapshot (mobilePhone)');
  assert.equal(b.linkedinUrl, 'https://linkedin.test/in/kim');
});

await test('legacyArchiveArgs: the old JSON argument yields the status and client name only', () => {
  assert.deepEqual(legacyArchiveArgs(JSON.stringify({ ...CARD, archiveStatus: 'Client Offboarded', clientName: 'Lightning' })), { status: 'Client Offboarded', clientName: 'Lightning' });
  assert.deepEqual(legacyArchiveArgs(JSON.stringify(CARD)), { status: 'Deleted/Lost', clientName: null });
  assert.deepEqual(legacyArchiveArgs('junk'), { status: 'Deleted/Lost', clientName: null });
  assert.deepEqual(legacyArchiveArgs(undefined), { status: 'Deleted/Lost', clientName: null });
});

// ── What the server said → did it happen ──

await test('archive: archived and already_archived both mean done', () => {
  assert.deepEqual(archiveOutcome({ ok: true, result: 'archived', deal_id: 'd1' }), { ok: true, already: false, result: 'archived', message: '' });
  assert.deepEqual(archiveOutcome({ ok: true, result: 'already_archived', deal_id: 'd1' }), { ok: true, already: true, result: 'already_archived', message: '' });
  assert.equal(requireArchived({ ok: true, result: 'archived' }).ok, true);
});

await test('archive: every refusal is a failure with words a person can read', () => {
  for (const [res, re] of [
    [{ ok: false, result: 'not_found' }, /no longer exists/],
    [{ ok: false, result: 'conflict' }, /changed this card/],
    [{ ok: false, result: 'forbidden' }, /cannot archive/],
    [{ ok: false, result: 'bad_request', message: 'p_deal_id is required' }, /p_deal_id is required/],
    [{ ok: false, result: 'error', message: 'boom' }, /boom/],
  ]) {
    const out = archiveOutcome(res);
    assert.equal(out.ok, false);
    assert.match(out.message, re);
    assert.throws(() => requireArchived(res), (e) => e.archiveFailed === true && e.result === res.result && re.test(e.message));
  }
});

await test('archive: no answer, a malformed answer, or ok:true with a strange result is never success', () => {
  for (const res of [null, undefined, '', 'archived', 42, {}, { ok: true }, { ok: true, result: 'not_found' }, { result: 'archived' }, { ok: 'true', result: 'archived' }]) {
    assert.equal(archiveOutcome(res).ok, false, JSON.stringify(res));
    assert.throws(() => requireArchived(res));
  }
});

await test('bulk archive: each id gets its own answer; failures are named', () => {
  const res = { ok: false, counts: { archived: 2, not_found: 1 }, results: [
    { ok: true, result: 'archived', deal_id: 'a' },
    { ok: true, result: 'already_archived', deal_id: 'b' },
    { ok: false, result: 'not_found', deal_id: 'c' },
  ] };
  const out = bulkArchiveOutcome(res, ['a', 'b', 'c']);
  assert.equal(out.ok, false);
  assert.deepEqual(out.archivedIds, ['a', 'b']);
  assert.deepEqual(out.failed.map((f) => f.id), ['c']);
  assert.match(out.message, /^1 of 3 leads could not be archived/);
});

await test('bulk archive: an id the server did not answer for is NOT archived', () => {
  const out = bulkArchiveOutcome({ ok: true, results: [{ ok: true, result: 'archived', deal_id: 'a' }] }, ['a', 'b']);
  assert.deepEqual(out.archivedIds, ['a']);
  assert.deepEqual(out.failed.map((f) => f.id), ['b']);
  assert.equal(out.ok, false);
});

await test('bulk archive: a refusal of the whole call fails every id with its reason', () => {
  const out = bulkArchiveOutcome({ ok: false, result: 'forbidden', results: [], counts: {} }, [1, 2]);
  assert.deepEqual(out.archivedIds, []);
  assert.equal(out.failed.length, 2);
  assert.match(out.failed[0].message, /cannot archive/);
  assert.equal(bulkArchiveOutcome(null, ['x']).ok, false);
  assert.equal(bulkArchiveOutcome(undefined, ['x']).archivedIds.length, 0);
});

await test('bulk archive: all done → ok, ids compared as strings, duplicates counted once', () => {
  const out = bulkArchiveOutcome({ ok: true, results: [{ ok: true, result: 'archived', deal_id: 7 }] }, ['7', 7]);
  assert.equal(out.ok, true);
  assert.deepEqual(out.archivedIds, ['7']);
  assert.equal(out.message, '');
  assert.equal(bulkArchiveOutcome({ ok: true, results: [] }, []).ok, true);
});

await test('restore: restored and already_live both mean the card is back', () => {
  assert.equal(restoreOutcome({ ok: true, result: 'restored', source: 'row', stage: 'Follow-up', pipeline: 'Acquisition' }).ok, true);
  const again = restoreOutcome({ ok: true, result: 'already_live' });
  assert.equal(again.ok, true);
  assert.equal(again.already, true);
  assert.equal(requireRestored({ ok: true, result: 'restored' }).ok, true);
});

await test('restore from the archived copy says where the card was, when it lands somewhere else', () => {
  const out = restoreOutcome({ ok: true, result: 'restored', source: 'snapshot', stage: 'Initial Response', snapshot_stage: 'Demo Scheduled' });
  assert.match(out.note, /Demo Scheduled/);
  assert.match(out.note, /Initial Response/);
  assert.equal(restoreOutcome({ ok: true, result: 'restored', source: 'snapshot', stage: 'Initial Response', snapshot_stage: 'Initial Response' }).note, '');
  assert.equal(restoreOutcome({ ok: true, result: 'restored', source: 'row', stage: 'Follow-up' }).note, '');
});

await test('restore: a conflict names the live card and says the archive was left alone', () => {
  const res = { ok: false, result: 'conflict', existing_deal_id: 'live-77', constraint: 'deals_live_acquisition_email_uniq' };
  const out = restoreOutcome(res);
  assert.equal(out.ok, false);
  assert.match(out.message, /live-77/);
  assert.match(out.message, /left as it is/);
  assert.throws(() => requireRestored(res), (e) => e.restoreFailed === true && e.result === 'conflict');
  assert.match(restoreOutcome({ ok: false, result: 'conflict', existing_deal_id: null }).message, /another live card/);
  assert.match(restoreOutcome({ ok: false, result: 'conflict', existing_deal_id: null, constraint: 'deals_live_cold_call_phone_uniq' }).message, /already has a live cold-call card with this number.*archived copy was left/);
});

await test('restore: every other refusal is a failure with a reason', () => {
  for (const [res, re] of [
    [{ ok: false, result: 'not_found' }, /no longer exists/],
    [{ ok: false, result: 'forbidden' }, /cannot restore/],
    [{ ok: false, result: 'empty_snapshot' }, /no card data/],
    [{ ok: false, result: 'error', message: 'value too long' }, /value too long/],
    [null, /no answer/],
    [{ ok: true, result: 'conflict' }, /another live card/],
  ]) {
    assert.equal(restoreOutcome(res).ok, false);
    assert.match(restoreOutcome(res).message, re);
    assert.throws(() => requireRestored(res));
  }
});

// ── Where a restored card lands ──


await test('restore only clears the delivery stamps: the server picks the column from the deal row', () => {
  assert.deepEqual(restoreClears(), { forwarded_at: null, pushed_to_tracker: null, pushed_to_client_sheet: null });
});

await test('restore says where a card was when the server moved it, and when the appointment did not come back', () => {
  const moved = restoreOutcome({ ok: true, result: 'restored', source: 'row', moved: true, stage_was: 'Gone Co', stage: 'Client Not Distributed' });
  assert.match(moved.note, /was in "Gone Co".*back in "Client Not Distributed"/);
  assert.match(restoreOutcome({ ok: true, result: 'restored', source: 'row', moved: false, stage: 'A', appointments: { restored: 0, not_restored: [{ id: 'x' }] } }).note, /appointment could not be put back/);
  assert.equal(restoreOutcome({ ok: true, result: 'restored', source: 'row', moved: false, stage: 'A', appointments: { restored: 1, not_restored: [] } }).note, '');
});

const DIFFERENT = { ok: true, result: 'already_archived', same_status: false, archive_status: 'Deleted/Lost', requested_status: 'Closed Won', archived_by: 'a@x.test', deal_id: 'b' };

await test('archive: already archived as something else is not done, and the follow-ups do not run', async () => {
  const out = archiveOutcome(DIFFERENT);
  assert.equal(out.ok, false);
  assert.equal(out.result, 'archived_differently');
  assert.match(out.message, /Deleted\/Lost.*a@x\.test.*Closed Won/);
  let ran = false;
  await assert.rejects(archiveCard({ takeOffBoard() {}, archive: async () => requireArchived(DIFFERENT), putBack() {}, afterArchived() { ran = true; } }),
    (e) => e.result === 'archived_differently');
  assert.equal(ran, false);
  assert.equal(archiveOutcome({ ...DIFFERENT, same_status: true }).ok, true, 'a retry of the same request is done');
});

await test('bulk archive: a lead archived as something else is neither put back nor counted as archived', () => {
  const out = bulkArchiveOutcome({ ok: true, results: [{ ok: true, result: 'archived', deal_id: 'a' }, DIFFERENT] }, ['a', 'b']);
  assert.deepEqual(out.archivedIds, ['a']);
  assert.deepEqual(out.failed, []);
  assert.deepEqual(out.otherwise.map((o) => o.id), ['b']);
  assert.equal(out.ok, true);
  assert.match(out.message, /1 of 2 leads was already archived as something else/);
});

await test('a conflict asks the person; only a yes archives over the newer edit', async () => {
  const sent = [];
  const call = async (expected) => { sent.push(expected); return expected ? { ok: false, result: 'conflict' } : { ok: true, result: 'archived' }; };
  assert.equal((await archiveWithVersion(call, 'v1', () => false)).result, 'conflict');
  assert.deepEqual(sent, ['v1']);
  assert.equal((await archiveWithVersion(call, 'v1', () => true)).result, 'archived');
  assert.deepEqual(sent, ['v1', 'v1', null]);
  await archiveWithVersion(call, null, () => { throw new Error('not asked'); });
  assert.equal(sent.at(-1), null);
});

await test('only a database timestamp is a version; a locally written date is not', () => {
  assert.equal(knownVersion('2026-12-28T10:11:12.123456+00:00'), '2026-12-28T10:11:12.123456+00:00');
  for (const v of ['2026-12-28', '', null, undefined]) assert.equal(knownVersion(v), null);
});

await test('a delivered lead is recognised from either snapshot shape', () => {
  assert.equal(deliveredOn({ forwarded_at: '2026-11-02T00:00:00Z' }), '2026-11-02T00:00:00Z');
  assert.equal(deliveredOn(JSON.stringify({ pushedToClientSheet: '2026-10-01' })), '2026-10-01');
  assert.equal(deliveredOn({ company: 'x', forwarded_at: null }), '');
  assert.equal(deliveredOn(null), '');
});

// ── The order of an archive, and what a caller sees ──

function parts(archive) {
  const log = [];
  return {
    log,
    run: () => archiveCard({
      takeOffBoard: () => log.push('off'),
      archive: async () => { log.push('call'); return archive(); },
      putBack: (e) => log.push('back:' + e.message),
      afterArchived: (out) => log.push('after:' + out.result),
    }),
  };
}

await test('archive that happens: card off, one call, follow-ups after, nothing put back', async () => {
  const p = parts(() => requireArchived({ ok: true, result: 'archived' }));
  const out = await p.run();
  assert.equal(out.ok, true);
  assert.deepEqual(p.log, ['off', 'call', 'after:archived']);
});

await test('already archived (a colleague, or a retry) still counts as done and runs the follow-ups', async () => {
  const p = parts(() => requireArchived({ ok: true, result: 'already_archived' }));
  assert.equal((await p.run()).already, true);
  assert.deepEqual(p.log, ['off', 'call', 'after:already_archived']);
});

await test('archive refused: the card goes back, NO follow-up runs, and the caller gets a rejection', async () => {
  const p = parts(() => requireArchived({ ok: false, result: 'not_found' }));
  await assert.rejects(p.run(), (e) => e.archiveFailed === true);
  assert.equal(p.log.length, 3);
  assert.deepEqual(p.log.slice(0, 2), ['off', 'call']);
  assert.match(p.log[2], /^back:/);
});

await test('the call itself fails (network): same — card back, no follow-up, rejection passed on', async () => {
  const p = parts(() => { throw new Error('Failed to fetch'); });
  await assert.rejects(p.run(), /Failed to fetch/);
  assert.deepEqual(p.log, ['off', 'call', 'back:Failed to fetch']);
});

await test('a flow that archives as its last step reports success only when the archive happened', async () => {
  // The shape of pass-off, the Won wizard, not-a-lead and remove-booking: do the work, archive, then say "done".
  const flow = async (archive) => {
    const said = [];
    try { await archiveCard({ takeOffBoard() {}, archive, putBack() {}, afterArchived() {} }); said.push('success'); }
    catch (e) { said.push('failed: ' + e.message); }
    return said;
  };
  assert.deepEqual(await flow(async () => requireArchived({ ok: true, result: 'archived' })), ['success']);
  assert.deepEqual(await flow(async () => requireArchived({ ok: false, result: 'forbidden' })), ['failed: your login cannot archive leads']);
  assert.deepEqual(await flow(async () => requireArchived(null)), ['failed: the server gave no answer']);
});

console.log(`\n${passed} passed`);
