// Cold Calling leaderboard rules (Lars + Aidan, 2026-12-18, after the Leevi roundtable). Import-free so node can test
// it: scripts/test-cc-leaderboard.mjs.
//   - The board is ranked on meetings booked and nothing else. Reps see only that number: nobody compares dials.
//   - Managers (admins) are not on the board. Their dials still count everywhere else.
//   - It is read out on the SDR check-in call: yesterday's numbers Tuesday–Thursday, the whole week on Friday.

const iso = d => d.toISOString().slice(0, 10);
const noon = s => new Date(s + 'T12:00:00');
const addDays = (s, n) => { const d = noon(s); d.setDate(d.getDate() + n); return iso(d); };
const weekStart = s => addDays(s, -((noon(s).getDay() + 6) % 7));

/** The working day before this one: Monday looks back to Friday, the weekend to Friday too. */
export function previousWorkday(today) {
  let d = addDays(today, -1);
  while ([0, 6].includes(noon(d).getDay())) d = addDays(d, -1);
  return d;
}

/** The periods the board can show, each with inclusive from / to dates. */
export function boardPeriods(today) {
  const wk = weekStart(today), y = previousWorkday(today), month = today.slice(0, 8) + '01';
  return [
    { key: 'yesterday', label: 'Yesterday', from: y, to: y },
    { key: 'week', label: 'This week', from: wk, to: today },
    { key: 'lastWeek', label: 'Last week', from: addDays(wk, -7), to: addDays(wk, -1) },
    { key: 'month', label: 'This month', from: month, to: today },
  ];
}

/** Who is ranked: every dialer and SDR login that is not an admin. */
export function boardEmails(emails, users) {
  const admins = new Set((users || []).filter(u => u.role === 'admin').map(u => (u.email || '').toLowerCase()));
  return emails.filter(e => e && !admins.has(e.toLowerCase()));
}

/** Rows ({ name, booked, ... }) ranked on meetings booked. Equal meetings share a place; the next place skips. */
export function rankByBooked(rows) {
  const sorted = [...rows].sort((a, b) => b.booked - a.booked || a.name.localeCompare(b.name));
  let place = 0;
  return sorted.map((r, i) => {
    if (i === 0 || r.booked !== sorted[i - 1].booked) place = i + 1;
    return { ...r, place };
  });
}
