import assert from 'node:assert/strict';
import { requireRows, checked, optimistic, moveCard, ExpiringSet, NotSavedError } from '../js/write-safety.js';

assert.deepEqual(requireRows({ data: [{ id: 1 }] }), [{ id: 1 }]);
assert.throws(() => requireRows({ data: [] }), NotSavedError);
assert.throws(() => requireRows({ data: [{ id: 1 }] }, 2), NotSavedError);
assert.throws(() => requireRows({ error: new Error('nope') }), /nope/);

const q = result => ({ select: async () => result });
assert.equal((await checked(q({ data: [{}] }))).error, undefined);
assert.ok((await checked(q({ data: [] }))).error instanceof NotSavedError);

let v = 'old', told = 0;
const run = write => optimistic({ apply: () => { v = 'new'; }, write, rollback: () => { v = 'old'; }, onFail: () => told++ });
assert.equal(await run(async () => {}), true);
assert.deepEqual([v, told], ['new', 0]);
assert.equal(await run(async () => { throw new Error('offline'); }), false);
assert.deepEqual([v, told], ['old', 1]);
assert.equal(await run(async () => requireRows({ data: [] })), false); // zero rows
assert.deepEqual([v, told], ['old', 2]);

const move = (updated, row) => moveCard({ id: 1, from: 'A', to: 'B', update: async () => updated, read: async () => row });
assert.deepEqual(await move('t1', null), { updatedAt: 't1' });
assert.deepEqual(await move(null, { stage: 'B', updatedAt: 't2', live: true }), { updatedAt: 't2', elsewhere: true });
await assert.rejects(move(null, { stage: 'C', live: true }), e => e.stage === 'C' && /already moved/.test(e.message)); // conflict
await assert.rejects(move(null, { stage: 'A', live: false }), /archived/);
await assert.rejects(move(null, null), /no longer there/);

let t = 0;
const s = new ExpiringSet(100, () => t);
s.add('a'); t = 50; s.add('b');
assert.ok(s.has('a') && s.size === 2);
t = 120;
assert.ok(!s.has('a') && s.has('b'));
assert.deepEqual([...s], ['b']);
t = 500;
assert.equal(s.size, 0);
console.log('write-safety: all passed');
