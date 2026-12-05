// ═══════════════════════════════════════════════════════════
// SDR TIMELINE — when each SDR was dialing on one day: a 6am–9pm ET axis, one row per SDR, a bar per work session
// (sdr-metrics sessionsOf, 15-min gap rule). Client sessions purple, acquisition teal. Used by Cold Calling →
// Acquisition (acquisition only) and the SDR Scorecard (both kinds, admins).
// ═══════════════════════════════════════════════════════════
import { esc } from './utils.js?v=20261204161026';

const FROM_H = 6, TO_H = 21;
const COLOR = { client: '#7c3aed', acquisition: '#0891b2' };
const ET_HM = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
const ET_LABEL = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });

/** Minutes after ET midnight. */
function etMinutes(ms) {
  const [h, m] = ET_HM.format(new Date(ms)).split(':').map(Number);
  return h * 60 + m;
}
const pctOf = (min) => Math.min(100, Math.max(0, (min - FROM_H * 60) / ((TO_H - FROM_H) * 60) * 100));

/** sessionsByName: Map<SDR name, sessions[]> (sessionsOf output, one day). */
export function renderTimeline(sessionsByName) {
  if (!sessionsByName.size) return '<div style="font-size:12px;color:#94a3b8">No dials that day.</div>';
  const hours = Array.from({ length: TO_H - FROM_H + 1 }, (_, i) => FROM_H + i);
  const axis = hours.map((h) => `<span style="position:absolute;left:${pctOf(h * 60)}%;transform:translateX(-50%);font-size:10px;color:#94a3b8">${h % 12 || 12}${h < 12 ? 'a' : 'p'}</span>`).join('');
  const grid = hours.map((h) => `<span style="position:absolute;left:${pctOf(h * 60)}%;top:0;bottom:0;border-left:1px solid #eef2f7"></span>`).join('');
  const rows = [...sessionsByName].map(([name, sessions]) => {
    const bars = sessions.map((s) => {
      const a = pctOf(etMinutes(s.startMs)), b = pctOf(etMinutes(s.endMs));
      const title = `${ET_LABEL.format(new Date(s.startMs))}–${ET_LABEL.format(new Date(s.endMs))} ET · ${s.dials} dials · ${s.kind}`;
      return `<span title="${esc(title)}" style="position:absolute;left:${a}%;width:max(${b - a}%,3px);top:4px;bottom:4px;border-radius:3px;background:${COLOR[s.kind] || COLOR.client}"></span>`;
    }).join('');
    return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
      <div style="width:120px;font-size:12px;font-weight:600;color:#334155;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(name)}</div>
      <div style="flex:1;position:relative;height:22px;background:#fff;border:1px solid var(--border);border-radius:4px">${grid}${bars}</div></div>`;
  }).join('');
  const legend = Object.entries(COLOR).map(([k, c]) => `<span style="display:inline-flex;align-items:center;gap:4px;margin-right:10px"><span style="width:10px;height:10px;border-radius:2px;background:${c}"></span>${k}</span>`).join('');
  return `${rows}<div style="display:flex;gap:8px"><div style="width:120px"></div><div style="flex:1;position:relative;height:14px">${axis}</div></div>
    <div style="font-size:11px;color:#64748b;margin-top:6px">${legend}· hover a bar for its times and dials (ET)</div>`;
}
