// ═══════════════════════════════════════════════════════════
// HIRING STATS — how the SDR applicant funnel performs (Aidan, 2026-12-01).
// The Hiring tab's third view (Board | List | Stats), applicants only, so
// admin-only like the rest of Hiring. The numbers come from
// hiring-stats-data.js; this file loads stage history and draws.
// Hiring tables only: nothing here reads or feeds deals, the Dashboard, the
// Funnel or Setter Performance.
// ═══════════════════════════════════════════════════════════
import { render } from './render.js?v=20261203134709';
import { registerActions } from './delegate.js?v=20261203134709';
import { esc } from './utils.js?v=20261203134709';
import { candidateChannel, channelPill } from './hiring-channel.js?v=20261203134709';
import { loadStageHistory } from './hiring-activity.js?v=20261203134709';
import { STAGES, stageLabel } from './hiring.js?v=20261203134709';
import { computeHiringStats, RANGES, VERDICTS } from './hiring-stats-data.js?v=20261203134709';

const STALE_MS = 60000;
const CARD = 'background:#fff;border-radius:10px;padding:16px;border:1px solid var(--border)';
const TH = 'padding:8px 12px;text-align:right;font-size:10px;color:var(--text-muted);text-transform:uppercase;font-weight:600;white-space:nowrap';
const TD = 'padding:7px 12px;text-align:right;font-size:12px';

let _range = '90';
let _history = { rows: [], at: 0, error: false }; // at = when the last load finished (0 = never)
let _loadingHistory = false;

registerActions({
  hiringStatsRange(el) { _range = el.dataset.r; render(); },
});

async function loadHistory() {
  _loadingHistory = true;
  try {
    _history = { rows: await loadStageHistory(), at: Date.now(), error: false };
  } catch (e) {
    console.warn('[hiring-stats] stage history failed:', e?.message || e);
    _history = { rows: [], at: Date.now(), error: true };
  } finally {
    _loadingHistory = false;
  }
  render();
}

function ensureHistory() {
  if (!_loadingHistory && (!_history.at || Date.now() - _history.at > STALE_MS)) loadHistory();
}

// ─── Formatting ───
const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const days1 = (x) => (x == null ? '—' : `${x.toFixed(1)}d`);
const score1 = (x) => (x == null ? '—' : x.toFixed(1));
const label = (id) => stageLabel(STAGES.applicant.find((s) => s.id === id) || { id });
const reached = (s, stage) => s.funnel.find((f) => f.stage === stage).count;
const pill = (ch) => `${channelPill({ channel: ch })}${esc(ch)}`;

function message(text, color = 'var(--text-muted)') {
  return `<div style="text-align:center;padding:40px;color:${color}">${text}</div>`;
}

function statTile(title, value, sub) {
  return `<div style="${CARD}">
    <div style="font-size:10px;color:var(--text-muted);text-transform:uppercase;font-weight:600">${title}</div>
    <div style="font-size:28px;font-weight:800;color:var(--text)">${value}</div>
    <div style="font-size:10px;color:var(--text-muted);margin-top:2px">${sub}</div>
  </div>`;
}

// head: column titles (first is left-aligned); rows: arrays of cell HTML; bold the last row when `totalRow`.
function table(head, rows, totalRow = false) {
  const th = head.map((h, i) => `<th style="${TH}${i ? '' : ';text-align:left'}">${h}</th>`).join('');
  const body = rows.map((cells, r) => {
    const bold = totalRow && r === rows.length - 1 ? ';font-weight:700' : '';
    return `<tr style="border-top:1px solid var(--border)">${cells.map((c, i) => `<td style="${TD}${i ? '' : ';text-align:left'}${bold}">${c}</td>`).join('')}</tr>`;
  }).join('');
  return `<div style="${CARD};padding:4px 0;overflow-x:auto"><table style="width:100%;border-collapse:collapse"><tr>${th}</tr>${body}</table></div>`;
}

function section(title, note, inner) {
  return `<div style="margin-top:18px">
    <h4 style="font-size:13px;font-weight:700;margin:0 0 2px">${title}</h4>
    <p style="font-size:11px;color:var(--text-muted);margin:0 0 8px">${note}</p>
    ${inner}
  </div>`;
}

function rangePills() {
  return `<div style="display:flex;gap:6px">${RANGES.map((r) => {
    const on = r.key === _range;
    return `<button data-action="hiringStatsRange" data-r="${r.key}" style="padding:4px 12px;border-radius:999px;font-size:11px;font-weight:600;font-family:var(--font);cursor:pointer;border:1px solid ${on ? 'var(--purple)' : 'var(--border)'};background:${on ? 'var(--purple)' : '#fff'};color:${on ? '#fff' : 'var(--text-muted)'}">${r.label}</button>`;
  }).join('')}</div>`;
}

// ─── Sections ───

function tiles(s) {
  const booked = reached(s, 'Interview Booked'), invited = reached(s, 'Invited'), hired = reached(s, 'Hired');
  return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px">
    ${statTile('Applicants', s.total, 'applied in this range')}
    ${statTile('Booking rate', pct(s.bookingRate), `${booked} booked of ${invited} invited`)}
    ${statTile('No-show rate', pct(s.noShows.of ? s.noShows.people / s.noShows.of : null), `${s.noShows.people} of ${booked} booked · tracked since Nov 30`)}
    ${statTile('Applied → Invited', days1(s.appliedToInvited.median), `median · ${s.appliedToInvited.n} invite emails`)}
    ${statTile('Invited → Interview', days1(s.invitedToInterview.median), `median · ${s.invitedToInterview.n} booked after an invite email`)}
    ${statTile('Avg interview score', score1(s.score.avgOverall), `overall /5 · ${s.score.scored} scorecards`)}
    ${statTile('Hired', hired, `${pct(s.total ? hired / s.total : null)} of applicants`)}
  </div>`;
}

function funnelTable(s) {
  const rows = s.funnel.map((f) => {
    const share = s.total ? f.count / s.total : 0;
    const bar = `<div style="height:8px;border-radius:4px;background:#c7d2fe;width:${Math.round(share * 100)}%;min-width:${f.count ? 2 : 0}px"></div>`;
    return [esc(label(f.stage)), `<b>${f.count}</b>`, pct(f.stepPct), pct(s.total ? share : null), `<div style="width:160px">${bar}</div>`];
  });
  return table(['Step', 'Reached', 'From previous step', 'Of applicants', ''], rows);
}

function periodTable(s) {
  const channels = s.channels.map((c) => c.channel);
  const rows = s.periods.map((p) => [esc(p.label), ...channels.map((ch) => p.byChannel[ch] || 0), `<b>${p.total}</b>`]);
  return table([s.gran === 'week' ? 'Week' : 'Month', ...channels.map(pill), 'Total'], rows.reverse());
}

function channelTable(s) {
  const row = (c, name) => [name, c.applicants, `${c.invited} <span style="color:var(--text-muted)">(${pct(c.applicants ? c.invited / c.applicants : null)})</span>`,
    c.booked, `${c.interviewed} <span style="color:var(--text-muted)">(${pct(c.applicants ? c.interviewed / c.applicants : null)})</span>`,
    score1(c.avgOverall), ...VERDICTS.map((v) => c.verdicts[v])];
  const total = { applicants: s.total, invited: reached(s, 'Invited'), booked: reached(s, 'Interview Booked'), interviewed: reached(s, 'Interviewed'), ...s.score };
  return table(['Channel', 'Applicants', 'Invited', 'Booked', 'Interviewed', 'Avg score', ...VERDICTS],
    [...s.channels.map((c) => row(c, pill(c.channel))), row(total, 'All channels')], true);
}

function outcomesTable(s) {
  const rows = s.outcomes.map((o) => [esc(label(o.stage)), o.count]);
  rows.push(['Rejection emails sent', s.rejectionEmails]);
  return table(['Where they are now', 'People'], rows);
}

function reasonsTable(b) {
  if (!b.total) return `<div style="${CARD};color:var(--text-muted);font-size:12px">Nobody from this range is in this stage.</div>`;
  const rows = b.rows.map((r) => [esc(r.reason), r.count, pct(r.share)]);
  rows.push(['Total', b.total, '100%']);
  return table(['Reason', 'People', 'Share'], rows, true);
}

function statsHtml(s) {
  if (!s.total) return message('No applicants applied in this range.');
  return tiles(s)
    + section('Funnel', 'How far each applicant got. Steps are cumulative: someone invited straight from Applied counts as past Shortlist too. Recent applicants may still be moving.', funnelTable(s))
    + section(`Applicants per ${s.gran}`, 'By the day they applied (UTC), newest first.', periodTable(s))
    + section('By channel', 'Which channel brings candidates who get further and score better. Score and Hire / Maybe / No come from the interview scorecard.', channelTable(s))
    + section('Out of the funnel', 'Applicants from this range sitting in each archive stage now.', outcomesTable(s))
    + section('Why we lose people', `Declined Offer: why they turned us down. "Unrecorded" = declined before reasons were tracked (Dec 1).`, reasonsTable(s.declineReasons))
    + section('Why we reject', `Not a Fit: our internal reason (never emailed). "Unrecorded" = rejected before reasons were tracked (Dec 1).`, reasonsTable(s.rejectReasons));
}

/**
 * candStatus: 'loading' until hiring.js has loaded every candidate once, 'error'
 * if that failed. Shows a loader until both loads finish, never part-numbers.
 */
export function renderHiringStats(candidates, candStatus) {
  ensureHistory();
  let body;
  if (candStatus === 'error' || _history.error) body = message('Could not load hiring stats. Try Sync.', '#b91c1c');
  else if (candStatus !== 'ready' || !_history.at) body = message('Loading hiring stats…');
  else {
    const days = RANGES.find((r) => r.key === _range).days;
    body = statsHtml(computeHiringStats(candidates, _history.rows, { days, now: Date.now(), channelOf: candidateChannel }));
  }
  return `<div style="padding:4px 20px 24px">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">${rangePills()}
      <span style="font-size:11px;color:var(--text-muted)">Applicants only · recruiting partners are not counted</span></div>
    ${body}
  </div>`;
}
