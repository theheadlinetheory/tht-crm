// Opening a card with an unread reply clears the flag, which moves updated_at. The tab must take that new version,
// or archiving the card says "This card was changed" about its own write. Run: node scripts/test-open-card-version.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { writeKeepingVersion } from '../js/archive-core.js';

let row, held, plain;
const run = () => writeKeepingVersion({
  seen: held,
  writeIfUnchanged: async (seen) => (row === seen ? (row = 'v2') : null),
  write: async () => { plain++; row = 'v3'; },
  saw: (v) => { held = v; },
});

[row, held, plain] = ['v1', 'v1', 0];
await run();
assert.deepEqual([held, plain], ['v2', 0], 'own write only: the tab holds the new version');

[row, held, plain] = ['theirs', 'v1', 0];
await run();
assert.deepEqual([held, plain], ['v1', 1], 'a colleague changed it first: flag still cleared, old version kept so archive asks');

[row, held, plain] = ['v1', null, 0];
await run();
assert.deepEqual([held, plain], [null, 1], 'no version held: plain write');

const modal = readFileSync(new URL('../js/deal-modal.js', import.meta.url), 'utf8');
const open = modal.slice(modal.indexOf('export function openDeal'), modal.indexOf('export function closeDealModal'));
assert.match(open, /writeKeepingVersion\(\{[\s\S]*casUpdateRow[\s\S]*sawVersion\(String\(id\), v\)/, 'openDeal clears the flags this way');
console.log('  ok  opening an unread card keeps its version\n\n1 passed');
