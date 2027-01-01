// Staff settings: the form's rules, the fallback when a setting cannot be read, and who is copied on a client's email.
// Run: node scripts/test-staff.mjs
import assert from 'node:assert/strict';
import { STAFF_KINDS, staffProblem, staffText, staffFromText, readStaff, leadMailCcs } from '../js/staff.js';

assert.equal(Object.keys(STAFF_KINDS).length, 18);
const round = (key, v) => { assert.deepEqual(staffFromText(key, staffText(key, v)), v, key); assert.equal(staffProblem(key, v), '', key); };
round('staff_owner', { name: 'Test Owner', email: 'owner@tht.test' });
round('staff_checkin_guest', 'guest@tht.test');
round('staff_invoice_cc', ['a@tht.test', 'b@tht.test']);
round('staff_signing_names', { 'a@tht.test': 'Sam' });
round('staff_slack_payments', 'C0PAYMENTS');
round('staff_slack_pipeline_dm', ['U000000001', 'U000000002']);

for (const [key, text] of [['staff_invoice_cc', ''], ['staff_invoice_cc', 'x'], ['staff_invoice_cc', 'A@tht.test'], ['staff_owner', 'a@tht.test'],
  ['staff_checkin_guest', ''], ['staff_slack_payments', '#payments'], ['staff_signing_names', 'a@tht.test'], ['staff_nobody', 'a@tht.test']]) {
  assert.notEqual(staffProblem(key, staffFromText(key, text)), '', `${key}: ${JSON.stringify(text)} is refused`);
}

assert.deepEqual(readStaff({ staff_invoice_cc: ['new@tht.test'] }, 'staff_invoice_cc'), ['new@tht.test']);
for (const settings of [null, {}, { staff_invoice_cc: [] }, { staff_invoice_cc: 'broken' }]) {
  assert.equal(readStaff(settings, 'staff_invoice_cc').length, 1, 'unreadable: the built-in value');
}
assert.deepEqual(leadMailCcs({ staff_lead_mail_cc: ['a@tht.test'] }, { leadMailCc: ' x@client.test, a@tht.test ' }), ['a@tht.test', 'x@client.test']);
assert.equal(leadMailCcs({}, {}).length, 2);

process.stdout.write('staff: all passed\n');
