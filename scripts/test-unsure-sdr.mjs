// node scripts/test-unsure-sdr.mjs — after an unclear send an SDR is told to ask an admin, never asked "send again?".
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { forwardWithRetry, sendOnce, createPassoffRunner, passoffCardStatus } from '../js/passoff-core.js';

const no = () => assert.fail('an SDR must not be asked');
const unsure = { ok: false, code: 'send_unsure', error: 'It may or may not have arrived.' };

const v = await forwardWithRetry(async () => unsure, {}, no, false);
assert.equal(v.kind, 'ask_admin');
assert.match(v.message, /Ask an admin/);
let asked = 0;
await forwardWithRetry(async () => unsure, {}, () => { asked++; return false; });
assert.equal(asked, 1, 'admin and employee are still asked');

await assert.rejects(sendOnce(async () => ({ error: 'already_sent' }), {}, { confirm: no, clientName: 'C', canResend: false }), /Ask an admin/);

// The old server answer: emailUnsure true for an SDR too.
const job = { ok: true, job: { status: 'needs_attention', steps: {} }, view: { text: 'Check before sending again.' }, emailUnsure: true };
for (const answer of [job, { ok: false, error: 'Unclear.', emailUnsure: true }]) {
  const out = await createPassoffRunner({ invoke: async () => answer, confirm: no, sleep: async () => {}, running: new Set(), canResend: () => false }).run('d1');
  assert.match(out.text, /Ask an admin/);
}
assert.equal(passoffCardStatus({ ...job, view: { text: 't', adminOnly: true } }).retry, false);
assert.equal(passoffCardStatus(job).retry, true);

const src = f => readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
assert.match(src('email.js'), /forwardWithRetry\([^;]*!isSdr\(\)\)/);
assert.match(src('email.js'), /canResend: \(\)=>!isSdr\(\)/);
assert.match(src('passoff.js'), /canResend: !isSdr\(\)/);
assert.match(src('blooio.js'), /code === 'send_unsure' && isSdr\(\)/);
console.log('unsure-sdr: all passed');
