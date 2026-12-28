// ═══════════════════════════════════════════════════════════
// COLD CALLING → ACQUISITION — THT's own cold calling (selling to landscapers), never shown to client SDRs.
// Admins and Ioannis (non-SDR staff) only: the sub-tab is hidden for role 'sdr' and RLS returns them no rows.
// Leaderboard, outcomes, list feedback (what each list's dials turned out to be), time logged (JustCall's own
// dialer time, sdr_time_daily) and the day's sessions. Math: acq-metrics.js, sdr-time.js, sdr-metrics.js.
// Spec: docs/superpowers/specs/2026-12-02-acquisition-cold-calling-visibility-design.md
// ═══════════════════════════════════════════════════════════
import { state } from './app.js?v=20261231100500';
import { render } from './render.js?v=20261231100500';
import { supabase } from './supabase-client.js?v=20261231100500';
import { esc } from './utils.js?v=20261231100500';
import { isAdmin } from './auth.js?v=20261231100500';
import { registerActions } from './delegate.js?v=20261231100500';
import { selectAllPages } from './paging.js?v=20261231100500';
import { etDay, sessionsOf } from './sdr-metrics.js?v=20261231100500';
import { timeForDay } from './sdr-time.js?v=20261231100500';
import { acqLeaderboard, acqOutcomes, listFeedback } from './acq-metrics.js?v=20261231100500';
import { renderTimeline } from './sdr-timeline.js?v=20261231100500';
import { section, th, td } from './cold-calling-tab.js?v=20261231100500';

const LOOKBACK_DAYS = 365;
const POLL_MS = 60000;
const PERIODS = [{ key: 'today', label: 'Today' }, { key: 'week', label: 'This week' }, { key: 'lastweek', label: 'Last week' }, { key: 'month', label: 'This month' }];

const acq = { loaded: false, loading: false, error: '', calls: [], time: [], names: new Map(), seats: [] };
let _timer = null;

registerActions({
  acqPeriod(el) { state.acqPeriod = el.dataset.p; render(); },
  acqDay(el) { state.acqDay = el.value || ''; render(); },
});

async function load() {
  if (acq.loading) return;
  acq.loading = true;
  try {
    const since = new Date(Date.now() - LOOKBACK_DAYS * 864e5).toISOString().slice(0, 10);
    const [calls, time, profiles] = await Promise.all([
      selectAllPages(() => supabase.from('acq_cold_calls').select('call_id,campaign_name,company,phone10,agent_email,called_at,call_date,duration_sec,outcome,disposition')
        .gte('call_date', since).order('call_id', { ascending: true })),
      selectAllPages(() => supabase.from('sdr_time_daily').select('*').eq('kind', 'acquisition').gte('day', since).order('day', { ascending: true }).order('agent_id')),
      supabase.from('profiles').select('email,name'),
    ]);
    // Days are Eastern everywhere (call_date is the rep's local date); worked out once here, not per render.
    acq.calls = calls.map((r) => ({ ...r, day: etDay(r.called_at) }));
    acq.time = time;
    acq.names = new Map((profiles.data || []).map((p) => [String(p.email || '').toLowerCase(), p.name || p.email]));
    // The SDR roster lives in sdr_seats, which only admins can read (used by the calling-now strip).
    acq.seats = isAdmin() ? ((await supabase.from('sdr_seats').select('agent_email,active,setter')).data || []) : [];
    // A shared login that isn't a CRM user (a seat with no CRM user) is named by its seat's setter.
    for (const s of acq.seats) {
      const email = String(s.agent_email || '').toLowerCase();
      if (email && s.setter && !acq.names.has(email)) acq.names.set(email, s.setter);
    }
    acq.error = '';
  } catch (e) {
    console.error('Acquisition load failed:', e);
    acq.error = e.message || String(e);
  } finally {
    acq.loaded = true;
    acq.loading = false;
  }
  if (state.pipeline === 'cold_calling') render(); // the Acquisition sub-tab and the calling-now strip both use it
}

/** Re-read now (Refresh from JustCall). */
export const reloadAcqData = () => load();

/** Re-read the moment the CRM tab comes back into view (reps check it between JustCall dials). */
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && _timer && state.pipeline === 'cold_calling') load();
});

/** First load, then a quiet refresh every minute while the Cold Calling tab is open and in view. */
export function ensureAcqData() {
  if (!acq.loaded && !acq.loading) load();
  if (!_timer) {
    _timer = setInterval(() => {
      if (state.pipeline !== 'cold_calling') { clearInterval(_timer); _timer = null; return; }
      if (!document.hidden) load();
    }, POLL_MS);
  }
}

/** Acquisition dials for the calling-now strip, in the shape sdr-metrics expects. */
export function getAcqCalls() {
  return acq.calls.map((r) => ({ agent_email: r.agent_email, calledAt: r.called_at, durationS: r.duration_sec || 0, kind: 'acquisition', campaign: r.campaign_name }));
}
export const acqNames = () => acq.names;
/** Active SDR seats' emails (admins only; [] for others) — the calling-now strip lists any with no dials today. */
export const acqRoster = () => acq.seats.filter((s) => s.active !== false).map((s) => s.agent_email);

// ─── Period ───
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function monday(day) { const dow = new Date(day + 'T12:00:00Z').getUTCDay(); return addDays(day, dow === 0 ? -6 : 1 - dow); }
function range(key) {
  const today = etDay(new Date().toISOString());
  if (key === 'week') return [monday(today), today];
  if (key === 'lastweek') { const m = monday(today); return [addDays(m, -7), addDays(m, -1)]; }
  if (key === 'month') return [today.slice(0, 8) + '01', today];
  return [today, today];
}

// ─── Formatting ───
const pctTxt = (x) => (x ? Math.round(x * 100) + '%' : '—');
const hm = (s) => (s == null ? '—' : `${Math.floor(s / 3600)}h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}m`);
const num = (v) => `<td style="${td};text-align:right;font-variant-numeric:tabular-nums">${v}</td>`;
const head = (cols) => `<thead><tr>${cols.map((c, i) => `<th style="${th}${i ? ';text-align:right' : ''}">${c}</th>`).join('')}</tr></thead>`;
const table = (cols, rows) => `<table style="width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--border);border-radius:8px">${head(cols)}<tbody>${rows}</tbody></table>`;

/** Time logged per caller per day in the period. */
function timeRows(rows, from, to) {
  const byKey = new Map(acq.time.map((t) => [`${String(t.agent_email || '').toLowerCase()}|${t.day}`, t]));
  const callsByKey = new Map();
  for (const r of rows) {
    const k = `${String(r.agent_email || '').toLowerCase()}|${r.day}`;
    if (!callsByKey.has(k)) callsByKey.set(k, []);
    callsByKey.get(k).push({ calledAt: r.called_at, durationS: r.duration_sec || 0 });
  }
  const keys = new Set([...callsByKey.keys(), ...[...byKey.keys()].filter((k) => { const d = k.split('|')[1]; return d >= from && d <= to; })]);
  return [...keys].map((k) => {
    const [email, day] = k.split('|');
    return { email, day, ...timeForDay({ row: byKey.get(k) || null, calls: callsByKey.get(k) || [] }) };
  }).sort((a, b) => b.day.localeCompare(a.day) || a.email.localeCompare(b.email));
}

const nameOf = (email) => acq.names.get(email) || email;

function leaderboardHtml(rows, times) {
  const active = new Map();
  for (const t of times) active.set(t.email, (active.get(t.email) || 0) + t.activeS);
  const board = acqLeaderboard(rows, acq.names);
  if (!board.length) return '<div style="font-size:12px;color:#94a3b8">No acquisition dials in this period.</div>';
  return table(['Caller', 'Dials', 'Connects', 'Connect %', 'Gatekeepers', 'DM convos', 'Discos', 'Demos', 'Callbacks', 'Time put in'],
    board.map((b) => `<tr><td style="${td}"><b>${esc(b.name)}</b></td>${num(b.dials)}${num(b.connects)}${num(pctTxt(b.connectRate))}${num(b.gatekeepers)}${num(b.dmConversations)}${num(b.discos)}${num(b.demos)}${num(b.callbacks)}${num(hm(active.get(b.email) ?? null))}</tr>`).join(''));
}

function outcomesHtml(rows) {
  const o = acqOutcomes(rows);
  if (!o.length) return '<div style="font-size:12px;color:#94a3b8">No dials.</div>';
  return table(['Outcome', 'Calls', 'Share'], o.map((x) => `<tr><td style="${td}">${esc(x.label)}</td>${num(x.count)}${num(pctTxt(x.share))}</tr>`).join(''));
}

function listFeedbackHtml(rows) {
  const lists = listFeedback(rows);
  if (!lists.length) return '<div style="font-size:12px;color:#94a3b8">No dials.</div>';
  return table(['List', 'Dials', 'Companies', 'Bad #', 'Gatekeeper', 'Wrong person', 'Desk DQ', 'Residential', 'Install only', 'Too small', 'Wrong trade', 'Not interested', 'Warm'],
    lists.map((l) => `<tr><td style="${td}"><b>${esc(l.list)}</b></td>${num(l.dials)}${num(l.companies)}${num(pctTxt(l.badNumber))}${num(pctTxt(l.gatekeeper))}${num(pctTxt(l.wrongPerson))}${num(pctTxt(l.deskDq))}${num(pctTxt(l.dq.residential))}${num(pctTxt(l.dq.install))}${num(pctTxt(l.dq.tooSmall))}${num(pctTxt(l.dq.wrongTrade))}${num(pctTxt(l.notInterested))}${num(pctTxt(l.warm))}</tr>`).join(''))
    + '<div style="font-size:11px;color:#94a3b8;margin-top:6px">Shares of each list\'s dials. Desk DQ = ruled out from the website before anyone answered; the DQ reason columns count those too. Warm = call back + disco + demo. High bad-number, gatekeeper or DQ shares say the list needs work.</div>';
}

function timeHtml(times) {
  if (!times.length) return '<div style="font-size:12px;color:#94a3b8">No time logged in this period.</div>';
  return table(['Day · caller', 'Time put in', 'Paused', 'Talking', 'After-call notes', 'Source'],
    times.map((t) => `<tr><td style="${td}">${esc(t.day)} · <b>${esc(nameOf(t.email))}</b></td>${num(hm(t.activeS))}${num(hm(t.pausedS))}${num(hm(t.talkS))}${num(hm(t.afterCallS))}${num(t.source === 'justcall' ? 'JustCall' : '<span title="JustCall updates every 4 h; this is worked out from the dials until then" style="color:#d97706">estimate</span>')}</tr>`).join(''))
    + '<div style="font-size:11px;color:#94a3b8;margin-top:6px">Time put in = time JustCall had a campaign running, minus time paused.</div>';
}

function timelineHtml(day) {
  const byName = new Map();
  for (const r of acq.calls.filter((c) => c.day === day)) {
    const n = nameOf(String(r.agent_email || '').toLowerCase());
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push({ calledAt: r.called_at, durationS: r.duration_sec || 0, kind: 'acquisition' });
  }
  return renderTimeline(new Map([...byName].map(([n, calls]) => [n, sessionsOf(calls)])));
}

export function renderAcquisitionTab() {
  ensureAcqData();
  if (!acq.loaded) return '<div style="padding:40px;text-align:center;color:var(--text-muted)">Loading acquisition calls…</div>';
  if (acq.error) return section('Couldn\'t load acquisition calls', `<div style="font-size:12px;color:#dc2626">${esc(acq.error)}</div>`);
  const period = state.acqPeriod || 'today';
  const [from, to] = range(period);
  const rows = acq.calls.filter((r) => r.day >= from && r.day <= to);
  const times = timeRows(rows, from, to);
  const day = state.acqDay || etDay(new Date().toISOString());
  const picker = PERIODS.map((p) => `<button data-action="acqPeriod" data-p="${p.key}" style="padding:4px 10px;font-size:11px;font-weight:600;font-family:var(--font);cursor:pointer;border:none;border-radius:6px;margin-left:4px;background:${p.key === period ? 'var(--purple)' : '#e2e8f0'};color:${p.key === period ? '#fff' : '#475569'}">${p.label}</button>`).join('');
  const range_ = from === to ? from : `${from} – ${to}`;
  return section(`Acquisition cold calling · ${esc(range_)}`, leaderboardHtml(rows, times), `<div>${picker}</div>`)
    + section('List feedback', listFeedbackHtml(rows))
    + section('Outcomes', outcomesHtml(rows))
    + section('Time put in', timeHtml(times))
    + section('When they were dialing', timelineHtml(day), `<input type="date" data-action="acqDay" value="${esc(day)}" style="font-size:11px;padding:3px 6px;border:1px solid var(--border);border-radius:6px">`);
}
