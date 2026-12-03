// ═══════════════════════════════════════════════════════════
// SDR TIME — which "time logged" a day shows. JustCall's own record (sdr_time_daily, from sdr-time-sync) is the truth:
// active = time a campaign was running minus paused. It refreshes every 4 h, so until it has synced after the SDR's
// last dial that day and counts all that day's dials, the dial-based estimate (sdr-metrics dayStats, 15-min gap rule) stands in, labelled.
// Pure; tested by scripts/test-sdr-time.mjs.
// ═══════════════════════════════════════════════════════════
import { dayStats } from './sdr-metrics.js?v=20261203074010';

const lastDialMs = (calls) => calls.reduce((m, c) => Math.max(m, Date.parse(c.calledAt) + (c.durationS || 0) * 1000), 0);

/** row: a sdr_time_daily row or null; calls: that SDR's dials that day; targetHours: their seat's, if any. */
export function timeForDay({ row, calls, targetHours }) {
  const targetS = targetHours ? targetHours * 3600 : null;
  // Our sync stamps synced_at hourly, but JustCall itself refreshes every 4 h: until its dial count has caught up
  // with our call log, its time figures are partial — use the estimate.
  if (row && Date.parse(row.synced_at) > lastDialMs(calls) && (row.dials ?? 0) >= calls.length) {
    return { source: 'justcall', activeS: Math.max(0, row.in_campaign_s - row.paused_s), pausedS: row.paused_s,
      talkS: row.talk_s, afterCallS: row.after_call_s, targetS };
  }
  return { source: 'estimate', activeS: Math.round(dayStats(calls).activeH * 3600), pausedS: null, talkS: null, afterCallS: null, targetS };
}

/** One SDR, one kind (client or acquisition), over a period. rows: Map<day, sdr_time_daily row>;
 *  callsByDay: Map<day, that SDR's dials of that kind>. Each day uses timeForDay; estimateDays says how many weren't JustCall's. */
export function timeTotals({ rows, callsByDay }) {
  const out = { activeS: 0, pausedS: 0, talkS: 0, afterCallS: 0, days: 0, estimateDays: 0 };
  for (const day of new Set([...rows.keys(), ...callsByDay.keys()])) {
    const t = timeForDay({ row: rows.get(day) || null, calls: callsByDay.get(day) || [] });
    out.days++;
    out.activeS += t.activeS;
    if (t.source === 'estimate') { out.estimateDays++; continue; }
    out.pausedS += t.pausedS;
    out.talkS += t.talkS;
    out.afterCallS += t.afterCallS;
  }
  return out;
}
