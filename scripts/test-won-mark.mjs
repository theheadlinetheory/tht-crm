// Closing a deal Won writes "Qualified — Closed Won" after the archive succeeded, when the card has already left the
// board. Run: node scripts/test-won-mark.mjs
// removal-reason.js imports the DOM and the app, so its two functions are read from the file and run with stand-ins.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../js/removal-reason.js', import.meta.url), 'utf8');
const from = src.indexOf('export async function recordWonOnTimeline');
const stageAt = src.indexOf('export async function leadStage');
const body = src.slice(from, src.indexOf('\n}\n', stageAt) + 3).replace(/^export /gm, '');

const written = [];
const run = new Function('state', 'sbGetInteractions', 'sbCreateInteraction', 'DEMO_STAGES', 'DEMO_OUTCOME_PREFIX',
  'OUTCOME_PREFIX', 'HELD', 'HELD_MARKS', `${body}\nreturn recordWonOnTimeline;`);
const recordWonOnTimeline = run({ deals: [] }, async () => [], async (row) => written.push(row),
  new Set(['Demo Scheduled', 'Waiting for Payment/Contract']), 'Demo — ', 'Disco — ', 'held:', new Set());

await recordWonOnTimeline('d', { deal: { id: 'd', stage: 'Waiting for Payment/Contract' } });
assert.equal(written.length, 1, 'the card left the board, but the copy taken before says it was at a demo stage');
await recordWonOnTimeline('d', { deal: { id: 'd', stage: 'Follow-up' } });
assert.equal(written.length, 1, 'a card that was never at a demo gets no mark');

const deals = readFileSync(new URL('../js/deals.js', import.meta.url), 'utf8');
const fn = deals.slice(deals.indexOf('export async function deleteDeal'), deals.indexOf('export async function purgeDeal'));
assert.ok(fn.indexOf('const before=') > 0 && fn.indexOf('const before=') < fn.indexOf('store.removeDeal'), 'deleteDeal copies the card before taking it off the board');
assert.match(fn, /recordWonOnTimeline\(id, \{.*deal: before\}\)/, 'and hands that copy to the Won mark, after the archive');
console.log('  ok  the Won mark is written from the card as it was before archiving\n\n1 passed');
