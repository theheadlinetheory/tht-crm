// ═══════════════════════════════════════════════════════════
// SHARED CALENDAR — clients whose meetings land on one person's calendar (Lars, 2026-12-01)
// ═══════════════════════════════════════════════════════════
// Timesavers Tampa and Timesavers Orlando are two clients (own column, campaigns, cap) with one owner who
// does every estimate himself. A rep booking for Orlando has to see Tampa's meetings, or he gets
// double-booked. clients.calendar_group links them: same non-blank value (trimmed, any case) = same calendar.
// A client with no value shares with nobody, so everything below returns exactly what it did before.
//
// Scope is what a rep sees WHEN BOOKING, nothing else: caps, counts, the Lead Tracker, billing and the
// board columns stay per client. Every screen that lists "meetings on this client's calendar" calls
// calendarAppointments() (board data) or reads the client_calendar_appointments RPC (same rule in SQL,
// migration 20261201000100) and tags the rows with splitCalendarRows(). DOM-free for node tests.
import { upcomingClientAppointments } from './deal-appointment.js?v=20261203110022';

const groupKey = c => String((c && (c.calendarGroup ?? c.calendar_group)) || '').trim().toLowerCase();

// The client itself first, then every other client in its calendar group. No group → [clientName].
export function calendarClientNames(clients, clientName) {
  const list = clients || [];
  const g = groupKey(list.find(c => c.name === clientName));
  if (!g) return [clientName];
  return [clientName, ...new Set(list.filter(c => c.name !== clientName && groupKey(c) === g).map(c => c.name))];
}

// Upcoming meetings on the calendar clientName books into. Rows of another client carry sharedFrom (its name).
export function calendarAppointments(appts, deals, clients, clientName, today, tracker) {
  const names = calendarClientNames(clients, clientName);
  const own = upcomingClientAppointments(appts, deals, clientName, today, tracker);
  if (names.length === 1) return own;
  const rows = [...own];
  for (const n of names.slice(1)) {
    for (const a of upcomingClientAppointments(appts, deals, n, today, tracker)) rows.push({ ...a, sharedFrom: n });
  }
  return rows.sort((a, b) => (a.apptDate + (a.apptTime || '')).localeCompare(b.apptDate + (b.apptTime || '')));
}

// " · Timesavers Tampa" after a meeting that belongs to another client on the same calendar; '' for its own.
export const sharedSuffix = a => (a && a.sharedFrom ? ' · ' + a.sharedFrom : '');

// Rows from the client_calendar_appointments RPC ({client_name, appt_date, …}): the client's own rows pass
// through; another client's are kept only while still upcoming (the past stays per client) and get sharedFrom.
// apptIso(row) → 'YYYY-MM-DD' or ''.
export function splitCalendarRows(rows, clientName, today, apptIso) {
  const out = [];
  for (const r of rows || []) {
    const from = r.client_name || clientName;
    if (from === clientName) { out.push(r); continue; }
    const d = apptIso(r);
    if (d && d >= today) out.push({ ...r, sharedFrom: from });
  }
  return out;
}

// PostgREST's answer when the RPC is not in the database yet (migration not applied): fall back to the old one.
export function isMissingRpc(error) {
  return !!error && (error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message || ''));
}
