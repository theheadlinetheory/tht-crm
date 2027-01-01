// ═══════════════════════════════════════════════════════════
// COLD CALLING → MANAGER → CALL REVIEWS — what the reps' calls are missing and doing well (Lars, 2026-12-18).
// Every evening at 5:30 PM Pacific Claude reviews the day's booked, under-contract and manager-not-around calls
// (backend: cold-call-review). This screen turns those reviews into trends the manager can repeat to the team,
// then shows every booked meeting's review. Under contract and manager not around are trends only: their calls
// open from a trend's "Show calls". Best and worst call are booked calls only.
// Lars and Aidan only: the toggle is drawn for founders and RLS on cold_call_reviews returns no rows to anyone else.
// Math: call-review-trends.js (tested by scripts/test-call-review-trends.mjs).
// ═══════════════════════════════════════════════════════════
import { adoptRows } from './client-identity.js?v=20270101205435';
import { state } from './app.js?v=20270101205435';
import { render } from './render.js?v=20270101205435';
import { supabase } from './supabase-client.js?v=20270101205435';
import { esc } from './utils.js?v=20270101205435';
import { registerActions } from './delegate.js?v=20270101205435';
import { trendsFor, byRep, bestWorst, workWeek, OUTCOME_TITLES } from './call-review-trends.js?v=20270101205435';
import { section } from './cold-calling-tab.js?v=20270101205435';

const rv = { key: '', loading: false, error: '', rows: [], leftOut: 0, week: 0, day: 'all', rep: 'all', openTrends: new Set(), openText: new Set() };

/** Today's Pacific date: the reviews are filed by the Pacific day of the call. */
const pacificToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
const days = () => workWeek(pacificToday(), rv.week);

async function load() {
  const span = days(), from = span[0].day, to = span[4].day, key = from;
  if (rv.loading) return;
  rv.loading = true;
  try {
    const { data: reviews, error } = await supabase.from('cold_call_reviews').select('call_id,call_day,outcome,agent_email,review,error').gte('call_day', from).lte('call_day', to);
    if (error) throw error;
    const ids = (reviews || []).map(r => r.call_id);
    const calls = [];
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error: e2 } = await supabase.from('cold_calls').select('call_id,called_at,duration_sec,client_id,client_name,company,contact_name,notes,recording_url,transcript').in('call_id', ids.slice(i, i + 100));
      if (e2) throw e2;
      calls.push(...adoptRows(data || [], state.clients));
    }
    const { data: profiles } = await supabase.from('profiles').select('email,name');
    const names = new Map((profiles || []).map(p => [String(p.email || '').toLowerCase(), p.name || p.email]));
    const byId = new Map(calls.map(c => [String(c.call_id), c]));
    const all = (reviews || []).map(r => {
      const c = byId.get(String(r.call_id)) || {};
      const email = String(r.agent_email || '').toLowerCase();
      return { id: String(r.call_id), outcome: r.outcome, day: r.call_day, email, rep: names.get(email) || email.split('@')[0] || 'Unknown',
        at: c.called_at, secs: c.duration_sec || 0, client: c.client_name || '', company: c.company || c.contact_name || 'Unknown property',
        notes: c.notes || '', rec: c.recording_url || '', tr: c.transcript || '', r: r.review };
    });
    rv.rows = all.filter(c => c.r).sort((a, b) => String(a.at).localeCompare(String(b.at)));
    rv.leftOut = all.length - rv.rows.length;
    rv.error = '';
  } catch (e) {
    console.error('Call reviews load failed:', e);
    rv.error = e.message || String(e);
  } finally {
    rv.key = key;
    rv.loading = false;
  }
  if (state.pipeline === 'cold_calling') render();
}

registerActions({
  crWeek(el, e) { if (e.type !== 'click') return; rv.week = Number(el.dataset.w) || 0; rv.day = 'all'; rv.key = ''; rv.openTrends.clear(); render(); },
  crDay(el, e) { if (e.type !== 'click') return; rv.day = el.dataset.d; rv.openTrends.clear(); render(); },
  crRep(el, e) { if (e.type !== 'click') return; rv.rep = el.dataset.r; rv.openTrends.clear(); render(); },
  crTrend(el, e) { if (e.type !== 'click') return; const id = el.dataset.t; rv.openTrends.has(id) ? rv.openTrends.delete(id) : rv.openTrends.add(id); render(); },
  crText(el, e) { if (e.type !== 'click') return; const id = el.dataset.id; rv.openText.has(id) ? rv.openText.delete(id) : rv.openText.add(id); render(); },
});

const chip = (action, attr, val, label, on) => `<button data-action="${action}" data-${attr}="${esc(val)}" style="font-size:12px;font-weight:700;padding:5px 12px;border-radius:999px;cursor:pointer;border:1px solid ${on ? '#1e1b4b' : 'var(--border)'};background:${on ? '#1e1b4b' : '#fff'};color:${on ? '#fff' : '#334155'}">${esc(label)}</button>`;
const TONE = { y: 'background:#dcfce7;color:#166534', n: 'background:#fee2e2;color:#991b1b', u: 'background:#fef3c7;color:#92400e', x: 'background:#e2e8f0;color:#475569' };
const pill = (label, tone) => `<span style="display:inline-block;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;margin:2px 4px 0 0;white-space:nowrap;${TONE[tone]}">${esc(label)}</span>`;
const check = (label, v) => pill(label, v === 'yes' || v === true ? 'y' : v === 'no' || v === false ? 'n' : v === 'unclear' ? 'u' : 'x');
const TAG_TONE = { 'Most calls': 'n', 'Often': 'u', 'Sometimes': 'x', 'A few times': 'x', 'Going well': 'y' };
const len = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const when = at => at ? new Date(at).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const line = (label, body) => `<div style="display:grid;grid-template-columns:120px 1fr;gap:6px;margin-top:5px;font-size:12px"><div style="color:#64748b;font-weight:600">${label}</div><div>${body}</div></div>`;

const head = (c, extra = '') => `<div style="display:flex;gap:8px;align-items:baseline;flex-wrap:wrap"><b style="font-size:13px;color:#0f172a">${esc(c.company)}</b><span style="font-size:12px;color:#475569">${esc(c.rep)} · ${esc(when(c.at))} · ${len(c.secs)} · ${esc(c.client)}</span>${extra}</div>`;
function foot(c, where) {
  const id = where + c.id, open = rv.openText.has(id);
  return `<div style="margin-top:6px;font-size:12px;display:flex;gap:12px;flex-wrap:wrap;align-items:baseline">
      ${c.rec ? `<a href="${esc(c.rec)}" target="_blank" rel="noopener" style="color:#0369a1;font-weight:600">Recording</a>` : ''}
      ${c.tr ? `<button data-action="crText" data-id="${esc(id)}" style="background:none;border:0;padding:0;cursor:pointer;color:#0369a1;font-weight:600">${open ? 'Hide transcript' : 'Transcript'}</button>` : ''}
      <span style="color:#334155">Notes: ${c.notes.trim() ? esc(c.notes.trim()) : 'empty'}</span></div>
    ${open ? `<div style="white-space:pre-wrap;font-size:11px;max-height:280px;overflow:auto;background:#fff;border:1px solid var(--border);border-radius:6px;padding:8px;margin-top:6px">${esc(c.tr)}</div>` : ''}`;
}
const box = 'background:#fff;border:1px solid var(--border);border-radius:8px;padding:10px 12px;margin-top:6px';

function bookedCard(c) {
  const r = c.r, i = r.info || {}, t = r.tie_downs || {};
  const flags = [];
  if (r.real_booking === false) flags.push(pill(`Not a real booking: ${r.not_a_booking_reason || ''}`, 'n'));
  const isReal = r.real_booking !== false; // a call that set no meeting is flagged for that alone
  if (isReal && r.should_not_have_booked) flags.push(pill('Contract has 4+ months left', 'n'));
  if (isReal && r.at_convenience && !r.multiple_properties) flags.push(pill('At your convenience, single property', 'n'));
  if (isReal && r.at_convenience && r.multiple_properties) flags.push(pill('At your convenience, multiple properties', 'u'));
  return `<div style="${box}">${head(c, pill(`${r.verdict} · ${r.score}/10`, r.verdict === 'solid' ? 'y' : r.verdict === 'shaky' ? 'u' : 'n'))}
    ${flags.length ? `<div style="margin-top:4px;white-space:normal">${flags.join('').replaceAll('white-space:nowrap', 'white-space:normal')}</div>` : ''}
    ${line('Info collected', check('Contact name', i.contact_name) + check('Email', i.email) + check('Phone', i.phone) + check('Work and frequency', i.work_and_frequency) + check('Address', i.address))}
    ${line('Tie-downs', check('Day and time confirmed', t.day_time_confirmed) + check('Lead will be there', t.lead_will_be_there) + check('Invite mentioned', t.invite_mentioned) + check('Booked with the manager', r.decision_maker))}
    ${line('Need', pill(r.need, r.need === 'real' ? 'y' : r.need === 'weak' ? 'u' : 'n') + ' ' + esc(r.need_evidence || ''))}
    ${line('Pressure', pill(r.pressure, r.pressure === 'none' ? 'y' : r.pressure === 'some' ? 'u' : 'n') + ' ' + esc(r.pressure_evidence || ''))}
    ${line('Current provider', check('Asked', r.asked_current_provider) + (r.contract_end ? ` Contract ends: ${esc(r.contract_end)}${r.months_left != null ? ` (about ${esc(r.months_left)} months)` : ''}` : ''))}
    ${line('Went well', esc(r.went_well || ''))}${line('Fix', esc(r.fix || ''))}${foot(c, 'b')}</div>`;
}
const miniRow = (c, where) => `<div style="${box};background:#f8fafc">${head(c)}<div style="font-size:12px;margin-top:4px">${esc(c.outcome === 'manager_not_around' ? c.r.one_line : (c.r.fix || c.r.went_well) || '')}</div>${foot(c, where)}</div>`;

function trendLine(t) {
  const open = rv.openTrends.has(t.id);
  return `<div style="${box}"><div style="display:flex;gap:10px;align-items:baseline;flex-wrap:wrap">
      <span style="min-width:86px;text-align:center;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;${TONE[TAG_TONE[t.tag]]}">${t.tag}</span>
      <b style="font-size:13px;color:#0f172a">${esc(t.text)}</b><b style="font-size:13px">${t.calls.length} of ${t.pool.length}</b>
      ${rv.rep === 'all' ? `<span style="font-size:12px;color:#475569">${esc(byRep(t.calls, t.pool))}</span>` : ''}
      <button data-action="crTrend" data-t="${esc(t.id)}" style="background:none;border:0;padding:0;cursor:pointer;margin-left:auto;font-size:12px;color:#0369a1;font-weight:600">${open ? 'Hide calls' : 'Show calls'}</button></div>
    ${open ? t.calls.map(c => miniRow(c, t.id)).join('') : ''}</div>`;
}
const topCard = (title, c) => `<div style="${box};margin-top:0"><div style="font-size:11px;font-weight:800;color:#64748b;text-transform:uppercase;letter-spacing:.04em;margin-bottom:4px">${title}</div>
    ${head(c, pill(`${c.r.score}/10`, 'x'))}${line('Went well', esc(c.r.went_well || ''))}${line('Fix', esc(c.r.fix || ''))}
    ${c.rec ? `<div style="margin-top:6px;font-size:12px"><a href="${esc(c.rec)}" target="_blank" rel="noopener" style="color:#0369a1;font-weight:600">Recording</a></div>` : ''}</div>`;

export function renderCallReviews() {
  const span = days();
  if (rv.key !== span[0].day && !rv.loading) load();
  const fmt = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const reps = [...new Set(rv.rows.map(c => c.rep))].sort((a, b) => rv.rows.filter(c => c.rep === b).length - rv.rows.filter(c => c.rep === a).length);
  if (rv.rep !== 'all' && !reps.includes(rv.rep)) rv.rep = 'all';
  const bar = `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:12px">
      ${chip('crWeek', 'w', '0', 'This week', rv.week === 0)}${chip('crWeek', 'w', '1', 'Last week', rv.week === 1)}
      <span style="width:10px"></span>${span.map(d => chip('crDay', 'd', d.day, `${d.label} ${fmt(d.day)}`, rv.day === d.day)).join('')}${chip('crDay', 'd', 'all', 'Whole week', rv.day === 'all')}
      <span style="width:10px"></span>${chip('crRep', 'r', 'all', 'All reps', rv.rep === 'all')}${reps.map(r => chip('crRep', 'r', r, r, rv.rep === r)).join('')}</div>`;
  if (rv.key !== span[0].day) return bar + '<div style="padding:40px;text-align:center;color:var(--text-muted)">Loading call reviews…</div>';
  if (rv.error) return bar + section("Couldn't load the call reviews", `<div style="font-size:12px;color:#dc2626">${esc(rv.error)}</div>`);
  const rows = rv.rows.filter(c => (rv.day === 'all' || c.day === rv.day) && (rv.rep === 'all' || c.rep === rv.rep));
  if (!rows.length) return bar + section('Call reviews', '<div style="font-size:12px;color:#334155">No reviewed calls for this selection. Each day is reviewed at 5:30 PM Pacific.</div>');
  let h = bar;
  for (const o of ['booked', 'under_contract', 'manager_not_around']) {
    const n = rows.filter(c => c.outcome === o).length;
    const t = trendsFor(o, rows);
    h += section(`${OUTCOME_TITLES[o]} trends (${n} call${n === 1 ? '' : 's'})`, t.length ? t.map(trendLine).join('') : '<div style="font-size:12px;color:#334155">None.</div>');
  }
  const { best, worst } = bestWorst(rows);
  if (best) h += `<div style="display:grid;grid-template-columns:${worst ? '1fr 1fr' : '1fr'};gap:12px;margin-bottom:14px">${topCard('Best booked call', best)}${worst ? topCard('Worst booked call', worst) : ''}</div>`;
  const bk = rows.filter(c => c.outcome === 'booked');
  h += section(`Booked meetings (${bk.length})`, bk.length ? bk.map(bookedCard).join('') : '<div style="font-size:12px;color:#334155">None.</div>',
    rv.leftOut ? `<span style="font-size:12px;color:#92400e;font-weight:600">${rv.leftOut} call${rv.leftOut === 1 ? '' : 's'} this week could not be reviewed (no recording or transcript)</span>` : '');
  return h;
}
