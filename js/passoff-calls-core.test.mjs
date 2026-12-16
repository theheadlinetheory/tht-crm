// node --test js/passoff-calls-core.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { callRowLabel, callsToTranscribe, fmtCallLength, pickerTitle, transcribeRequest } from './passoff-calls-core.js';

const at = (d) => new Date(2026, 11, d, 12).toISOString(); // local noon, so the day reads the same in any timezone
const CALLS = [
  { key: 'jc:11', source: 'callback', at: at(16), seconds: 433, agent: 'Ioannis', recorded: true, hasTranscript: false },
  { key: 'jc:10', source: 'callback', at: at(12), seconds: 95, agent: 'Ioannis', inbound: true, recorded: true, hasTranscript: true },
  { key: 'sd:1', source: 'sales_dialer', at: at(9), seconds: 252, agent: 'Marcell C', booked: true, disposition: 'Appointment Booked', recorded: false, hasTranscript: false },
];

test('rows read like the calls box on the card', () => {
  assert.equal(fmtCallLength(433), '7m 13s');
  assert.equal(fmtCallLength(14), '14s');
  assert.equal(callRowLabel(CALLS[0]), 'Dec 16 · 7m 13s · Callback · Ioannis');
  assert.equal(callRowLabel(CALLS[1]), 'Dec 12 · 1m 35s · Lead called in · Ioannis');
  assert.equal(callRowLabel(CALLS[2]), 'Dec 9 · 4m 12s · Sales Dialer · Marcell C · Appointment Booked');
});

test('the title follows the ticks, oldest first', () => {
  assert.equal(pickerTitle(CALLS, CALLS.map(c => c.key)), 'Draft pass-off from 3 calls: Dec 9, Dec 12, Dec 16');
  assert.equal(pickerTitle(CALLS, ['jc:11']), 'Draft pass-off from 1 call: Dec 16');
  assert.equal(pickerTitle(CALLS, []), 'Draft pass-off from which calls?');
});

test('only ticked, recorded calls without a transcript are transcribed first', () => {
  assert.deepEqual(callsToTranscribe(CALLS, ['jc:11', 'jc:10', 'sd:1']).map(c => c.key), ['jc:11']);
  assert.deepEqual(callsToTranscribe(CALLS, ['jc:10']).map(c => c.key), []);
  assert.deepEqual(callsToTranscribe(CALLS, null).map(c => c.key), ['jc:11']);
});

test('each dialer has its own transcriber', () => {
  assert.deepEqual(transcribeRequest('sd:1'), { fn: 'cold-call-sync', body: { action: 'transcribe', call_id: 1 } });
  assert.deepEqual(transcribeRequest('jc:11'), { fn: 'deal-call-transcribe', body: { call_id: 11 } });
  assert.equal(transcribeRequest('zz:x'), null);
});
