// ═══════════════════════════════════════════════════════════
// SDR TEAM VIEW — the top of the SDR Scorecard: the whole team's results for the chosen
// period (1 booking every N dials, bookings per 150 dials), each rep on one line, the last
// 30 days as the average, and a weekly chart of bookings per 150 dials (hover a week for
// its numbers). Founders who dial have a seat too. No money, no clients: safe to show
// (e.g. in a hiring video). Input: scorecard() cards (sdr-metrics.js). Pure HTML, no state.
// ═══════════════════════════════════════════════════════════
import { esc } from './utils.js?v=20261208095254';

const DAY_TARGET = 150; // the daily dial minimum every seat is held to
const CARD = 'background:#fff;border-radius:10px;border:1px solid var(--border)';
const MUTED = 'color:var(--text-muted)';
const LABEL = `font-size:10px;${MUTED};text-transform:uppercase;font-weight:600`;
const BAR = '#a5b4fc', BAR_ON = '#4f46e5'; // one hue: other weeks / the week being looked at
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const n0 = (v) => Math.round(v).toLocaleString('en-US');
const n1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
const pct = (v) => `${Math.round(v * 100)}%`;
const md = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8))}`;

/** Team totals and the plain-word rates. */
export function teamOf(cards) {
  const t = cards.reduce((a, c) => ({ dials: a.dials + c.totals.dials, connects: a.connects + c.totals.connects, booked: a.booked + c.totals.booked }), { dials: 0, connects: 0, booked: 0 });
  return { ...t, ...ratesOf(t) };
}
function ratesOf({ dials, connects, booked }) {
  return {
    every: booked ? dials / booked : null,
    per150: dials ? (booked / dials) * DAY_TARGET : null,
    pickup: dials ? connects / dials : null,
  };
}

const kpi = (label, value, sub = '') => `<div style="${CARD};padding:10px 12px">
  <div style="${LABEL}">${label}</div>
  <div style="font-size:22px;font-weight:800;line-height:1.2;margin-top:2px">${value}</div>
  ${sub ? `<div style="font-size:11px;${MUTED}">${sub}</div>` : ''}
</div>`;

function repTable(rows, team, avg) {
  const th = 'padding:7px 12px;text-align:right;font-size:10px;color:var(--text-muted);text-transform:uppercase;font-weight:600';
  const td = 'padding:7px 12px;text-align:right;font-size:12px';
  const line = (name, r, style = '') => `<tr style="border-top:1px solid var(--border);${style}">
    <td style="${td};text-align:left">${name}</td>
    <td style="${td}">${n0(r.dials)}</td>
    <td style="${td}">${r.pickup === null ? '—' : pct(r.pickup)}</td>
    <td style="${td};font-weight:700">${n0(r.booked)}</td>
    <td style="${td}">${r.every === null ? '—' : n0(r.every)}</td>
    <td style="${td};font-weight:700">${r.per150 === null ? '—' : n1(r.per150)}</td>
  </tr>`;
  return `<div style="${CARD};padding:4px 0;overflow-x:auto"><table style="width:100%;border-collapse:collapse">
    <tr><th style="${th};text-align:left">Rep</th><th style="${th}">Dials</th><th style="${th}">Picked up</th><th style="${th}">Booked</th><th style="${th}">Dials per booking</th><th style="${th}">Booked per ${DAY_TARGET} dials</th></tr>
    ${rows.map((c) => line(esc(c.setter), { ...c.totals, ...ratesOf(c.totals) })).join('')}
    ${line('<b>Team</b>', team, 'background:#f8fafc;font-weight:700')}
    ${avg ? line(`<span style="${MUTED}">Team, last 30 days</span>`, avg, MUTED) : ''}
  </table></div>`;
}

/** Bars = team bookings per 150 dials each week; dashed line = the last-30-day average. Hover a week: its numbers. */
function weeklyChart(weeks, selMonday, thisMonday, avg) {
  const W = 720, H = 180, top = 22, bottom = 24, left = 34, right = 10;
  const slot = (W - left - right) / weeks.length, bw = Math.min(46, slot * 0.55);
  const vals = weeks.map((w) => w.team.per150 ?? 0);
  const max = Math.max(1, avg?.per150 ?? 0, ...vals) * 1.15;
  const y = (v) => H - bottom - (v / max) * (H - top - bottom);
  const ticks = [0, max / 2 / 1.15, max / 1.15].map((v) => Math.round(v * 2) / 2);
  let g = [...new Set(ticks)].map((v) => `<line x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}" stroke="#eef0f3"/>
    <text x="${left - 6}" y="${y(v) + 3}" text-anchor="end" font-size="10" fill="#94a3b8">${n1(v)}</text>`).join('');
  if (avg?.per150) {
    g += `<line x1="${left}" x2="${W - right}" y1="${y(avg.per150)}" y2="${y(avg.per150)}" stroke="#64748b" stroke-dasharray="4 4"/>`;
  }
  weeks.forEach((w, i) => {
    const cx = left + slot * i + slot / 2, v = w.team.per150, on = w.from === selMonday;
    const x = cx - bw / 2, yb = H - bottom;
    const bar = v ? `<path d="M${x},${yb} V${y(v) + 4} q0,-4 4,-4 H${x + bw - 4} q4,0 4,4 V${yb} Z" fill="${on ? BAR_ON : BAR}"/>` : '';
    const label = on && v ? `<text x="${cx}" y="${y(v) - 6}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text)">${n1(v)}</text>` : '';
    const tipY = Math.max(2, y(v ?? 0) - 56), tw = 168, tx = Math.min(Math.max(cx - tw / 2, 2), W - tw - 2);
    const lines = [
      `Week of ${md(w.from)}${w.from === thisMonday ? ' (so far)' : ''}`,
      `${n0(w.team.dials)} dials · ${n0(w.team.booked)} booked`,
      w.team.every ? `1 every ${n0(w.team.every)} dials · ${n1(v)} per ${DAY_TARGET}` : 'No bookings',
    ];
    const tip = `<g class="tv-tip"><rect x="${tx}" y="${tipY}" width="${tw}" height="46" rx="6" fill="#0f172a"/>
      ${lines.map((t, k) => `<text x="${tx + 8}" y="${tipY + 14 + k * 13}" font-size="10.5" fill="#fff"${k === 0 ? ' font-weight="700"' : ''}>${t}</text>`).join('')}</g>`;
    g += `<g class="tv-col"><rect class="tv-hit" x="${left + slot * i}" y="${top - 6}" width="${slot}" height="${H - bottom - top + 6}" fill="transparent"/>
      ${bar}${label}<text x="${cx}" y="${H - 7}" text-anchor="middle" font-size="10" fill="#94a3b8">${md(w.from)}</text>${tip}</g>`;
  });
  return `<div style="${CARD};padding:12px 14px;margin-top:12px">
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap">
      <div style="font-size:12px;font-weight:700">Booked per ${DAY_TARGET} dials · team, by week</div>
      <div style="font-size:11px;${MUTED}">Hover a week for its numbers${avg?.per150 ? ` · dashed line = last-30-day average (${n1(avg.per150)})` : ''}</div>
    </div>
    <style>.tv-tip{display:none}.tv-col:hover .tv-tip{display:block}.tv-col:hover .tv-hit{fill:rgba(79,70,229,.06)}</style>
    <svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;margin-top:4px" role="img" aria-label="Team bookings per ${DAY_TARGET} dials by week">${g}</svg>
  </div>`;
}

/** `cards` = the chosen period; `avgCards` = last 30 days (null when not loaded);
 *  `weeks` = [{ from, team }] for the chart; `selMonday` = the week to highlight; `thisMonday` = the current week. */
export function renderTeamView(cards, periodLabel, avgCards, weeks, selMonday, thisMonday) {
  const rows = cards.filter((c) => c.totals.dials || c.totals.booked).sort((a, b) => b.totals.booked - a.totals.booked || b.totals.dials - a.totals.dials);
  if (!rows.length) return '';
  const team = teamOf(rows);
  const avg = avgCards ? teamOf(avgCards) : null;
  const avgLine = avg?.every ? `Last 30 days: ${n0(avg.dials)} dials · ${n0(avg.booked)} booked · 1 every ${n0(avg.every)} dials · ${n1(avg.per150)} per ${DAY_TARGET}` : '';
  return `<div style="margin-bottom:20px">
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:8px">
      <div style="font-size:13px;font-weight:700">Team results · ${esc(periodLabel)}</div>
      ${avgLine ? `<div style="font-size:11px;${MUTED}">${avgLine}</div>` : ''}
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin-bottom:10px">
      ${kpi('Dials', n0(team.dials), `${rows.length} rep${rows.length === 1 ? '' : 's'}`)}
      ${kpi('Picked up', team.pickup === null ? '—' : pct(team.pickup), `${n0(team.connects)} conversations`)}
      ${kpi('Booked', n0(team.booked))}
      ${kpi('Dials per booking', team.every === null ? '—' : n0(team.every), avg?.every ? `30-day avg ${n0(avg.every)}` : '')}
      ${kpi(`Booked per ${DAY_TARGET} dials`, team.per150 === null ? '—' : n1(team.per150), avg?.per150 ? `30-day avg ${n1(avg.per150)}` : '')}
    </div>
    ${repTable(rows, team, avg)}
    ${weeks?.length ? weeklyChart(weeks, selMonday, thisMonday, avg) : ''}
  </div>`;
}
