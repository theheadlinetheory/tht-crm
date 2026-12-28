import assert from 'node:assert/strict';
import { applyCallEvent, liveClaim } from '../js/callback-state.js';

const since = '2026-12-01T00:00:00Z';
const row = (id, at, more = {}) => ({ call_id: id, called_at: at, status: 'open', ...more });
const rows = [row(2, '2026-12-03T10:00:00Z'), row(1, '2026-12-02T10:00:00Z')];
const ids = r => r.map(x => x.call_id);

assert.deepEqual(ids(applyCallEvent(rows, { eventType: 'INSERT', new: row(3, '2026-12-04T10:00:00Z') }, since)), [3, 2, 1]);
const upd = applyCallEvent(rows, { eventType: 'UPDATE', new: row(1, '2026-12-02T10:00:00Z', { status: 'dismissed' }) }, since);
assert.deepEqual(ids(upd), [2, 1]);
assert.equal(upd[1].status, 'dismissed');
assert.deepEqual(ids(applyCallEvent(rows, { eventType: 'DELETE', old: { call_id: 2 } }, since)), [1]);
assert.deepEqual(ids(applyCallEvent(rows, { eventType: 'UPDATE', new: row(9, '2026-11-01T00:00:00Z') }, since)), [2, 1]);
assert.equal(applyCallEvent(rows, { eventType: 'UPDATE', new: {} }, since), rows);

const now = Date.parse('2026-12-05T12:00:00Z');
const held = { claimed_by: 'u1', claimed_by_name: 'Rep One', claimed_by_email: 'A@x.test', claim_expires_at: '2026-12-05T12:10:00Z' };
assert.equal(liveClaim([row(1, since)], now), null);
assert.equal(liveClaim([row(1, since, { ...held, claim_expires_at: '2026-12-05T11:59:00Z' })], now), null);
assert.equal(liveClaim([row(1, since, { ...held, status: 'called_back' })], now), null);
assert.deepEqual(liveClaim([row(1, since), row(2, since, held)], now), { id: 'u1', name: 'Rep One', email: 'a@x.test', until: Date.parse(held.claim_expires_at) });
console.log('callback-state: all passed');
