// ═══════════════════════════════════════════════════════════
// SDR METRICS — the SDR Scorecard math. Import-free and pure (tested by
// scripts/test-sdr-metrics.mjs).
//
// calls    { agentId, calledAt (ISO UTC), durationS, disposition (cold_calls.outcome), day? (ET) } ← cold_calls
// seats    { agentId, setter, targetDials }              ← sdr_seats
// bookings { setter, day: 'YYYY-MM-DD' }                              ← Lead Tracker cold calls
//
// Active time: calls whose gap (next start − previous end) is ≤ GAP_MIN form one stretch;
// a stretch runs from its first call's start to its last call's end. Longer gaps are breaks
// (shown for context only — the scorecard is judged on dials, connects and bookings).
// ═══════════════════════════════════════════════════════════

export const GAP_MIN = 15;
// Same rule as the Cold Calling tab: someone picked up (cold_calls.outcome codes).
const NOT_CONNECTED = new Set(['no_answer', 'voicemail', 'bad_number', 'desk_dq']);
const HOUR_MS = 36e5;
const MIN_MS = 6e4;

const ET_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
export const etDay = (isoUtc) => ET_DAY.format(new Date(isoUtc));
// Callers may set `day` once per call (it is the hot path on every render).
const dayOf = (c) => c.day || etDay(c.calledAt);

const ratio = (a, b) => (b ? a / b : 0);

/** Calls grouped into work sessions: a gap (next start − previous end) over GAP_MIN starts a new one.
 *  Each session: { startMs, endMs, dials, kind } — kind = the kind ('client' / 'acquisition') of most of its dials. */
export function sessionsOf(calls) {
  const sorted = calls.map((c) => ({ ...c, t: Date.parse(c.calledAt) })).sort((a, b) => a.t - b.t);
  const out = [];
  let cur = null;
  for (const c of sorted) {
    const end = c.t + (c.durationS || 0) * 1000;
    if (!cur || (c.t - cur.endMs) / MIN_MS > GAP_MIN) {
      cur = { startMs: c.t, endMs: end, dials: 0, kinds: {}, last: c };
      out.push(cur);
    }
    cur.endMs = Math.max(cur.endMs, end);
    cur.dials++;
    cur.kinds[c.kind || 'client'] = (cur.kinds[c.kind || 'client'] || 0) + 1;
    cur.last = c;
  }
  return out.map(({ kinds, last, ...x }) => ({ ...x, kind: Object.entries(kinds).sort((a, b) => b[1] - a[1])[0][0], last }));
}

export const CALLING_NOW_MIN = 5;

/** Who is calling now: per agent who dialed today (ET), calling = their last dial ended within CALLING_NOW_MIN.
 *  callsByAgent: Map<agent, calls[]> (calls carry calledAt, durationS, kind, campaign). Calling first, then latest dial. */
export function callingNow(callsByAgent, nowMs) {
  const today = etDay(new Date(nowMs).toISOString());
  const out = [];
  for (const [agent, calls] of callsByAgent) {
    const todays = calls.filter((c) => dayOf(c) === today);
    if (!todays.length) continue;
    const s = sessionsOf(todays);
    const cur = s[s.length - 1];
    // Every campaign dialed today, most recent first, with dial count and first/last dial (Manager status, Lars 2026-12-08).
    const byCamp = new Map();
    for (const c of todays) {
      const t = Date.parse(c.calledAt), k = c.campaign || '(no campaign)';
      const g = byCamp.get(k) || { campaign: k, dials: 0, firstMs: t, lastMs: t };
      g.dials++; g.firstMs = Math.min(g.firstMs, t); g.lastMs = Math.max(g.lastMs, t);
      byCamp.set(k, g);
    }
    out.push({
      campaigns: [...byCamp.values()].sort((a, b) => b.lastMs - a.lastMs),
      agent, calling: nowMs - cur.endMs <= CALLING_NOW_MIN * MIN_MS, lastMs: cur.endMs,
      sessionStartMs: cur.startMs, sessionDials: cur.dials, lastCampaign: cur.last.campaign || '', lastKind: cur.last.kind || 'client',
    });
  }
  return out.sort((a, b) => Number(b.calling) - Number(a.calling) || b.lastMs - a.lastMs);
}

export function dayStats(calls) {
  const sorted = calls.map((c) => ({ ...c, t: Date.parse(c.calledAt) })).sort((a, b) => a.t - b.t);
  const sessions = sessionsOf(calls);
  const breaks = { count: sessions.length - (sessions.length ? 1 : 0), minutes: 0, longestMin: 0 };
  for (let i = 1; i < sessions.length; i++) {
    const gap = Math.round((sessions[i].startMs - sessions[i - 1].endMs) / MIN_MS);
    breaks.minutes += gap;
    breaks.longestMin = Math.max(breaks.longestMin, gap);
  }
  const activeMs = sessions.reduce((sum, x) => sum + (x.endMs - x.startMs), 0);
  return {
    dials: sorted.length,
    firstAt: sorted.length ? sorted[0].calledAt : null,
    lastAt: sorted.length ? sorted[sorted.length - 1].calledAt : null,
    activeH: activeMs / HOUR_MS,
    breaks,
    talkH: sorted.reduce((s, c) => s + (c.durationS || 0), 0) / 3600,
    connects: sorted.filter((c) => !NOT_CONNECTED.has(c.disposition || '')).length,
  };
}

// Rates shared by a day row and the totals row.
function rates({ dials, connects, booked, activeH }) {
  return {
    dialsPerActiveH: ratio(dials, activeH),
    connectRate: ratio(connects, dials),
    dialsPerBooking: booked ? dials / booked : null,
    connToBook: ratio(booked, connects),
  };
}

function dayRow(day, calls, booked, seat) {
  const s = dayStats(calls);
  return { day, ...s, booked, underTarget: s.dials < seat.targetDials, ...rates({ ...s, booked }) };
}

function totalsOf(days, seat) {
  const sum = (k) => days.reduce((s, d) => s + d[k], 0);
  const dialDays = days.filter((d) => d.dials > 0).length;
  const t = {
    dialDays,
    dials: sum('dials'), connects: sum('connects'), booked: sum('booked'),
    activeH: sum('activeH'), talkH: sum('talkH'),
    breakCount: days.reduce((s, d) => s + d.breaks.count, 0),
    breakMin: days.reduce((s, d) => s + d.breaks.minutes, 0),
  };
  t.dialsPerDay = ratio(t.dials, dialDays);
  t.activeHPerDay = ratio(t.activeH, dialDays);
  return { ...t, ...rates(t) };
}

// Group values by key into a Map of arrays.
function groupBy(items, keyOf) {
  const m = new Map();
  items.forEach((x) => { const k = keyOf(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); });
  return m;
}

export function scorecard({ calls, seats, bookings, from, to }) {
  const inRange = (day) => day >= from && day <= to;
  return seats.map((seat) => {
    const mine = calls.filter((c) => String(c.agentId) === String(seat.agentId));
    const callsByDay = groupBy(mine.filter((c) => inRange(dayOf(c))), dayOf);
    const booked = groupBy(bookings.filter((b) => b.setter === seat.setter && inRange(b.day)), (b) => b.day);
    const days = [...new Set([...callsByDay.keys(), ...booked.keys()])].sort()
      .map((day) => dayRow(day, callsByDay.get(day) || [], (booked.get(day) || []).length, seat));
    return { setter: seat.setter, targetDials: seat.targetDials, days, totals: totalsOf(days, seat) };
  });
}
