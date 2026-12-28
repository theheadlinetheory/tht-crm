// An activity save that succeeds on a later try leaves no "Not saved" notice. Loads the real activities.js.
import assert from 'node:assert/strict';
import { fakeDb, app, notices } from './lib/browser-env.mjs';

const realTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, Math.min(ms || 0, 2), ...a);
const settle = () => new Promise(r => realTimeout(r, 200));
const lost = { data: null, error: { message: 'Failed to fetch' } };
let plan = [], onServer = true, tries = 0;
fakeDb(q => {
  if (q.table !== 'activities') return { data: [], error: null };
  tries++;
  const step = plan.shift() || 'ok';
  if (step === 'drop') return lost;
  let data = [{ id: 'a1' }];
  if (q.op === 'delete') { data = onServer ? data : []; onServer = false; }
  return step === 'lose' ? lost : { data, error: null };
});
await app('app.js');
const { state } = await app('state.js');
await app('activities.js');
function reset(p) {
  plan = p; onServer = true; tries = 0;
  state.activities = [{ id: 'a1', dealId: 'd1', done: false, subject: 's' }];
  const panel = document.getElementById('not-saved');
  if (panel) panel.children.length = 0;
}

// Ticking: two requests fail, the third lands.
reset(['drop', 'drop']);
await globalThis.toggleActivity('a1'); await settle();
assert.deepEqual([state.activities[0].done, notices()], [true, []]);

// Deleting: it lands, then two answers are lost.
reset(['lose', 'lose']);
await globalThis.deleteActivity('a1'); await settle();
assert.deepEqual([state.activities.length, notices()], [0, []]);

// Every try fails: one notice, and the tick is undone.
reset(Array(10).fill('drop'));
await globalThis.toggleActivity('a1'); await settle();
assert.deepEqual([state.activities[0].done, notices().length, tries], [false, 1, 4]);

// Creating: the first tries fail, a later one lands.
reset(['drop', 'drop', 'drop', 'drop', 'drop']);
globalThis.addActivity('d1', { type: 'Call', subject: 'new' }); await settle();
assert.deepEqual(notices(), []);
assert.ok(tries > 5);

process.stdout.write('activity-save: all passed\n');
process.exit(0);
