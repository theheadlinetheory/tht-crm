// node scripts/test-passoff-core.mjs — the pass-off panel's decisions (js/passoff-core.js).
// Pass-off buttons looked dead / double-sent after a re-render (Tim, 2026-11-12).
import assert from 'node:assert/strict';
import {
  createInFlight, buttonState, textLocked, onScreenText, reviseBody, checkDraft,
  mayHaveFinished, recoveredDrafts, isAlreadySent, sendOnce, zonedDateTime, BUSY_LABELS,
  leadInfoBlock, calNotesAfterEdit, calNotesUntouched, relabelInfoLine, prefillAfterCardEdit, CARD_FIELD_LABELS,
  appointmentPhrase, bookingPhrases, fillAppointmentTime, forwardVerdict,
  forwardWithRetry, createPassoffRunner, passoffCardStatus, passoffDelivered, UNSURE_QUESTION,
} from '../js/passoff-core.js';
// utils.js hangs its click handlers on window; passoff-core.js above is already loaded without one.
globalThis.window = globalThis;
const { unfilledPlaceholders } = await import('../js/utils.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.error('FAIL  ' + name + '\n      ' + (e && e.stack || e)); process.exitCode = 1; }
}

await test('duplicate click is ignored while the first request runs', () => {
  const host = {};
  const f = createInFlight(host);
  assert.equal(f.begin('d1', 'generate'), true);
  assert.equal(f.begin('d1', 'generate'), false, 'second generate ignored');
  assert.equal(f.begin('d1', 'send'), false, 'send ignored while generating');
  assert.equal(f.begin('d2', 'generate'), true, 'another deal is not blocked');
  assert.equal(host.__crmBusy, 2);
  f.end('d1', 'generate');
  f.end('d1', 'generate'); // double end must not drive the counter negative
  assert.equal(host.__crmBusy, 1);
  assert.equal(f.begin('d1', 'send'), true);
});

await test('deal ids compare as strings (numeric id vs "123" from an onclick)', () => {
  const f = createInFlight(null);
  f.begin(123, 'send');
  assert.equal(f.has('123', 'send'), true);
  assert.equal(f.begin('123', 'send'), false);
});

await test('a re-render keeps the buttons disabled and labelled from the map', () => {
  const f = createInFlight(null);
  f.begin('d1', 'generate');
  // A fresh render (realtime / 2-min sync / tab focus) asks the map, not the old DOM.
  assert.deepEqual(buttonState(f, 'd1', 'generate', 'Start over'), { disabled: true, label: BUSY_LABELS.generate });
  assert.deepEqual(buttonState(f, 'd1', 'send', 'Send pass-off to client'), { disabled: true, label: 'Send pass-off to client' });
  assert.deepEqual(buttonState(f, 'd2', 'generate', 'Start over'), { disabled: false, label: 'Start over' });
  assert.equal(textLocked(f, 'd1'), true, 'pass-off boxes locked while Claude writes');
  f.end('d1', 'generate');
  assert.deepEqual(buttonState(f, 'd1', 'generate', 'Start over'), { disabled: false, label: 'Start over' });
  assert.equal(textLocked(f, 'd1'), false);
  f.begin('d1', 'send');
  assert.equal(textLocked(f, 'd1'), false, 'sending does not lock the boxes');
  assert.equal(buttonState(f, 'd1', 'send', 'x').label, 'Sending…');
});

await test('empty draft in a 200 throws', () => {
  assert.throws(() => checkDraft({ instructions: '' }), /empty draft/);
  assert.throws(() => checkDraft({ instructions: '   ' }), /empty draft/);
  assert.throws(() => checkDraft({}), /empty draft/);
  assert.throws(() => checkDraft({ error: 'Claude refused' }), /Claude refused/);
  assert.throws(() => checkDraft(null), /No response/);
  assert.equal(checkDraft({ instructions: 'Hi' }).instructions, 'Hi');
});

await test('revise sends the on-screen drafts, not the saved copy', () => {
  const b = reviseBody('d1', 'Woody', 'make it Thursday', [], 'typed client text', 'typed lead text');
  assert.deepEqual(b.drafts, { client_message: 'typed client text', lead_message: 'typed lead text' });
  assert.equal(b.mode, 'revise');
  assert.equal(b.instruction, 'make it Thursday');
  // No box on screen: no drafts, the server falls back to the DB row.
  assert.equal('drafts' in reviseBody('d1', 'Woody', 'x', [], null, null), false);
  // An emptied box is still what is on screen.
  assert.deepEqual(reviseBody('d1', 'W', 'x', [], '', null).drafts, { client_message: '', lead_message: '' });
});

await test('on-screen text wins over the deal copies (send + call-point ticks)', () => {
  assert.equal(onScreenText('box', 'row', 'open'), 'box');
  assert.equal(onScreenText('  ', 'row', 'open'), 'row');
  assert.equal(onScreenText(undefined, '', 'open'), 'open');
  assert.equal(onScreenText(null, undefined, null), '');
});

await test('timeout recovery: shows what the server saved, else still an error', () => {
  const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
  assert.equal(mayHaveFinished(abort), true);
  assert.equal(mayHaveFinished(new TypeError('Failed to fetch')), true);
  assert.equal(mayHaveFinished(new Error('generate-passoff returned 502')), false, 'a real server error is not retried by re-reading');
  assert.equal(recoveredDrafts(null, ''), null);
  assert.equal(recoveredDrafts({ passoff_instructions: 'old' }, 'old'), null, 'nothing new written');
  assert.equal(recoveredDrafts({ passoff_instructions: '' }, ''), null);
  assert.deepEqual(recoveredDrafts({ passoff_instructions: 'new', passoff_lead_message: 'L', call_points: 'a\nb' }, 'old'),
    { instructions: 'new', leadMessage: 'L', callPoints: 'a\nb' });
  assert.equal(recoveredDrafts({ passoff_instructions: 'new' }, '').callPoints, undefined);
});

await test('409 already_sent asks first, then resends with resend:true', async () => {
  const calls = [];
  const invoke = async b => { calls.push(b); if (!b.resend) throw new Error('already_sent'); return { ok: true }; };
  let asked = '';
  const r = await sendOnce(invoke, { action: 'send_to_client_thread', dealId: 'd1' },
    { confirm: m => { asked = m; return true; }, clientName: "Woody's", sentAt: '11/12/2026, 3:04 PM' });
  assert.deepEqual(r, { ok: true });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].resend, true);
  assert.match(asked, /Already sent to Woody's at 11\/12\/2026, 3:04 PM\. Send again\?/);
});

await test('409 already_sent + "no" sends nothing more', async () => {
  const calls = [];
  const invoke = async b => { calls.push(b); throw new Error('already_sent'); };
  const r = await sendOnce(invoke, { dealId: 'd1' }, { confirm: () => false, clientName: 'X', sentAt: '' });
  assert.equal(r, null);
  assert.equal(calls.length, 1);
});

await test('already_sent returned as a body (no throw) is handled the same', async () => {
  const calls = [];
  const invoke = async b => { calls.push(b); return b.resend ? { ok: true } : { ok: false, error: 'already_sent', sentAt: '2026-11-12T15:00:00Z' }; };
  let asked = '';
  await sendOnce(invoke, {}, { confirm: m => { asked = m; return true; }, clientName: 'X', sentAt: '' });
  assert.match(asked, /2026-11-12T15:00:00Z/);
  assert.equal(calls[1].resend, true);
});

await test('other send errors are thrown, not confirmed', async () => {
  await assert.rejects(sendOnce(async () => { throw new Error('No email configured for client'); }, {},
    { confirm: () => { throw new Error('should not ask'); }, clientName: 'X' }), /No email configured/);
  assert.equal(isAlreadySent({ error: 'already_sent' }), true);
  assert.equal(isAlreadySent({ error: 'other' }), false);
});

await test('first send passes straight through', async () => {
  const r = await sendOnce(async () => ({ ok: true, id: 1 }), {}, { confirm: () => { throw new Error('no'); }, clientName: 'X' });
  assert.deepEqual(r, { ok: true, id: 1 });
});

await test('Calendly start_time lands on the client clock, not the browser clock', () => {
  // 15:30 UTC = 10:30 in New York (EST: US daylight time ended 2026-11-01).
  assert.deepEqual(zonedDateTime('2026-11-12T15:30:00Z', 'America/New_York'), { date: '2026-11-12', time: '10:30' });
  assert.deepEqual(zonedDateTime('2026-11-12T15:30:00Z', 'America/Los_Angeles'), { date: '2026-11-12', time: '07:30' });
  // Crosses midnight in the client's zone.
  assert.deepEqual(zonedDateTime('2026-11-13T03:00:00Z', 'America/Chicago'), { date: '2026-11-12', time: '21:00' });
  assert.deepEqual(zonedDateTime('2026-11-12T00:15:00Z', 'Europe/London'), { date: '2026-11-12', time: '00:15' }, 'midnight is 00, not 24');
  // No zone / bad zone: browser clock, still well-formed.
  assert.match(zonedDateTime('2026-11-12T15:30:00Z', null).time, /^\d\d:\d\d$/);
  assert.match(zonedDateTime('2026-11-12T15:30:00Z', 'Not/AZone').date, /^\d{4}-\d\d-\d\d$/);
});

// ─── The pass-off box is the one copy: Calendly notes follow it (Aidan, 2026-12-02) ───
const PASSOFF = `Hey Jeremiah, just scheduled a quote request for [APPOINTMENT TIME] with Avondale Apartments. The address, phone, contact info and instructions are all included in that calendar event.

Business: Avondale Apartments
Website: avondale.example
Address: 1 Main St, Sacramento, CA
Email: pm@avondale.example
Contact: Dana Reyes, Property Manager
Business Phone: (555) 010-0000
Instructions: Meet with Dana, the Property Manager, on site.

The gate is open.

Good luck!`;
const BLOCK = `Business: Avondale Apartments
Website: avondale.example
Address: 1 Main St, Sacramento, CA
Email: pm@avondale.example
Contact: Dana Reyes, Property Manager
Business Phone: (555) 010-0000
Instructions: Meet with Dana, the Property Manager, on site.

The gate is open.`;

await test('leadInfoBlock: Business: through the Instructions, no greeting, no Good luck, no sign-off', () => {
  assert.equal(leadInfoBlock(PASSOFF), BLOCK);
  assert.equal(leadInfoBlock(PASSOFF + '\n\n— The Headline Theory Team'), BLOCK);
  assert.equal(leadInfoBlock(PASSOFF.replace(/\n/g, '\r\n')), BLOCK);
  assert.equal(leadInfoBlock(BLOCK), BLOCK, 'a block with no greeting is itself');
  assert.equal(leadInfoBlock('Hey Jeremiah, call them back. Good luck!'), '', 'no lead-info lines');
  assert.equal(leadInfoBlock(''), '');
  assert.equal(leadInfoBlock(null), '');
  // The first label line starts the block even when "Business:" was deleted.
  assert.equal(leadInfoBlock('Hey J.\n\nAddress: 1 Main St\nInstructions: Go by.\n\nGood luck!'), 'Address: 1 Main St\nInstructions: Go by.');
  // "Good luck" inside a sentence is not the sign-off.
  assert.equal(leadInfoBlock('Business: X\nInstructions: Wish them good luck! on the bid.'), 'Business: X\nInstructions: Wish them good luck! on the bid.');
});

await test('editing the lead info moves the Calendly notes; editing only the greeting does not', () => {
  assert.equal(calNotesAfterEdit(PASSOFF, PASSOFF.replace('[APPOINTMENT TIME]', 'Friday at 1:00 PM')), null, 'greeting edit');
  assert.equal(calNotesAfterEdit(PASSOFF, PASSOFF.replace('The gate is open.', 'Gate code 4411.')), BLOCK.replace('The gate is open.', 'Gate code 4411.'));
  assert.equal(calNotesAfterEdit(PASSOFF, 'Hey Jeremiah, call them.'), null, 'block deleted: Calendly box left alone');
  assert.equal(calNotesAfterEdit('', PASSOFF), BLOCK);
  assert.equal(calNotesAfterEdit(PASSOFF, PASSOFF), null);
});

await test('a new draft fills the Calendly box only when nobody typed there', () => {
  assert.equal(calNotesUntouched('', PASSOFF), true);
  assert.equal(calNotesUntouched(null, ''), true);
  assert.equal(calNotesUntouched(BLOCK + '\n', PASSOFF), true, 'still mirrors the pass-off (also after a reload)');
  assert.equal(calNotesUntouched('Claude block', '', 'Claude block'), true, 'still what we last put in');
  assert.equal(calNotesUntouched(BLOCK + '\nBring a ladder.', PASSOFF), false, 'typed in the Calendly box');
});

await test('renaming the contact on the card renames it in the saved notes (Marcell, 2026-12-04)', () => {
  const notes = 'Business: Acme Lawn\nEmail: old@acme.com\nContact email: second@acme.com\nBusiness Phone: 555-0100\nContact: Old Name\nInstructions: Gate is open.';
  assert.equal(relabelInfoLine(notes, CARD_FIELD_LABELS.contact, 'Old Name', 'New Name '), notes.replace('Old Name', 'New Name'));
  assert.equal(relabelInfoLine(notes, CARD_FIELD_LABELS.email, 'old@acme.com', 'new@acme.com'), notes.replace('old@acme.com', 'new@acme.com'), '"Contact email:" is another line');
  assert.equal(relabelInfoLine(notes, CARD_FIELD_LABELS.phone, '555-0100', '555-0199'), notes.replace('555-0100', '555-0199'));
  // Typing goes key by key, through an empty field too.
  let t = notes;
  for (const [a, b] of [['Old Name', ''], ['', 'N'], ['N', 'Ne']]) t = relabelInfoLine(t, 'Contact', a, b);
  assert.equal(t, notes.replace('Old Name', 'Ne'));
  assert.equal(relabelInfoLine(notes, 'Contact', 'Somebody Else', 'New Name'), null, 'the line holds another name: left alone');
  assert.equal(relabelInfoLine('Instructions: Ask for Old Name.', 'Contact', 'Old Name', 'New Name'), null, 'no Contact line: nothing rewritten');
  assert.equal(relabelInfoLine(notes, 'Contact', 'Old Name', 'Old Name'), null);
  assert.equal(relabelInfoLine(null, 'Contact', 'a', 'b'), null);
  // The pass-off carries the same block after its greeting; Claude adds the title after the name.
  assert.equal(relabelInfoLine(PASSOFF, 'Contact', 'Dana Reyes', 'Dana Ruiz'), PASSOFF.replace('Contact: Dana Reyes,', 'Contact: Dana Ruiz,'));
  assert.equal(leadInfoBlock(relabelInfoLine(PASSOFF, 'Contact', 'Dana Reyes', 'Dana Ruiz')), BLOCK.replace('Contact: Dana Reyes,', 'Contact: Dana Ruiz,'));
  assert.equal(relabelInfoLine(PASSOFF, 'Contact', 'Dana', 'John'), null, 'a first name is not the whole name on the line');
  assert.equal(relabelInfoLine(PASSOFF, 'Contact', '', 'John'), null, 'an empty card field never matches a filled line');
});

await test('Guest Name / Email follow the card until someone types another value there', () => {
  assert.equal(prefillAfterCardEdit('', 'Old Name', 'New Name'), 'New Name');
  assert.equal(prefillAfterCardEdit(null, 'Old Name', 'New Name'), 'New Name');
  assert.equal(prefillAfterCardEdit('Old Name', 'Old Name', 'New Name'), 'New Name', 'saved, but still the card value');
  assert.equal(prefillAfterCardEdit('Typed By Hand', 'Old Name', 'New Name'), null);
  assert.equal(prefillAfterCardEdit('', 'Same', 'Same'), null);
});

// ─── [APPOINTMENT TIME] fills itself once the meeting is booked (Aidan, 2026-12-02) ───
const WED = new Date('2026-12-02T18:00:00Z'); // Wednesday, late morning in Denver
const BOOKED = { bookedDate: '2026-12-07', bookedTime: '11:30:00', bookedTimezone: 'America/Denver', bookedFor: 'Westside Cleaners LLC' };
const LEAD = `Hi Dana. Great chatting with you just now.

I'll add Jeremiah, the owner, to this thread. We will stop by on [APPOINTMENT TIME] and put together an estimate.

Looking forward to it.`;

await test('appointmentPhrase is generate-passoff\'s: this / next / no prefix, 12-hour time', () => {
  assert.equal(appointmentPhrase('2026-12-07', '11:30:00', 'America/Denver', WED), 'next Monday, December 7 at 11:30 AM');
  assert.equal(appointmentPhrase('2026-12-04', '13:00', 'America/Denver', WED), 'this Friday, December 4 at 1:00 PM');
  assert.equal(appointmentPhrase('2026-12-02', '00:05', 'America/Denver', WED), 'this Wednesday, December 2 at 12:05 AM');
  assert.equal(appointmentPhrase('2026-12-06', '12:00', 'America/Denver', WED), 'this Sunday, December 6 at 12:00 PM', 'the week ends on Sunday');
  assert.equal(appointmentPhrase('2026-12-15', '09:00', 'America/Denver', WED), 'Tuesday, December 15 at 9:00 AM', 'two weeks out: no prefix');
  assert.equal(appointmentPhrase('2026-12-01', '09:00', 'America/Denver', WED), 'Tuesday, December 1 at 9:00 AM', 'already past: no "this"');
  assert.equal(appointmentPhrase('2026-11-13', '13:00', 'America/New_York', new Date('2026-11-12T15:00:00Z')), 'this Friday, November 13 at 1:00 PM', 'the example in the prompt');
  assert.equal(appointmentPhrase('2026-12-07', '', 'America/Denver', WED), 'next Monday, December 7');
  assert.equal(appointmentPhrase('', '11:30', 'America/Denver', WED), '');
  assert.equal(appointmentPhrase(null, null, null, WED), '');
});

await test('"today" is the booking zone\'s day, not the browser\'s; the booked time is never shifted', () => {
  // Monday 05:30 UTC: still Sunday in Denver, already Monday in London.
  const now = new Date('2026-12-07T05:30:00Z');
  assert.equal(appointmentPhrase('2026-12-07', '11:30', 'America/Denver', now), 'next Monday, December 7 at 11:30 AM');
  assert.equal(appointmentPhrase('2026-12-07', '11:30', 'Europe/London', now), 'this Monday, December 7 at 11:30 AM');
  assert.equal(appointmentPhrase('2026-12-07', '11:30', 'Not/AZone', now), 'this Monday, December 7 at 11:30 AM', 'unknown zone: New York, as the server does');
  assert.equal(appointmentPhrase('2026-12-07', '11:30', '', now), 'this Monday, December 7 at 11:30 AM');
});

await test('bookingPhrases: nothing without a full booking, nothing for At Your Convenience', () => {
  assert.deepEqual(bookingPhrases(BOOKED, WED), { client: 'next Monday, December 7 at 11:30 AM', lead: 'Monday, December 7 at 11:30 AM' });
  assert.equal(bookingPhrases({ ...BOOKED, bookedDate: '2026-12-04' }, WED).lead, 'Friday, December 4 at 11:30 AM');
  assert.equal(bookingPhrases({}, WED), null);
  assert.equal(bookingPhrases(null, WED), null);
  assert.equal(bookingPhrases({ ...BOOKED, bookedTime: '' }, WED), null, 'date only');
  assert.equal(bookingPhrases({ ...BOOKED, bookedTime: null }, WED), null);
  assert.equal(bookingPhrases({ ...BOOKED, bookedDate: '' }, WED), null, 'time only');
  assert.equal(bookingPhrases({ ...BOOKED, bookedDate: 'soon' }, WED), null);
  assert.equal(bookingPhrases({ ...BOOKED, bookedFor: 'AYC' }, WED), null);
  assert.equal(bookingPhrases({ bookedDate: '2026-12-02', bookedTime: '', bookedFor: 'ayc' }, WED), null);
});

await test('the placeholder is filled in both texts; a time already written is left alone', () => {
  const p = bookingPhrases(BOOKED, WED);
  const client = fillAppointmentTime(PASSOFF, p.client);
  assert.ok(client.startsWith('Hey Jeremiah, just scheduled a quote request for next Monday, December 7 at 11:30 AM with Avondale Apartments.'));
  assert.equal(client.includes('APPOINTMENT TIME'), false);
  assert.equal(leadInfoBlock(client), BLOCK, 'the lead info is untouched');
  assert.equal(calNotesAfterEdit(PASSOFF, client), null, 'so the Calendly notes stay as they are');
  const lead = fillAppointmentTime(LEAD, p.lead);
  assert.ok(lead.includes('We will stop by on Monday, December 7 at 11:30 AM and put together an estimate.'));
  assert.equal(fillAppointmentTime('at [appointment time] and [APPOINTMENT TIME]', 'X'), 'at X and X', 'every one, any case');
  // Rescheduled later: the text already has a time, nothing to replace.
  assert.equal(fillAppointmentTime(client, 'Tuesday, December 8 at 2:00 PM'), client);
  assert.equal(fillAppointmentTime(PASSOFF, ''), PASSOFF, 'no phrase: placeholder stays');
  assert.equal(fillAppointmentTime(null, 'X'), '');
  assert.equal(unfilledPlaceholders(client).length, 0);
});

await test('a bracketed placeholder is listed once, not again as its bare name', () => {
  assert.deepEqual(unfilledPlaceholders(PASSOFF), ['[APPOINTMENT TIME]']);
  assert.deepEqual(unfilledPlaceholders('Hi {NAME}, [APPOINTMENT TIME] at {JOB_TITLE}'), ['{NAME}', '{JOB_TITLE}', '[APPOINTMENT TIME]']);
  assert.deepEqual(unfilledPlaceholders('[APPOINTMENT TIME] then APPOINTMENT TIME'), ['[APPOINTMENT TIME]', 'APPOINTMENT TIME'], 'a bare one elsewhere still counts');
  assert.deepEqual(unfilledPlaceholders('Hi NAME, your JOB_TITLE'), ['NAME', 'JOB_TITLE']);
  assert.deepEqual(unfilledPlaceholders('See [the site](https://x.example) on Friday.'), []);
  assert.deepEqual(unfilledPlaceholders(''), []);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);

// send-email's claim (audit A4 #18, 2026-11-13): a send still running elsewhere is not "already sent".
{
  let asked = false, calls = 0;
  const invoke = async () => { calls++; return { ok: false, error: 'already_sent', inProgress: true, sentAt: '2026-11-13T10:00:00Z' }; };
  await assert.rejects(sendOnce(invoke, { dealId: 'd1' }, { confirm: () => { asked = true; return true; }, clientName: 'X', sentAt: '' }),
    e => e.inProgress === true);
  assert.equal(asked, false);
  assert.equal(calls, 1);
  console.log('  ok  in-progress send → no "send again?" prompt, no second call');
}

// forward_to_client answers (hardening D.1, 2026-12-27): the server claims the lead email before sending it, and
// the browser only has to read the verdict. invokeEdgeFunction throws on a non-2xx with the JSON on err.body.
{
  const thrown = (status, body) => Object.assign(new Error(body.error || 'failed'), { status, body });
  assert.deepEqual(forwardVerdict({ ok: true, sentTo: 'x@y.z', threadId: 't', sentAt: '2026-12-27T10:00:00Z' }),
    { kind: 'sent', sentAt: '2026-12-27T10:00:00Z', message: '', warning: '' });
  assert.equal(forwardVerdict({ ok: true, sentTo: 'x@y.z', warning: 'Sent, but recording it failed' }).warning, 'Sent, but recording it failed');
  const dup = forwardVerdict(thrown(409, { ok: false, code: 'already_sent', alreadySent: true, sentAt: '2026-12-27T09:00:00Z', error: 'This lead already went to Acme (12/27/26, 4:00 AM ET). It was not sent again.' }));
  assert.equal(dup.kind, 'already_sent');
  assert.equal(dup.sentAt, '2026-12-27T09:00:00Z');
  assert.match(dup.message, /already went to Acme/);
  assert.equal(forwardVerdict(thrown(409, { ok: false, code: 'send_in_progress', inProgress: true, error: 'being sent right now' })).kind, 'in_progress');
  assert.equal(forwardVerdict(thrown(429, { ok: false, code: 'resend_cooldown', error: 'under 30 minutes ago' })).kind, 'cooldown');
  assert.equal(forwardVerdict(thrown(403, { ok: false, code: 'resend_admin_only', error: "SDRs can't send it again" })).kind, 'admin_only');
  // the old server's shapes still read correctly: a plain success, an {ok:false} with no text, a thrown 500, nothing at all
  assert.equal(forwardVerdict({ ok: true, sentTo: 'x@y.z', threadId: 't' }).kind, 'sent');
  assert.equal(forwardVerdict({ ok: false }).kind, 'failed');
  assert.equal(forwardVerdict({ error: 'No notify email for client: Acme' }).message, 'No notify email for client: Acme');
  const boom = forwardVerdict(thrown(500, { error: 'Gmail send failed (500)' }));
  assert.equal(boom.kind, 'failed');
  assert.equal(boom.message, 'Gmail send failed (500)');
  assert.equal(forwardVerdict(new TypeError('Failed to fetch')).kind, 'failed');
  assert.equal(forwardVerdict(null).kind, 'failed');
  console.log('  ok  forward verdicts: sent / already sent / in progress / cooldown / admin only / failed, old and new server shapes');
}

// passoff-run: the pass-off is a server job; the browser starts it and reads progress.
{
  const thrown = (status, body) => Object.assign(new Error(body.error || 'failed'), { status, body });
  const job = (status, extra = {}, steps = {}) => ({ ok: true, job: { id: 'j1', status, steps }, view: { state: status, text: status + ' text', needsPerson: status === 'needs_attention' }, emailUnsure: false, ...extra });
  const none = { ok: true, job: null };
  // answers: one per call, the last one repeats; an Error is thrown
  const rig = (answers, { yes = true, running = new Set() } = {}) => {
    const calls = [], asked = [];
    let clock = 0, i = 0;
    const runner = createPassoffRunner({
      invoke: async body => { calls.push(body); const a = answers[Math.min(i++, answers.length - 1)]; if (a instanceof Error) throw a; return a; },
      confirm: msg => { asked.push(msg); return yes; },
      sleep: async ms => { clock += ms; }, now: () => clock, running,
    });
    return { runner, calls, asked, running };
  };
  const actions = calls => calls.map(c => c.action + (c.confirmResend ? '+resend' : ''));

  let t = rig([job('queued'), job('running'), job('done')]);
  assert.equal((await t.runner.run('d1')).kind, 'delivered');
  assert.deepEqual(actions(t.calls), ['start', 'status', 'status']);
  assert.equal(t.running.size, 0);
  assert.equal(passoffDelivered(job('running', {}, { archive: { status: 'done' } })), true);

  t = rig([job('running')]);
  assert.equal((await t.runner.run('d1')).kind, 'still_running');
  assert.equal(t.calls.length, 21); // one start + 60s of 3s polls

  t = rig([job('queued'), job('done')]);
  const both = await Promise.all([t.runner.run('d1'), t.runner.run('d1')]);
  assert.deepEqual(both.map(o => o.kind), ['delivered', 'busy']);
  assert.equal(t.calls.filter(c => c.action === 'start').length, 1);

  let lost = 0;
  t = rig([new TypeError('Failed to fetch'), new TypeError('offline'), job('done')]);
  assert.equal((await t.runner.run('d1', { onLost: () => lost++ })).kind, 'delivered');
  assert.equal(lost, 1);
  assert.deepEqual(actions(t.calls), ['start', 'status', 'status']);
  assert.equal((await rig([new TypeError('x'), none]).runner.run('d1')).kind, 'not_started');
  assert.equal((await rig([new TypeError('x')]).runner.run('d1')).kind, 'unknown');

  t = rig([thrown(409, { ok: false, error: 'No client email' })]);
  assert.deepEqual(await t.runner.run('d1'), { kind: 'refused', text: 'No client email' });
  assert.equal(t.calls.length, 1);

  t = rig([job('needs_attention', { emailUnsure: true }), job('done')]);
  assert.equal((await t.runner.run('d1')).kind, 'delivered');
  assert.deepEqual(t.asked, [UNSURE_QUESTION]);
  assert.deepEqual(actions(t.calls), ['start', 'start+resend']);

  t = rig([job('needs_attention', { emailUnsure: true })], { yes: false });
  assert.deepEqual(await t.runner.run('d1'), { kind: 'needs_attention', text: 'needs_attention text' });
  assert.deepEqual(actions(t.calls), ['start']);

  t = rig([job('needs_attention', { emailUnsure: true })]);
  assert.equal((await t.runner.run('d1')).kind, 'needs_attention');
  assert.equal(t.asked.length, 1); // asked once, never loops
  assert.deepEqual(actions(t.calls), ['start', 'start+resend']);

  t = rig([job('needs_attention')]);
  await t.runner.run('d1');
  assert.equal(t.asked.length, 0);
  assert.equal(t.calls.some(c => c.confirmResend), false);

  // A job that stopped is never reported as a clean pass-off, archived or not.
  const trackerStuck = job('needs_attention', {}, { archive: { status: 'done' } });
  t = rig([trackerStuck]);
  assert.deepEqual(await t.runner.run('d1'), { kind: 'delivered', failed: true, text: 'needs_attention text' });
  t = rig([job('needs_attention', {}, { ghl: { status: 'failed' }, sheet_and_billing: { status: 'done' } })]);
  assert.equal((await t.runner.run('d1')).kind, 'needs_attention');

  assert.equal(passoffCardStatus(none), null);
  assert.equal(passoffCardStatus(job('done')), null);
  assert.deepEqual(passoffCardStatus(job('running')), { text: 'running text', retry: false });
  assert.deepEqual(passoffCardStatus(job('needs_attention')), { text: 'needs_attention text', retry: true });
  console.log('  ok  pass-off job: one start, polling, lost answer, refusal, unsure email asked once, card status line');
}

{
  const unsure = { ok: false, code: 'send_unsure', error: 'It may have gone out.' };
  const run = async (answers, yes) => {
    const calls = []; let i = 0;
    const v = await forwardWithRetry(async b => { calls.push(b); return answers[i++]; }, { dealId: 'd1' }, () => yes);
    return { v, calls };
  };
  let r = await run([unsure, { ok: true }], true);
  assert.equal(r.v.kind, 'sent');
  assert.deepEqual(r.calls[1], { dealId: 'd1', retryUnsure: true });
  r = await run([unsure], false);
  assert.equal(r.v.kind, 'declined');
  assert.equal(r.calls.length, 1);
  r = await run([unsure, unsure], true);
  assert.equal(r.v.kind, 'unsure');
  assert.equal(r.calls.length, 2);
  console.log('  ok  unsure forward: repeated once, only on OK');
}
