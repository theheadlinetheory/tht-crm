// Card moves with a bad connection, and two moves of one card. Loads the real deals.js.
import assert from 'node:assert/strict';
import { fakeDb, app, notices, place } from './lib/browser-env.mjs';

const realTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, Math.min(ms || 0, 5), ...a); // no real waiting
const tick = (ms = 30) => new Promise(r => realTimeout(r, ms));

// One card on a fake server. `net` says what happens to the next requests: 'ok', 'drop' (never arrives),
// 'lose' (arrives, the answer is lost), or a promise to wait for first.
let server, net;
const lost = { data: null, error: { message: 'Failed to fetch' } };
const db = fakeDb(async q => {
  if (q.table !== 'deals') return { data: q.op === 'insert' ? { id: 1 } : [{ id: 1 }], error: null };
  const step = net.shift() || 'ok';
  if (step.then) await step;
  if (step === 'drop') return lost;
  let data;
  if (q.op === 'update') {
    const from = q.filters.find(f => f[1] === 'stage')[2];
    if (server.stage === from) { server.stage = q.values.stage; data = [{ updated_at: 't' + ++server.writes }]; }
    else data = [];
  } else data = { stage: server.stage, updated_at: 't', lead_status: 'active' };
  return step === 'lose' ? lost : { data, error: null };
});

await app('app.js'); // the app's own entry point, so its modules load in their real order
const { state } = await app('state.js');
const { moveDeal } = await app('deals.js');
const card = () => state.deals[0];
function reset(stage, extra = {}) {
  server = { stage, writes: 0 };
  net = [];
  state.deals = [{ id: 'd1', stage, company: 'Acme Test Co', contact: 'Pat Example', pipeline: 'Acquisition', ...extra }];
  state.activities = [];
  const panel = document.getElementById('not-saved');
  if (panel) panel.children.length = 0;
}

// The request never leaves: sent again.
reset('A'); net = ['drop'];
await moveDeal('d1', 'B');
assert.deepEqual([server.stage, card().stage, notices()], ['B', 'B', []]);

// It lands and the answer is lost: read back, not reported, not sent twice.
reset('A'); net = ['lose'];
await moveDeal('d1', 'B');
assert.deepEqual([server.stage, card().stage, server.writes, notices()], ['B', 'B', 1, []]);

// Answer lost and the read fails a few times before the connection is back.
reset('A'); net = ['lose', 'drop', 'drop'];
await moveDeal('d1', 'B');
assert.deepEqual([server.stage, card().stage, notices()], ['B', 'B', []]);

// Both sends fail: put back and reported.
reset('A'); net = ['drop', 'ok', 'drop'];
await moveDeal('d1', 'B');
assert.deepEqual([server.stage, card().stage, notices().length], ['A', 'A', 1]);

// The connection never comes back: says it could not check.
reset('A'); net = Array(20).fill('drop');
await moveDeal('d1', 'B');
assert.match(notices()[0], /could not check/);

// The no-show steps run once after a lost answer, and a repeat of the move adds nothing.
reset('A'); net = ['lose'];
await moveDeal('d1', 'No Show'); await tick();
const steps = state.activities.length;
assert.ok(steps > 0, 'no-show steps added');
card().stage = 'A'; // a second tab that still shows the old column
await moveDeal('d1', 'No Show'); await tick();
assert.equal(state.activities.length, steps);

// Two quick moves on a slow link: saved in order, no false "someone else moved it".
reset('A');
let release; net = [new Promise(r => { release = r; })];
const first = moveDeal('d1', 'B');
await tick(10);
const second = moveDeal('d1', 'C');
await tick(10);
assert.equal(card().stage, 'C');
release();
await Promise.all([first, second]);
assert.deepEqual([server.stage, card().stage, notices()], ['C', 'C', []]);

// The first of two fails: the second starts from where the card really is.
reset('A');
net = ['drop', 'ok', 'drop'];
await Promise.all([moveDeal('d1', 'B'), moveDeal('d1', 'C')]);
assert.deepEqual([server.stage, card().stage], ['C', 'C']);

process.stdout.write('card-move: all passed\n');
process.exit(0);
