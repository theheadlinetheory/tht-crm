import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMeetingsScorecard, periodsFor, parseTrackerDate, paceStatus, allMeetingsThisWeek } from './meetings-scorecard.js';

const isEmail = e => e.leadSource !== 'cold_call';
const today = new Date(2026, 10, 23); // Mon Nov 23 2026

test('week is Mon–Sun containing today, month is the calendar month', () => {
  const p = periodsFor(new Date(2026, 10, 25));
  assert.equal(p.weekStart.getDate(), 23);
  assert.equal(p.weekEnd.getDate(), 29);
  assert.equal(p.monthStart.getDate(), 1);
  assert.equal(p.daysInMonth, 30);
  // Sunday belongs to the week that started the Monday before
  assert.equal(periodsFor(new Date(2026, 10, 22)).weekStart.getDate(), 16);
});

test('parses M/D/YY and M/D/YYYY, rejects junk', () => {
  assert.equal(parseTrackerDate('11/3/26').getTime(), new Date(2026, 10, 3).getTime());
  assert.equal(parseTrackerDate('11/03/2026').getTime(), new Date(2026, 10, 3).getTime());
  assert.equal(parseTrackerDate('2026-11-03'), null);
  assert.equal(parseTrackerDate(''), null);
});

test('splits cold email vs cold call, week vs month, every PPM client gets a row', () => {
  const entries = [
    { clientName: 'Coastal Lawn Care', dateAdded: '11/2/26' },
    { clientName: 'Coastal Lawn Care', dateAdded: '11/23/26', leadSource: 'cold_call' },
    { clientName: 'Coastal Lawn Care', dateAdded: '11/10/26', leadSource: 'cold_call' },
    { clientName: 'Coastal Lawn Care', dateAdded: '10/30/26' },               // last month
    { clientName: 'Timesavers', dateAdded: '11/23/26' },
    { clientName: 'Timesavers', dateAdded: '11/24/26' },                       // future: ignored
    { clientName: 'Retainer Co', dateAdded: '11/23/26' },                      // not PPM
  ];
  const { rows } = buildMeetingsScorecard({ entries, clientNames: ['Coastal Lawn Care', 'Timesavers', 'Clear'], isEmail, today });
  const by = Object.fromEntries(rows.map(r => [r.name, r]));
  assert.deepEqual(
    [by['Coastal Lawn Care'].emailWeek, by['Coastal Lawn Care'].emailMonth, by['Coastal Lawn Care'].callWeek, by['Coastal Lawn Care'].callMonth],
    [0, 1, 1, 2]);
  assert.equal(by['Coastal Lawn Care'].totalMonth, 3);
  assert.equal(by['Coastal Lawn Care'].needed, 5);
  assert.equal(by.Timesavers.totalWeek, 1);
  assert.equal(by.Clear.totalMonth, 0);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].name, 'Clear'); // most behind first
});

test('a week spanning two months counts the prior month days in the week only', () => {
  // Tue Dec 1 2026: week started Mon Nov 30
  const entries = [{ clientName: 'A', dateAdded: '11/30/26' }];
  const { rows } = buildMeetingsScorecard({ entries, clientNames: ['A'], isEmail, today: new Date(2026, 11, 1) });
  assert.equal(rows[0].emailWeek, 1);
  assert.equal(rows[0].emailMonth, 0);
});

test('resolveName maps tracker spellings onto the client', () => {
  const entries = [{ clientName: 'coastal', dateAdded: '11/5/26' }];
  const { rows } = buildMeetingsScorecard({
    entries, clientNames: ['Coastal Lawn Care'], isEmail, today,
    resolveName: n => (n.toLowerCase().startsWith('coastal') ? 'Coastal Lawn Care' : n),
  });
  assert.equal(rows[0].emailMonth, 1);
});

test('pace status', () => {
  // Nov 23: 8 × 23/30 ≈ 6.13 expected
  assert.equal(paceStatus(7, 6.13), 'ahead');
  assert.equal(paceStatus(6, 6.13), 'close');
  assert.equal(paceStatus(4, 6.13), 'behind');
});

// Cold Calling → Manager "All meetings" column
test('all meetings this week = cold-call booked (Manager count) + email (scorecard emailWeek), never the tracker cold-call rows', () => {
  const now = new Date(2026, 11, 1); // Tue Dec 1 2026, week Mon Nov 30 – Sun Dec 6
  const entries = [
    { clientName: 'Gm Landscaping & Design', dateAdded: '11/30/26' },
    { clientName: 'gm landscaping & design', dateAdded: '12/1/26' },                      // other spelling, resolved
    { clientName: 'ManageMowed', dateAdded: '12/1/26', leadSource: 'cold_call' },          // pushed cold call: already in bookedWeek
    { clientName: 'Timesavers Tampa', dateAdded: '11/29/26' },                             // last week
    { clientName: 'Timesavers Tampa', dateAdded: '12/3/26' },                              // future-dated, ignored like Analysis
    { clientName: 'Someone Else', dateAdded: '12/1/26' },                                  // not in the table
  ];
  const clients = [
    { name: 'ManageMowed', bookedWeek: 1 },
    { name: 'Woody\'s Landcare LLC', bookedWeek: 1 },                                      // booked, not pushed yet
    { name: 'Gm Landscaping & Design', bookedWeek: 0 },
    { name: 'Timesavers Tampa', bookedWeek: 2 },
    { name: 'Quiet Client', bookedWeek: 0 },
  ];
  const resolveName = n => clients.map(c => c.name).find(c => c.toLowerCase() === String(n).toLowerCase()) || n;
  const out = allMeetingsThisWeek({ clients, entries, isEmail, resolveName, today: now });
  assert.deepEqual([...out].map(([n, v]) => [n, v.coldCall, v.email, v.total]), [
    ['ManageMowed', 1, 0, 1],
    ['Woody\'s Landcare LLC', 1, 0, 1],
    ['Gm Landscaping & Design', 0, 2, 2],
    ['Timesavers Tampa', 2, 0, 2],
    ['Quiet Client', 0, 0, 0],
  ]);
  // The email part is the scorecard's own emailWeek, and the cold-call part is bookedWeek untouched.
  const { rows } = buildMeetingsScorecard({ entries, clientNames: clients.map(c => c.name), isEmail, resolveName, today: now });
  for (const r of rows) {
    assert.equal(out.get(r.name).email, r.emailWeek);
    assert.equal(out.get(r.name).coldCall, clients.find(c => c.name === r.name).bookedWeek);
  }
});

test('all meetings: one rep\'s subset gives the same numbers as the all-clients table, and inputs are left alone', () => {
  const now = new Date(2026, 11, 1);
  const entries = [{ clientName: 'A', dateAdded: '12/1/26' }, { clientName: 'B', dateAdded: '11/30/26' }];
  const all = [{ name: 'A', bookedWeek: 1 }, { name: 'B', bookedWeek: 0 }];
  const frozen = JSON.stringify(all);
  const whole = allMeetingsThisWeek({ clients: all, entries, isEmail, today: now });
  const part = allMeetingsThisWeek({ clients: [all[1]], entries, isEmail, today: now });
  assert.deepEqual(part.get('B'), whole.get('B'));
  assert.equal(whole.get('A').total, 2);
  assert.equal(part.has('A'), false);
  assert.equal(JSON.stringify(all), frozen);
  assert.equal(allMeetingsThisWeek({ clients: [], entries, isEmail, today: now }).size, 0);
});

test('month meetings = cold-call booked this month (bookedMonth) + email this month (scorecard emailMonth)', () => {
  const now = new Date(2026, 11, 9); // Wed Dec 9 2026, week Mon Dec 7 – Sun Dec 13
  const entries = [
    { clientName: 'A', dateAdded: '12/1/26' },                               // this month, last week
    { clientName: 'A', dateAdded: '12/8/26' },                               // this month, this week
    { clientName: 'A', dateAdded: '11/30/26' },                              // last month
    { clientName: 'A', dateAdded: '12/20/26' },                              // future-dated, ignored
    { clientName: 'A', dateAdded: '12/2/26', leadSource: 'cold_call' },      // pushed cold call: already in bookedMonth
  ];
  const out = allMeetingsThisWeek({ clients: [{ name: 'A', bookedWeek: 1, bookedMonth: 3 }, { name: 'B', bookedWeek: 0 }], entries, isEmail, today: now });
  assert.deepEqual(out.get('A'), { coldCall: 1, email: 1, total: 2, coldCallMonth: 3, emailMonth: 2, totalMonth: 5 });
  assert.deepEqual(out.get('B'), { coldCall: 0, email: 0, total: 0, coldCallMonth: 0, emailMonth: 0, totalMonth: 0 });
});
