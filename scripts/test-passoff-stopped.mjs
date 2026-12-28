// node scripts/test-passoff-stopped.mjs — a stopped pass-off shows on the board card, for admin and employee.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readStoppedPassoffs, noteStoppedPassoff, stoppedPassoffBadge } from '../js/passoff-core.js';

const reads = [];
const client = answer => ({ from: t => ({ select: c => ({ eq: (k, v) => { reads.push([t, c, k, v]); return Promise.resolve(answer); } }) }) });

const ids = await readStoppedPassoffs(client({ data: [{ deal_id: 'd1' }], error: null }), new Set());
assert.deepEqual(reads, [['passoff_jobs', 'deal_id', 'status', 'needs_attention']]);
assert.match(stoppedPassoffBadge(ids, 'd1', true), /PASS-OFF STOPPED/);
assert.equal(stoppedPassoffBadge(ids, 'd2', true), '');
assert.equal(stoppedPassoffBadge(ids, 'd1', false), '');

const known = new Set(['old']);
assert.equal((await readStoppedPassoffs(client({ error: { code: 'PGRST205' } }), known)).size, 0);
assert.equal(await readStoppedPassoffs(client({ error: { code: '500' } }), known), known);
assert.equal(await readStoppedPassoffs({ from: () => { throw new Error('offline'); } }, known), known);

noteStoppedPassoff(ids, 'd2', { job: { status: 'needs_attention' } });
noteStoppedPassoff(ids, 'd1', { job: { status: 'done' } });
assert.deepEqual([...ids], ['d2']);

// The board draws it from the set the sync fills.
const src = f => readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
assert.match(src('render.js'), /stoppedPassoffBadge\(state\.stoppedPassoffs, deal\.id, isAdmin\(\)\|\|\(isEmployee\(\)&&!isSdr\(\)\)\)/);
assert.match(src('api.js'), /state\.stoppedPassoffs = stoppedPassoffs;/);
console.log('passoff-stopped: all passed');
