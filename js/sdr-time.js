// ═══════════════════════════════════════════════════════════
// SDR TIME — which "time logged" a day shows. JustCall's own record (sdr_time_daily, from sdr-time-sync) is the truth:
// active = time a campaign was running minus paused. It refreshes every 4 h, so until it has synced after the SDR's
// last dial that day, the dial-based estimate (sdr-metrics dayStats, 15-min gap rule) stands in, labelled.
// Pure; tested by scripts/test-sdr-time.mjs.
// ═══════════════════════════════════════════════════════════
import { dayStats } from './sdr-metrics.js?v=20261202161017';

const lastDialMs = (calls) => calls.reduce((m, c) => Math.max(m, Date.parse(c.calledAt) + (c.durationS || 0) * 1000), 0);

/** row: a sdr_time_daily row or null; calls: that SDR's dials that day; targetHours: their seat's, if any. */
export function timeForDay({ row, calls, targetHours }) {
  const targetS = targetHours ? targetHours * 3600 : null;
  if (row && Date.parse(row.synced_at) > lastDialMs(calls)) {
    return { source: 'justcall', activeS: Math.max(0, row.in_campaign_s - row.paused_s), pausedS: row.paused_s,
      talkS: row.talk_s, afterCallS: row.after_call_s, targetS };
  }
  return { source: 'estimate', activeS: Math.round(dayStats(calls).activeH * 3600), pausedS: null, talkS: null, afterCallS: null, targetS };
}
