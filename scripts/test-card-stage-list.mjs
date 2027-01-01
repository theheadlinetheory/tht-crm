// The stage list on an open card saves like a drag: only if the card is still on the board and in the stage shown.
// Loads the real deal-modal.js. Run: node scripts/test-card-stage-list.mjs
import assert from 'node:assert/strict';
import { fakeDb, app, notices } from './lib/browser-env.mjs';

const realTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, Math.min(ms || 0, 5), ...a);
const tick = (ms = 150) => new Promise(r => realTimeout(r, ms));

// One card on a fake server that honours every condition of an update.
let server, net, asked;
globalThis.confirm = () => { asked++; return false; };
const lost = { data: null, error: { message: 'Failed to fetch' } };
fakeDb(async q => {
  if (q.table !== 'deals') return { data: [], error: null };
  const step = net.shift() || 'ok';
  if (step === 'drop') return lost;
  let data;
  if (q.op === 'update') {
    const fits = q.filters.every(([, col, v]) => (server[col] ?? null) === v);
    if (fits) { Object.assign(server, q.values, { updated_at: 't' + ++server.writes }); data = [{ ...server }]; }
    else data = [];
  } else data = { ...server };
  return step === 'lose' ? lost : { data, error: null };
});

await app('app.js');
const { state } = await app('state.js');
const { updateDealField } = await app('deal-modal.js');
const { moveDeal } = await app('deals.js');
function reset(row = {}) {
  server = { id: 'd1', stage: 'A', lead_status: 'active', updated_at: 't0', writes: 0, ...row };
  net = []; asked = 0;
  const card = { id: 'd1', stage: 'A', company: 'Acme Test Co', pipeline: 'Acquisition', lastUpdated: 't0' };
  state.deals = [card]; state.selectedDeal = card; state.activities = [];
  const panel = document.getElementById('not-saved'); if (panel) panel.children.length = 0;
}
const shown = () => [state.deals[0].stage, state.selectedDeal.stage];

reset(); updateDealField('stage', 'B'); await tick();
assert.deepEqual([server.stage, ...shown(), notices()], ['B', 'B', 'B', []], 'a normal change is saved');

reset({ lead_status: 'archived' }); updateDealField('stage', 'B'); await tick();
assert.deepEqual([server.stage, server.writes, ...shown()], ['A', 0, 'A', 'A'], 'an archived card is not written to');
assert.match(notices()[0], /archived/);

reset({ stage: 'C', updated_at: 't9' }); updateDealField('stage', 'B'); await tick();
assert.deepEqual([server.stage, server.writes, ...shown()], ['C', 0, 'C', 'C'], 'a move somebody else made stays, and is shown');
assert.equal(notices().length, 1);
assert.equal(asked, 0, 'no question whose wrong answer overwrites their move');

reset({ updated_at: 't9' }); updateDealField('stage', 'B'); await tick();
assert.deepEqual([server.stage, ...shown(), notices()], ['B', 'B', 'B', []], 'another field changed meanwhile: the move still goes through');

reset(); net = ['lose']; updateDealField('stage', 'B'); await tick();
assert.deepEqual([server.stage, server.writes, ...shown(), notices()], ['B', 1, 'B', 'B', []], 'a lost answer is read back, not reported');

reset(); const drag = moveDeal('d1', 'B'); updateDealField('stage', 'C'); await drag; await tick();
assert.deepEqual([server.stage, ...shown(), notices()], ['C', 'C', 'C', []], 'a drag and a list change of one card are saved in order');

// The sync replaced the board's copy of the card while it is open: both copies end up right.
reset({ stage: 'C' }); state.deals = [{ ...state.selectedDeal }]; updateDealField('stage', 'B'); await tick();
assert.deepEqual(shown(), ['C', 'C']);

process.stdout.write('card-stage-list: all passed\n');
process.exit(0);
