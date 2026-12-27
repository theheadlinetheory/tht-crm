// The Won wizard's Retry after a colleague archived the deal as something else: the card is off the board, so the
// follow-ups need the copy the wizard holds. Runs the real deleteDeal with stand-ins. Run: node scripts/test-won-retry.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { archiveCard, knownVersion, requireArchived } from '../js/archive-core.js';

const src = readFileSync(new URL('../js/deals.js', import.meta.url), 'utf8');
const fn = src.slice(src.indexOf('export async function deleteDeal'), src.indexOf('export async function purgeDeal'))
  .replace(/^export /, '').replace(/import\('\.\/renewal-pipeline[^']*'\)/, 'loadRenewal()');

let answer;
const renewals = [], marks = [], added = [];
const state = { deals: [], activities: [] };
const deleteDeal = new Function('state', 'store', 'pendingWrites', 'deletedDealIds', 'localStorage', 'archiveDealNow',
  'recordWonOnTimeline', 'loadRenewal', 'requestTrackerRemoval', 'invokeEdgeFunction', 'render', 'archiveCard', 'knownVersion',
  `${fn}\nreturn deleteDeal;`)(
  state, { removeDeal() {}, removeActivitiesForDeal() {}, addDeal: (d) => added.push(d), set() {} }, { value: 0 }, new Set(),
  { setItem() {} }, async () => requireArchived(answer), (id, o) => marks.push(o.deal),
  async () => ({ createRenewalCard: async (d, name) => renewals.push([d.id, name]) }), () => {}, null, () => {}, archiveCard, knownVersion);

const card = { id: 'd1', pipeline: 'Acquisition', stage: 'Waiting for Payment/Contract', company: 'Co' };
const go = () => deleteDeal('d1', 'Closed Won', 'Client A', { deal: card });
const tick = () => new Promise((r) => setTimeout(r, 0));

answer = { ok: true, result: 'already_archived', same_status: false, archive_status: 'Deleted/Lost', requested_status: 'Closed Won' };
await assert.rejects(go(), (e) => e.result === 'archived_differently');
await tick();
assert.deepEqual([renewals.length, marks.length, added.length], [0, 0, 0], 'no follow-ups, and the card does not come back');

answer = { ok: true, result: 'already_archived', same_status: true };
await go();
await tick();
assert.deepEqual(renewals, [['d1', 'Client A']], 'once the archive says Closed Won the Renewal card is written');
assert.equal(marks[0].stage, card.stage, 'and the Won mark');

const wizard = readFileSync(new URL('../js/won-modal.js', import.meta.url), 'utf8');
assert.match(wizard, /deleteDeal\(_w\.deal\.id, 'Closed Won'.*deal: _w\.deal/, 'the wizard passes its copy');
assert.match(wizard, /archived_differently' \? '.*NOT written/, 'and says the follow-ups are missing');
console.log('  ok  Retry after a colleague archived the deal writes the follow-ups\n\n1 passed');
