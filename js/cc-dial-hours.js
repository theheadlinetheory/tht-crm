// ═══════════════════════════════════════════════════════════
// CC DIAL HOURS — when the dials were made and which hours book meetings. Import-free and pure
// (tested by scripts/test-cc-dial-hours.mjs); the screen is cc-dial-times.js.
//
// A dial's hour can be read on two clocks:
//   prospect  the time at the property being called = the dial read in its client's time zone (a client's lists are
//             properties in its own service area; cold_calls carries no time zone per number). This is the one that
//             answers "when should we call".
//   eastern   the dialer's clock (JustCall days are Eastern, like the Scorecard and the Acquisition timeline).
// A booked meeting sits in the hour of the dial that booked it, so a rate is meetings ÷ dials of that same hour.
// ═══════════════════════════════════════════════════════════

export const EASTERN = 'America/New_York';
/** The Manager table's folded zone label → IANA zone. Anything else (no client, zone not set) reads as Eastern. */
export const ZONE_IANA = { Eastern: EASTERN, Central: 'America/Chicago', Mountain: 'America/Denver', Pacific: 'America/Los_Angeles' };
export const ianaOf = (zoneLabel) => ZONE_IANA[zoneLabel] || EASTERN;

const _fmt = new Map();
function parts(ms, tz) {
  let f = _fmt.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }); _fmt.set(tz, f); }
  const [h, m] = f.format(new Date(ms)).split(':').map(Number);
  return { h: h % 24, m };
}
/** Hour of day (0–23) of an instant in a time zone. */
export const hourIn = (iso, tz) => parts(Date.parse(iso), tz).h;
/** Minutes after midnight of an instant (ms) in a time zone. */
export const minutesIn = (ms, tz) => { const p = parts(ms, tz); return p.h * 60 + p.m; };

/** '9a', '12p', '3p' */
export const hourLabel = (h) => `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;

/**
 * Dials, connections and meetings per hour of day.
 *   calls   [{ calledAt (ISO), connected (bool), meeting (bool), tz (IANA zone the hour is read in) }]
 * Returns { rows: [{ hour, dials, connects, meetings, rate }], total: { dials, connects, meetings, rate } } with one row
 * for every hour from the first to the last hour that has a dial (never narrower than 9a–5p), zeros included.
 * rate = meetings ÷ dials, null with no dials.
 */
export function hourTable(calls, opts = {}) {
  const by = new Map();
  for (const c of calls) {
    const h = hourIn(c.calledAt, c.tz || EASTERN);
    const r = by.get(h) || { hour: h, dials: 0, connects: 0, meetings: 0 };
    r.dials++; if (c.connected) r.connects++; if (c.meeting) r.meetings++;
    by.set(h, r);
  }
  return hourTableFromCounts([...by.values()], opts);
}

/**
 * The same table from counts that are already per hour: [{ hour, dials, connects, meetings }] (one entry per hour,
 * as cc-stats.js hourCounts builds them from the database's per-hour counts).
 */
export function hourTableFromCounts(counts, { minFrom = 9, minTo = 17 } = {}) {
  const by = new Map((counts || []).map((c) => [c.hour, c]));
  const hours = [...by.keys()];
  const lo = Math.min(minFrom, ...hours), hi = Math.max(minTo, ...hours);
  const rate = (r) => (r.dials ? r.meetings / r.dials : null);
  const rows = [];
  for (let h = lo; h <= hi; h++) { const r = by.get(h) || { hour: h, dials: 0, connects: 0, meetings: 0 }; rows.push({ ...r, rate: rate(r) }); }
  const total = rows.reduce((t, r) => ({ dials: t.dials + r.dials, connects: t.connects + r.connects, meetings: t.meetings + r.meetings }), { dials: 0, connects: 0, meetings: 0 });
  return { rows, total: { ...total, rate: rate(total) } };
}

/**
 * A work session as a slice of the day bar: left and width in % of the fromH → toH axis, read on the `tz` clock.
 * A session that runs past the end of the axis is cut there; one wholly outside it has width 0.
 */
export function barSlice(startMs, endMs, tz, fromH, toH) {
  const span = (toH - fromH) * 60;
  const pct = (min) => Math.min(100, Math.max(0, (min - fromH * 60) / span * 100));
  const a = minutesIn(startMs, tz);
  let b = minutesIn(endMs, tz);
  if (b < a) b = 24 * 60; // ran past midnight on this clock
  return { left: pct(a), width: Math.max(0, pct(b) - pct(a)) };
}

const DAY_MS = 864e5;
const addDays = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
/** The Monday of the week a day falls in (weeks run Monday → Sunday, like the rest of Cold Calling). */
export const mondayOf = (day) => addDays(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));
/** { from, to } (inclusive days) for a period chip, anchored on the picked day. 'all' = no lower bound. */
export function periodRange(key, day) {
  if (key === 'day') return { from: day, to: day };
  if (key === 'week') { const m = mondayOf(day); return { from: m, to: addDays(m, 6) }; }
  if (key === '30') return { from: addDays(day, -29), to: day };
  if (key === '90') return { from: addDays(day, -89), to: day };
  return { from: '', to: day };
}
export { addDays };
