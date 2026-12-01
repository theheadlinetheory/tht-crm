// node scripts/test-shared-calendar.mjs — clients on one calendar see each other's upcoming meetings, and only theirs.
import assert from 'node:assert/strict';
import { calendarClientNames as names, calendarAppointments as cal, sharedSuffix, splitCalendarRows, isMissingRpc } from '../js/shared-calendar.js';
import { upcomingClientAppointments as up } from '../js/deal-appointment.js';

const TA = 'Timesavers Tampa', OR = 'Timesavers Orlando', AIR = 'Airlast', T = '2026-12-01';
const clients = [
  { id: 'C005', name: TA, calendarGroup: 'timesavers' },
  { id: 'mwmx', name: OR, calendarGroup: ' Timesavers ' },   // trimmed, any case
  { id: 'air', name: AIR, calendarGroup: '' },
  { id: 'blank', name: 'Blank Co', calendarGroup: '  ' },    // blank is not a group
  { id: 'nokey', name: 'No Column' },                         // column missing = today's behaviour
  { id: 'snake', name: 'Snake Co', calendar_group: 'TIMESAVERS' },
];
assert.deepEqual(names(clients, OR), [OR, TA, 'Snake Co']);
assert.deepEqual(names(clients, TA), [TA, OR, 'Snake Co']);
assert.deepEqual(names(clients, AIR), [AIR]);
assert.deepEqual(names(clients, 'Blank Co'), ['Blank Co']);       // two blanks never group together
assert.deepEqual(names(clients, 'No Column'), ['No Column']);
assert.deepEqual(names(clients, 'Unknown client'), ['Unknown client']);
assert.deepEqual(names(null, OR), [OR]);

const appts = [
  { id: 'a1', clientName: TA, leadName: 'South Pointe', apptDate: '2026-12-11', apptTime: '10:00', dealId: 'cb6b' },
  { id: 'a2', clientName: TA, leadName: 'Old', apptDate: '2026-11-20', apptTime: '14:00' },
  { id: 'a3', clientName: AIR, leadName: 'Sagra', apptDate: '2026-12-05', apptTime: '10:00' },
];
const deals = [
  { id: 'o1', pipeline: 'Client', stage: OR, company: 'Lake Nona Plaza', bookedDate: '2026-12-09', bookedTime: '13:00:00' },
  { id: 'x1', pipeline: 'Client', stage: AIR, company: 'Peach Tower', bookedDate: '2026-12-09', bookedTime: '09:00:00' },
];
const line = a => a.leadName + ' ' + a.apptDate + sharedSuffix(a);
// Orlando: its own first by date, Tampa's labelled; Airlast's never.
assert.deepEqual(cal(appts, deals, clients, OR, T).map(line), ['Lake Nona Plaza 2026-12-09', 'South Pointe 2026-12-11 · ' + TA]);
assert.deepEqual(cal(appts, deals, clients, TA, T).map(line), ['Lake Nona Plaza 2026-12-09 · ' + OR, 'South Pointe 2026-12-11']);
// Unrelated client: byte-for-byte what it got before the feature.
assert.deepEqual(cal(appts, deals, clients, AIR, T), up(appts, deals, AIR, T));
assert.deepEqual(cal(appts, deals, clients, AIR, T).map(line), ['Sagra 2026-12-05', 'Peach Tower 2026-12-09']);
// No calendar_group anywhere (migration not applied): every client equals the old function.
const bare = clients.map(({ id, name }) => ({ id, name }));
for (const c of [TA, OR, AIR]) assert.deepEqual(cal(appts, deals, bare, c, T), up(appts, deals, c, T));
// The per-client function itself is untouched by a group (caps and counts read it or the tables, never the group).
assert.deepEqual(up(appts, deals, OR, T).map(a => a.leadName), ['Lake Nona Plaza']);
assert.equal(sharedSuffix({}), ''); assert.equal(sharedSuffix(null), '');

// RPC rows: own rows all pass (past too); another client's only while upcoming, tagged.
const rpc = [
  { client_name: OR, lead: 'Lake Nona Plaza', appt_date: '2026-12-09' },
  { client_name: OR, lead: 'Orlando past', appt_date: '2026-11-02' },
  { client_name: TA, lead: 'South Pointe', appt_date: '2026-12-11' },
  { client_name: TA, lead: 'Tampa past', appt_date: '2026-11-20' },
  { client_name: TA, lead: 'Tampa no date', appt_date: '' },
  { lead: 'Old RPC row', appt_date: '2026-12-03' },             // old RPC: no client_name = this client
];
const split = splitCalendarRows(rpc, OR, T, r => r.appt_date);
assert.deepEqual(split.map(r => r.lead + (r.sharedFrom ? ' · ' + r.sharedFrom : '')),
  ['Lake Nona Plaza', 'Orlando past', 'South Pointe · ' + TA, 'Old RPC row']);
assert.deepEqual(splitCalendarRows(null, OR, T, r => r.appt_date), []);
assert.equal(isMissingRpc({ code: 'PGRST202', message: 'Could not find the function public.client_calendar_appointments(p_client) in the schema cache' }), true);
assert.equal(isMissingRpc({ code: '42501', message: 'permission denied' }), false);
assert.equal(isMissingRpc(null), false);
console.log('shared-calendar: ok');
