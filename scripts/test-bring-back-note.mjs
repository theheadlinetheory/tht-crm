// "Bring back" shows what the restore could not carry over (an appointment to book again). Runs the real
// bringBackDeal with stand-ins. Run: node scripts/test-bring-back-note.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { restoreOutcome } from '../js/archive-core.js';

const src = readFileSync(new URL('../js/passed-off.js', import.meta.url), 'utf8');
const from = src.indexOf('export async function bringBackDeal');
const body = src.slice(from, src.indexOf('\n}\n', from) + 3).replace(/^export /, '').replace(/await import\('\.\/(app|api)\.js[^']*'\)/g, '$1Module');

let answer;
const shown = [];
const api = { sbRestoreFromArchive: async () => restoreOutcome(answer), sbCreateActivity: async () => {}, sbCreateInteraction: async () => {}, initialSync: async () => {} };
const bringBack = new Function('getToday', 'prompt', 'alert', 'currentUser', 'appModule', 'apiModule', 'localStorage', 'state', 'CALLBACK_STAGE', 'str', 'clientById', 'clientByName',
  `${body}\nreturn bringBackDeal;`)(() => '2026-12-28', () => '2026-12-29', (m) => shown.push(m), null,
  { deletedDealIds: new Set() }, api, { setItem() {} }, { clients: [] }, 'Cold Call Callback', String, () => null, () => null);

answer = { ok: true, result: 'restored', appointments: { restored: 0, not_restored: [{ id: 'a' }] } };
assert.equal(await bringBack({ id: 'd', coldCall: true, client: 'C' }), true);
assert.equal(shown.length, 1);
assert.match(shown[0], /appointment could not be put back/);
answer = { ok: true, result: 'restored', appointments: { restored: 1, not_restored: [] } };
await bringBack({ id: 'd', coldCall: true, client: 'C' });
assert.equal(shown.length, 1, 'nothing to say, no message');
console.log('  ok  Bring back shows the restore message\n\n1 passed');
