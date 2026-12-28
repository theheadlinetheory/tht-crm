// ═══════════════════════════════════════════════════════════
// CC DIAL TIMES — Cold Calling → Manager (Aidan, 2026-12-15): "what time of day each SDR was dialing, a bar with a
// blue section when they were calling", and under it which hours of the day book meetings.
//
//   When they were dialing   one row per rep for the picked day, a 6am–9pm Eastern bar, a blue slice per work session
//                            (sdr-metrics sessionsOf, the 15-minute gap rule). Acquisition sessions in teal.
//   Meetings booked by hour  dials, connections, meetings and meetings ÷ dials for each hour of the day, over a period
//                            that ends on the picked day, for every rep or one. Hours read at the prospect (the dial in
//                            its client's time zone) or on the Eastern clock.
//
// The dials, the connection rule and "a meeting" are the Manager tab's own, so a period here adds up to the Reps table
// for the same days. The database hands over one day's dials for the bars and the per-hour counts for the table
// (cold-calling-tab.js asks for them when a day or period is picked). Math: cc-dial-hours.js and cc-stats.js (tested).
// ═══════════════════════════════════════════════════════════
import { esc } from './utils.js?v=20261231100200';
import { render } from './render.js?v=20261231100200';
import { registerActions } from './delegate.js?v=20261231100200';
import { sessionsOf } from './sdr-metrics.js?v=20261231100200';
import { EASTERN, hourLabel, hourTableFromCounts, barSlice, periodRange, addDays } from './cc-dial-hours.js?v=20261231100200';
import { hourCounts } from './cc-stats.js?v=20261231100200';

const FROM_H = 6, TO_H = 21;
const COLOR = { client: '#2563eb', acquisition: '#0891b2' };
const KIND_LABEL = { client: 'Client', acquisition: 'Acquisition' };
const PERIODS = [['day', 'Day'], ['week', 'Week'], ['30', '30 days'], ['90', '90 days'], ['all', 'All']];
const CLOCKS = [['prospect', 'Prospect time'], ['eastern', 'Eastern']];
const ET_LABEL = new Intl.DateTimeFormat('en-US', { timeZone: EASTERN, hour: 'numeric', minute: '2-digit' });
const th = 'padding:6px 8px;text-align:right;font-weight:600;color:#64748b;font-size:11px;white-space:nowrap';
const td = 'padding:7px 8px;border-top:1px solid #e2e8f0;font-size:12px;text-align:right;font-variant-numeric:tabular-nums';

const ui = { day: '', period: 'all', rep: '', clock: 'prospect' };
let _today = '';
registerActions({
  // el.min = the first dial's day: a half-typed year is not a day.
  ccDialDay(el) { const v = el.value || ''; if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v <= _today && v >= (el.min || '')) { ui.day = v === _today ? '' : v; render(); } },
  ccDialShift(el) { const d = addDays(ui.day || _today, Number(el.dataset.d)); if (d <= _today) { ui.day = d === _today ? '' : d; render(); } },
  ccDialPeriod(el) { ui.period = el.dataset.p; render(); },
  ccDialClock(el) { ui.clock = el.dataset.c; render(); },
  ccDialRep(el) { ui.rep = el.value || ''; render(); },
});

const chip = (action, attr, value, label, on, disabled = false) => `<button data-action="${action}" data-${attr}="${value}" ${disabled ? 'disabled' : ''} style="padding:4px 10px;font-size:11px;font-weight:600;font-family:var(--font);cursor:${disabled ? 'default' : 'pointer'};border:none;border-radius:6px;margin-left:4px;background:${on ? 'var(--purple)' : '#e2e8f0'};color:${on ? '#fff' : disabled ? '#cbd5e1' : '#475569'}">${label}</button>`;
const fmtDay = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });

const waitNote = (d) => (d && d.error ? `<div style="font-size:12px;color:#dc2626">Couldn't load these dials: ${esc(d.error)}</div>` : '<div style="font-size:12px;color:#94a3b8">Loading…</div>');

function barsHtml(day, dials, acqCalls, nameOf) {
  if (!dials || dials.error) return waitNote(dials);
  // Rows: every rep who dialed in that day's week (the Reps table's rule), so a rep who was off that day shows an empty bar.
  const byRep = new Map();
  const row = (email) => { if (!byRep.has(email)) byRep.set(email, []); return byRep.get(email); };
  for (const e of dials.weekEmails) if (e) row(e);
  for (const c of dials.calls) if (c.e) row(c.e).push({ calledAt: c.t, durationS: c.s, kind: 'client' });
  const lo = addDays(day, -1), hi = addDays(day, 2); // only instants near the day are worth an Eastern-day lookup
  for (const c of acqCalls) if (c.email && c.calledAt >= lo && c.calledAt < hi && c.day === day) row(c.email).push({ calledAt: c.calledAt, durationS: c.durationS, kind: 'acquisition' });
  if (!byRep.size) return '<div style="font-size:12px;color:#94a3b8">No dials that week.</div>';
  const hours = Array.from({ length: TO_H - FROM_H + 1 }, (_, i) => FROM_H + i);
  const at = (h) => (h - FROM_H) / (TO_H - FROM_H) * 100;
  const axis = hours.map((h) => `<span style="position:absolute;left:${at(h)}%;transform:translateX(-50%);font-size:10px;color:#94a3b8">${hourLabel(h)}</span>`).join('');
  const grid = hours.map((h) => `<span style="position:absolute;left:${at(h)}%;top:0;bottom:0;border-left:1px solid #eef2f7"></span>`).join('');
  const kinds = new Set();
  const rows = [...byRep].map(([email, mine]) => ({ name: nameOf(email), sessions: sessionsOf(mine) })).sort((a, b) => a.name.localeCompare(b.name)).map(({ name, sessions }) => {
    const bars = sessions.map((s) => {
      kinds.add(s.kind);
      const { left, width } = barSlice(s.startMs, s.endMs, EASTERN, FROM_H, TO_H);
      const title = `${ET_LABEL.format(new Date(s.startMs))} – ${ET_LABEL.format(new Date(s.endMs))} ET · ${s.dials} dial${s.dials === 1 ? '' : 's'}${s.kind === 'acquisition' ? ' · acquisition' : ''}`;
      return `<span title="${esc(title)}" style="position:absolute;left:${left}%;width:max(${width}%,3px);top:4px;bottom:4px;border-radius:3px;background:${COLOR[s.kind] || COLOR.client}"></span>`;
    }).join('');
    const dials = sessions.reduce((n, s) => n + s.dials, 0);
    return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
      <div style="width:130px;font-size:12px;font-weight:600;color:#334155;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(name)}</div>
      <div style="flex:1;position:relative;height:22px;background:#fff;border:1px solid var(--border);border-radius:4px">${grid}${bars}</div>
      <div style="width:44px;font-size:12px;font-weight:700;color:${dials ? '#0f172a' : '#cbd5e1'};text-align:right;font-variant-numeric:tabular-nums" title="Dials that day">${dials}</div></div>`;
  }).join('');
  const legend = kinds.has('acquisition') ? `<div style="font-size:11px;color:#64748b;margin-top:6px;margin-left:138px">${['client', 'acquisition'].map((k) => `<span style="display:inline-flex;align-items:center;gap:4px;margin-right:12px"><span style="width:10px;height:10px;border-radius:2px;background:${COLOR[k]}"></span>${KIND_LABEL[k]}</span>`).join('')}</div>` : '';
  return `${rows}<div style="display:flex;gap:8px"><div style="width:130px"></div><div style="flex:1;position:relative;height:14px">${axis}</div><div style="width:44px"></div></div>${legend}`;
}

function hoursHtml(hours) {
  if (!hours || hours.error) return waitNote(hours);
  const counts = hourCounts({ rows: hours.rows, meets: hours.meets, clock: ui.clock, rep: ui.rep });
  if (!counts.some((c) => c.dials)) return '<div style="font-size:12px;color:#94a3b8">No dials in this period.</div>';
  const t = hourTableFromCounts(counts);
  const best = Math.max(0, ...t.rows.map((r) => r.rate || 0));
  const pct = (v) => (v == null ? '—' : (v * 100).toFixed(1) + '%');
  const line = (label, cell, bold = false) => `<tr><td style="${td};text-align:left;color:#64748b;white-space:nowrap${bold ? ';font-weight:700;color:#0f172a' : ''}">${label}</td>${t.rows.map((r) => cell(r, false)).join('')}${cell(t.total, true)}</tr>`;
  const num = (v, strong) => `<td style="${td};color:${v ? '#0f172a' : '#cbd5e1'}${strong ? ';font-weight:700;border-left:1px solid #e2e8f0' : ''}">${v.toLocaleString('en-US')}</td>`;
  const rateCell = (r, total) => {
    const share = !total && best && r.rate ? r.rate / best : 0;
    const top = !total && best > 0 && r.rate === best;
    return `<td title="${r.meetings} of ${r.dials} dials" style="${td};font-weight:${top || total ? 800 : 600};color:${r.rate ? '#1e3a8a' : '#cbd5e1'};background:${share ? `rgba(37,99,235,${(0.08 + 0.3 * share).toFixed(2)})` : 'transparent'}${total ? ';border-left:1px solid #e2e8f0' : ''}">${pct(r.rate)}</td>`;
  };
  return `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--border);border-radius:8px"><thead><tr><th style="${th};text-align:left"></th>
    ${t.rows.map((r) => `<th style="${th}">${hourLabel(r.hour)}</th>`).join('')}<th style="${th};border-left:1px solid #e2e8f0">All day</th></tr></thead><tbody>
    ${line('Dials', (r, tot) => num(r.dials, tot))}${line('Connections', (r, tot) => num(r.connects, tot))}${line('Meetings booked', (r, tot) => num(r.meetings, tot))}${line('Booking rate', rateCell, true)}
    </tbody></table></div>`;
}

/**
 * The two Manager sections.
 *   section   cold-calling-tab's section(title, body, right)
 *   dayDials  (day) → { weekEmails, calls: [{ e, t, s }] } for that day's bars; null while loading, { error } on failure
 *   hours     ({ from, to }) → { rows (per rep and hour, both clocks), meets } for the table; null / { error } likewise
 *   firstDay  the first day with a dial ('' when there is none): the day picker cannot go before it
 *   acqCalls  acquisition dials that only draw on the bar: [{ email, calledAt, day, durationS }]
 *   reps      [{ email, name }] for the rep dropdown; nameOf(email) names a bar row
 */
export function renderDialTimes({ section, dayDials, hours, firstDay, acqCalls, reps, nameOf, today }) {
  _today = today;
  const day = ui.day && ui.day <= today ? ui.day : today;
  if (ui.rep && !reps.some((r) => r.email === ui.rep)) ui.rep = '';
  const range = periodRange(PERIODS.some(([k]) => k === ui.period) ? ui.period : 'all', day);
  const first = firstDay && firstDay < day ? firstDay : day;
  const from = range.from && range.from > first ? range.from : first;
  const to = range.to > today ? today : range.to; // this week runs to Sunday; the title stops at today
  const dayCtl = `<div style="display:flex;align-items:center">${chip('ccDialShift', 'd', -1, '‹', false)}
    <input type="date" data-action="ccDialDay" value="${esc(day)}" min="${esc(first)}" max="${esc(today)}" required style="font-size:11px;padding:3px 6px;margin-left:4px;border:1px solid var(--border);border-radius:6px;font-family:var(--font)">
    ${chip('ccDialShift', 'd', 1, '›', false, day >= today)}</div>`;
  const hourCtl = `<div style="display:flex;align-items:center;flex-wrap:wrap;justify-content:flex-end;gap:2px">
    <select data-action="ccDialRep" style="width:150px;padding:4px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px"><option value="">All reps</option>${reps.map((r) => `<option value="${esc(r.email)}" ${ui.rep === r.email ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
    <span style="width:6px"></span>${PERIODS.map(([k, label]) => chip('ccDialPeriod', 'p', k, label, ui.period === k)).join('')}
    <span style="width:6px"></span>${CLOCKS.map(([k, label]) => chip('ccDialClock', 'c', k, label, ui.clock === k)).join('')}</div>`;
  return section(`When they were dialing · ${esc(fmtDay(day))} (Eastern)`, barsHtml(day, dayDials(day), acqCalls, nameOf), dayCtl)
    + section(`Meetings booked by hour of day · ${esc(from === to ? fmtDay(from) : fmtDay(from) + ' – ' + fmtDay(to))}`, hoursHtml(hours(range)), hourCtl);
}
