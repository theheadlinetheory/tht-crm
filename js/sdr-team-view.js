// ═══════════════════════════════════════════════════════════
// SDR TEAM VIEW — the top of the SDR Scorecard: the whole team's results for the chosen
// period in plain words (1 booking every N dials, bookings per 150 dials), each rep on
// one line, and the last 30 days as the average to compare against. Founders who dial
// have a seat too. Built to be shown as-is (e.g. in a hiring video): no money, no clients.
// Input: scorecard() cards (sdr-metrics.js). Pure HTML, no state.
// ═══════════════════════════════════════════════════════════
import { esc } from './utils.js?v=20261204162403';

const DAY_TARGET = 150; // the daily dial minimum every seat is held to
const CARD = 'background:#fff;border-radius:10px;padding:16px;border:1px solid var(--border)';
const MUTED = 'color:var(--text-muted)';

const n0 = (v) => Math.round(v).toLocaleString('en-US');
const n1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
const pct = (v) => `${Math.round(v * 100)}%`;

/** Team totals and the two plain-word rates. */
function teamOf(cards) {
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

const tile = (label, value, sub = '') => `<div style="${CARD};text-align:center">
  <div style="font-size:11px;${MUTED};text-transform:uppercase;font-weight:600;letter-spacing:.03em">${label}</div>
  <div style="font-size:34px;font-weight:800;line-height:1.15;margin-top:4px">${value}</div>
  ${sub ? `<div style="font-size:12px;${MUTED};margin-top:2px">${sub}</div>` : ''}
</div>`;

function repTable(rows, team, avg) {
  const th = `padding:9px 14px;text-align:right;font-size:11px;${MUTED};text-transform:uppercase;font-weight:600`;
  const td = 'padding:10px 14px;text-align:right;font-size:15px';
  const line = (name, r, style = '') => `<tr style="border-top:1px solid var(--border);${style}">
    <td style="${td};text-align:left">${name}</td>
    <td style="${td}">${n0(r.dials)}</td>
    <td style="${td}">${r.pickup === null ? '—' : pct(r.pickup)}</td>
    <td style="${td};font-weight:800">${n0(r.booked)}</td>
    <td style="${td}">${r.every === null ? '—' : `every ${n0(r.every)} dials`}</td>
    <td style="${td};font-weight:700">${r.per150 === null ? '—' : n1(r.per150)}</td>
  </tr>`;
  return `<div style="${CARD};padding:4px 0;overflow-x:auto"><table style="width:100%;border-collapse:collapse">
    <tr><th style="${th};text-align:left">Rep</th><th style="${th}">Dials</th><th style="${th}">Picked up</th><th style="${th}">Booked</th><th style="${th}">1 booking</th><th style="${th}">Booked per ${DAY_TARGET} dials</th></tr>
    ${rows.map((c) => line(esc(c.setter), { ...c.totals, ...ratesOf(c.totals) })).join('')}
    ${line('<b>Team</b>', team, 'background:#f5f3ff;font-weight:700')}
    ${avg ? line(`<span style="${MUTED}">Team, last 30 days</span>`, avg, MUTED) : ''}
  </table></div>`;
}

/** `cards` = the chosen period, `avgCards` = the last 30 days (null when not loaded). */
export function renderTeamView(cards, periodLabel, avgCards) {
  const rows = cards.filter((c) => c.totals.dials || c.totals.booked).sort((a, b) => b.totals.booked - a.totals.booked || b.totals.dials - a.totals.dials);
  if (!rows.length) return '';
  const team = teamOf(rows);
  const avg = avgCards ? teamOf(avgCards) : null;
  const hero = team.every === null ? 'No bookings yet this period'
    : `1 meeting booked every <span style="color:var(--purple)">${n0(team.every)}</span> dials`;
  const avgLine = avg?.every ? `Last 30 days: 1 every ${n0(avg.every)} dials · ${n1(avg.per150)} per ${DAY_TARGET} dials` : '';
  return `<div style="margin-bottom:20px">
    <div style="${CARD};text-align:center;padding:22px 16px;margin-bottom:12px">
      <div style="font-size:12px;${MUTED};font-weight:600;text-transform:uppercase;letter-spacing:.04em">Team results · ${esc(periodLabel)}</div>
      <div style="font-size:30px;font-weight:800;margin-top:6px">${hero}</div>
      ${avgLine ? `<div style="font-size:13px;${MUTED};margin-top:6px">${avgLine}</div>` : ''}
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:12px">
      ${tile('Dials', n0(team.dials), `${rows.length} rep${rows.length === 1 ? '' : 's'}`)}
      ${tile('Picked up', team.pickup === null ? '—' : pct(team.pickup), `${n0(team.connects)} conversations`)}
      ${tile('Meetings booked', n0(team.booked))}
      ${tile(`Booked per ${DAY_TARGET} dials`, team.per150 === null ? '—' : n1(team.per150), 'one day of dialing')}
    </div>
    ${repTable(rows, team, avg)}
  </div>`;
}
