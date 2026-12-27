// ═══════════════════════════════════════════════════════════
// COLD CALLING → CALLBACKS — who rang us back, and whose lead they are
// ═══════════════════════════════════════════════════════════
//
// Ryan's ask (2026-12-14 call): people ring our JustCall lines back all day after a voicemail, from numbers nobody
// recognises. Calls are left to ring out (decided on the call); this list is how they get called back.
//
// Rows come from inbound_calls, filled every 3 minutes by the callback-sync edge function (tht-crm-backend), which
// matches every caller by phone: a CRM card → an archived card → the dial we made to that number → the list contact.
// A callback closes by itself once anyone dials the number afterwards; "Called back" / "Dismiss" close it by hand.
// Several calls from one number are one callback.
//
// "Call back" rings from the line they called (lines are shared between clients, so the line is never used to guess
// the client — only so they see a number they know).
// "Rep" filters the tab to the callers one rep dialled last (Aidan 2026-12-14); it does not change the sub-tab badge.
// The rep is the LOGIN that made the dial (cold_calls.agent_email), never inbound_calls.last_dial_agent: that is the
// JustCall display name, which changes over time and is shared between seats ("Marcell C" / "Marcell .C" /
// "Ivan Kolesnikov" are one login, "Aidan Hutchinson" is two). The dropdown lists the same reps as Manager → "View the queue as".
// An SDR sees only the callers they dialled last themselves (Lars, 2026-12-18: a rep must never get callbacks from
// numbers they did not call). Everyone else's, and callers nobody could match to a dial, are for managers.
// Client / Acquisition (Aidan 2026-12-21) filters on inbound_calls.side, which callback-sync sets from the match itself
// (lib.ts candidateSide), never from the line rung. A caller nothing matched may carry a SUGGESTION (a lead we
// hand-dialled from another number just before): shown as "Possibly …", never treated as a match, and filed under its
// side only as "probable". SDRs never see acquisition callbacks, suggested or not (the database enforces it too).
// An unmatched caller's voicemail is transcribed by callback-sync (Aidan 2026-12-22) and shown under the row; a company,
// full name or number they said can become a suggestion the same way ("in their voicemail they said …").

import { state } from './app.js?v=20261227205331';
import { render } from './render.js?v=20261227205331';
import { supabase } from './supabase-client.js?v=20261227205331';
import { esc, str } from './utils.js?v=20261227205331';
import { currentUser, isSdr } from './auth.js?v=20261227205331';
import { registerActions } from './delegate.js?v=20261227205331';
import { callNumberInJustCall } from './dialer.js?v=20261227205331';
import { selectAllPages } from './paging.js?v=20261227205331';
import { applyCallEvent, liveClaim } from './callback-state.js?v=20261227205331';
import { reportError } from './error-report.js?v=20261227205331';

const LOOKBACK_DAYS = 30;
const RECENT_DAYS = 14;     // open callbacks older than this fold away under "Older"
const DONE_SHOW_DAYS = 7;

const cb = { rows: null, loading: false, error: '', attaching: null, showOlder: false, showDone: false, channel: null, pending: [], dropped: false, rep: '', side: 'all', dialer: new Map(), nameEmail: new Map() };

const SOURCE = {
  deal: ['CRM card', '#dcfce7', '#15803d'],
  archive: ['Archived card', '#f1f5f9', '#475569'],
  cold_call: ['Our dial', '#dbeafe', '#1d4ed8'],
  contact: ['List contact', '#fef3c7', '#b45309'],
  manual: ['Attached by hand', '#f3e8ff', '#7c3aed'],
};
const TYPE = { voicemail: 'Voicemail', missed: 'Missed', abandoned: 'Hung up', answered: 'Answered' };

const fmtPhone = p => {
  const d = str(p).replace(/\D/g, '');
  const t = d.length === 11 && d[0] === '1' ? d.slice(1) : d;
  return t.length === 10 ? `(${t.slice(0, 3)}) ${t.slice(3, 6)}-${t.slice(6)}` : (d ? '+' + d : '');
};
const ago = iso => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 60) return `${Math.max(m, 1)} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
};
const when = iso => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const SIDES = [['all', 'All'], ['client', 'Client'], ['acquisition', 'Acquisition']];
const sugg = r => (!r.match_source && r.suggestion && typeof r.suggestion === 'object' ? r.suggestion : null);
/** Acquisition, or an unmatched caller who is probably an acquisition lead: managers only. */
const isAcqRow = r => r.side === 'acquisition' || sugg(r)?.side === 'acquisition';
/** The Client / Acquisition toggle: the stored side, or for an unmatched caller its suggestion's side. */
const isSide = (r, k) => k === 'all' || r.side === k || (r.side === 'unknown' && sugg(r)?.side === k);
const inSide = r => isSide(r, cb.side);

const sinceIso = () => new Date(Date.now() - LOOKBACK_DAYS * 864e5).toISOString();

async function loadCallbacks() {
  if (cb.loading) return;
  cb.loading = true;
  cb.pending = [];
  watch(); // listen before reading, so nothing that changes during the read is lost
  let error = null, rows = [];
  try {
    rows = await selectAllPages(() => supabase.from('inbound_calls').select('*').gte('called_at', sinceIso())
      .order('called_at', { ascending: false }).order('call_id', { ascending: false }));
  } catch (e) { error = e; reportError('callbacks_load', e); }
  for (const p of cb.pending) rows = applyCallEvent(rows, p, sinceIso());
  cb.pending = [];
  await loadDialers(rows).catch(() => null);
  cb.rows = rows;
  cb.error = error ? error.message : '';
  cb.loading = false;
  render();
}

/** Which login made each caller's last dial. Fills cb.dialer (inbound call_id → email) and cb.nameEmail (a JustCall
 *  display name → email, only for names that belong to one login) as the fallback when the dial row is not found. */
async function loadDialers(rows, keep = false) {
  const phones = [...new Set(rows.filter(r => r.last_dial_at && r.phone10).map(r => r.phone10))];
  const dials = [];
  for (let i = 0; i < phones.length; i += 150) {
    const part = phones.slice(i, i + 150);
    dials.push(...await selectAllPages(() => supabase.from('cold_calls').select('call_id,phone10,agent_email,agent_name,called_at')
      .in('phone10', part).order('called_at', { ascending: false }).order('call_id', { ascending: false })));
  }
  const byPhone = new Map(), names = new Map();
  for (const d of dials) {
    const e = str(d.agent_email).toLowerCase();
    if (!e) continue;
    if (!byPhone.has(d.phone10)) byPhone.set(d.phone10, []);
    byPhone.get(d.phone10).push({ e, t: Date.parse(d.called_at) });
    if (d.agent_name) names.set(d.agent_name, names.has(d.agent_name) && names.get(d.agent_name) !== e ? '' : e);
  }
  const dialer = new Map();
  for (const r of rows) {
    if (!r.last_dial_at) continue;
    const t = Date.parse(r.last_dial_at), list = byPhone.get(r.phone10) || [];
    const hit = list.find(d => Math.abs(d.t - t) < 60000) || list.find(d => d.t <= t);
    if (hit) dialer.set(r.call_id, hit.e);
  }
  const known = new Map([...names].filter(([, e]) => e));
  cb.dialer = keep ? new Map([...cb.dialer, ...dialer]) : dialer;
  cb.nameEmail = keep ? new Map([...cb.nameEmail, ...known]) : known;
}
/** The login that dialled this caller last, or '' when there is no dial (or it can't be tied to a login). */
const dialerOf = r => cb.dialer.get(r.call_id) || cb.nameEmail.get(r.last_dial_agent) || '';

const typing = () => document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
const repaint = () => { if (state.pipeline === 'cold_calling' && !typing()) render(); };

/** Realtime: the one row that changed is updated in place. After a dropped connection the list is read again. */
function watch() {
  if (cb.channel) return;
  cb.channel = supabase.channel('inbound-calls-' + Math.random().toString(36).slice(2, 8))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'inbound_calls' }, async (p) => {
      if (cb.loading) { cb.pending.push(p); return; }
      if (!cb.rows) return;
      cb.rows = applyCallEvent(cb.rows, p, sinceIso());
      const row = p.new;
      if (row && row.last_dial_at && !cb.dialer.has(row.call_id)) {
        await loadDialers([row], true).catch(() => null);
      }
      repaint();
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') { if (cb.dropped) { cb.dropped = false; loadCallbacks(); } }
      else cb.dropped = true;
    });
}

/** One entry per caller: every call from that number, newest first. */
function groupByCaller(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = r.phone10 || 'call-' + r.call_id;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  }
  return [...by.values()];
}

function visibleRows(canSee) {
  const me = str(currentUser && currentUser.email).toLowerCase();
  return (cb.rows || []).filter(r => {
    if (!isSdr()) return true;
    return !isAcqRow(r) && dialerOf(r) === me; // only the callers this rep dialled last
  });
}

/** Open callers waiting, newest call of each judged (it carries the freshest match). */
const waitingGroups = rows => {
  const recent = Date.now() - RECENT_DAYS * 864e5;
  return groupByCaller(rows).filter(g => g.some(c => c.status === 'open') && Date.parse(g[0].called_at) >= recent);
};

/** Open callbacks the current user should ring, for the sub-tab badge. Follows the Client / Acquisition toggle. */
export function openCallbackCount(canSee) {
  if (!cb.rows && !cb.loading) loadCallbacks();
  return waitingGroups(visibleRows(canSee)).filter(g => inSide(g[0])).length;
}

const chip = (label, bg, fg) => `<span style="font-size:10px;font-weight:700;background:${bg};color:${fg};padding:2px 7px;border-radius:8px;white-space:nowrap">${esc(label)}</span>`;
const btn = (action, label, data, style = '') => `<button data-action="${action}" ${data} style="font-size:11px;padding:4px 10px;border:1px solid var(--border);background:#fff;border-radius:6px;cursor:pointer;font-weight:600;${style}">${label}</button>`;

const whose = x => (x.client_name ? `<b>${esc(x.client_name)}</b> lead` : x.side === 'acquisition' ? '<b>THT acquisition</b> lead' : 'Lead');

/** A probable match: who, and the evidence, said as a question. */
const WHY = {
  recent_dial: s => `we dialled ${esc(fmtPhone(s.phone10))} ${esc(String(s.minutes))} min before they rang, from a different number`,
  same_block: s => `we dialled ${esc(fmtPhone(s.phone10))}, a number in the same block, ${esc(when(s.dialled_at))}, from a different number`,
  voicemail_name: s => `in their voicemail they said "${esc(s.heard || '')}"`,
  voicemail_number: s => `in their voicemail they left ${esc(fmtPhone(s.heard || s.phone10))}, which is this lead's number`,
};
function suggestionLine(s) {
  const why = (WHY[s.reason] || WHY.same_block)(s);
  return `<span style="color:#92400e">Possibly <b>${esc(s.company || s.contact_name || fmtPhone(s.phone10))}</b>${s.contact_name && s.contact_name !== s.company ? ` (${esc(s.contact_name)})` : ''}, ${whose(s)}: ${why}. Not confirmed. Ring back, and attach the card if it's them.</span>`;
}

/** What an unmatched caller said, transcribed by callback-sync (unmatched callers only, Aidan 2026-12-22). */
function transcriptLine(calls) {
  const t = calls.map(c => str(c.voicemail_transcript)).find(Boolean);
  // a silent recording comes back as "you" / "Thank you." (whisper on silence): nothing worth showing
  if (!t || t.split(/\s+/).length < 4) return '';
  const short = t.length > 280 ? t.slice(0, 280) + '…' : t;
  return `<div title="${esc(t)}" style="font-size:12px;color:#334155;margin-top:6px;padding:6px 8px;background:#f8fafc;border-left:3px solid #cbd5e1;border-radius:4px"><b>Voicemail said:</b> <i>"${esc(short)}"</i></div>`;
}

function matchLine(r, repNames) {
  if (!r.match_source) return sugg(r) ? suggestionLine(sugg(r)) : '<span style="color:#b45309">No match: not on any card, dial or list. Ring back and attach it to a card.</span>';
  const who = whose(r);
  const dial = r.last_dial_at ? ` · ${esc(repNames.get(dialerOf(r)) || r.last_dial_agent || 'we')} dialled ${esc(when(r.last_dial_at))}${r.last_dial_outcome ? ` (${esc(r.last_dial_outcome)})` : ''}` : '';
  const stage = r.deal_stage && r.match_source !== 'cold_call' ? ` · card in <i>${esc(r.deal_stage)}</i>${r.deal_archived ? ' (archived)' : ''}` : '';
  const list = r.campaign_name ? ` · list: ${esc(r.campaign_name)}` : '';
  return who + dial + stage + list;
}

function attachHtml(r) {
  const opts = (state.deals || []).filter(d => str(d.company) || str(d.contact)).slice(0, 8000)
    .map(d => `<option value="${esc(`${str(d.company) || str(d.contact)} — ${str(d.contact)} · ${str(d.stage)} #${d.id}`)}">`).join('');
  return `<div style="display:flex;gap:6px;margin-top:8px">
    <input id="cb-attach-input" list="cb-attach-list" placeholder="Type a company or contact, pick the card" style="flex:1;padding:5px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px">
    <datalist id="cb-attach-list">${opts}</datalist>
    ${btn('cbAttachSave', 'Attach', `data-phone="${esc(r.phone10 || '')}"`, 'border-color:#7c3aed;color:#7c3aed')}
    ${btn('cbAttachCancel', 'Cancel', '')}
  </div>`;
}

function callerCard(calls, repNames) {
  const r = calls[0]; // newest call carries the freshest match
  const open = calls.filter(c => c.status === 'open');
  const name = r.company || r.contact_name || 'Unknown caller';
  const person = r.contact_name && r.contact_name !== r.company ? ` · ${esc(r.contact_name)}` : '';
  const s = sugg(r);
  const [srcLabel, bg, fg] = SOURCE[r.match_source] || (s ? ['Possible match', '#fffbeb', '#92400e'] : ['No match', '#fee2e2', '#b91c1c']);
  const sOnBoard = s && s.deal_id && !s.deal_archived && (state.deals || []).some(d => String(d.id) === String(s.deal_id));
  const times = calls.length > 1 ? ` · rang ${calls.length}×` : '';
  const vm = calls.find(c => c.call_type === 'voicemail' && c.recording_url);
  const onBoard = r.deal_id && !r.deal_archived && (state.deals || []).some(d => String(d.id) === String(r.deal_id));
  const phone = esc(r.phone10 || '');
  const done = r.status !== 'open';
  const claim = liveClaim(calls);
  const mine = !!claim && claim.email === str(currentUser && currentUser.email).toLowerCase();
  const blocked = !!claim && !mine && isSdr(); // a manager may still act; the database enforces the same rule
  const off = blocked ? ' disabled' : '';
  const dim = blocked ? ';opacity:.45;cursor:default' : '';
  const callId = esc(String((open[0] || r).call_id));
  const claimLine = !claim ? '' : `<div style="font-size:12px;margin-top:6px;color:${mine ? '#15803d' : '#b45309'};font-weight:700">${mine ? "You're on this one" : esc(claim.name) + ' is on this one'}<span style="font-weight:400;color:#94a3b8"> · until ${esc(new Date(claim.until).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }))}</span>${mine || !isSdr() ? ' ' + btn('cbRelease', 'Release', `data-id="${callId}"`) : ''}</div>`;
  const doneTxt = r.status === 'called_back' ? `Called back${r.handled_by ? ' by ' + esc(r.handled_by) : ''}${r.handled_at ? ', ' + esc(when(r.handled_at)) : ''}`
    : r.status === 'dismissed' ? `Dismissed${r.handled_by ? ' by ' + esc(r.handled_by) : ''}` : 'Answered live';
  return `<div style="background:#fff;border:1px solid var(--border);border-radius:8px;padding:10px 12px;margin-bottom:8px${done ? ';opacity:.75' : ''}">
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
      <div style="min-width:0">
        <div style="font-size:13px;font-weight:700;color:#0f172a">${esc(name)}<span style="font-weight:400;color:#475569">${person}</span></div>
        <div style="font-size:12px;color:#334155;margin-top:2px"><b>${esc(fmtPhone(r.contact_number || r.phone10))}</b> · ${esc(TYPE[r.call_type] || r.call_type || '')} on the ${esc(r.line_name || fmtPhone(r.justcall_number))} line · ${esc(ago(r.called_at))}${times}</div>
      </div>
      <div style="display:flex;gap:4px;flex-shrink:0">${chip(srcLabel, bg, fg)}${r.match_count > 1 ? chip(`on ${r.match_count} clients' lists`, '#fee2e2', '#b91c1c') : ''}</div>
    </div>
    <div style="font-size:12px;color:#475569;margin-top:6px">${matchLine(r, repNames)}</div>
    ${transcriptLine(calls)}
    ${done ? `<div style="font-size:11px;margin-top:6px;color:#15803d"><b>${doneTxt}</b>${r.handled_note ? ' · ' + esc(r.handled_note) : ''}</div>` : `
    ${claimLine}
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
      ${btn('cbCall', 'Call back', `data-id="${callId}" data-phone="${phone}" data-line="${esc(r.justcall_number || '')}" data-title="${esc(name)}" data-deal="${esc(onBoard ? r.deal_id : '')}"${off}`, 'background:#f97316;border-color:#f97316;color:#fff' + dim)}
      ${onBoard ? btn('ccOpenDeal', 'Open card', `data-id="${esc(r.deal_id)}"`) : ''}
      ${vm ? `<a href="${esc(vm.recording_url)}" target="_blank" rel="noopener" style="font-size:11px;padding:4px 10px;border:1px solid var(--border);border-radius:6px;font-weight:600;color:#0f172a;text-decoration:none">▶ Voicemail</a>` : ''}
      ${btn('cbClose', 'Called back', `data-id="${callId}" data-status="called_back"${off}`, 'border-color:#16a34a;color:#15803d' + dim)}
      ${btn('cbClose', 'Dismiss', `data-id="${callId}" data-status="dismissed"${off}`, 'color:#64748b' + dim)}
      ${sOnBoard ? btn('cbAttachSuggested', `It's them: attach ${esc(s.company || 'that card')}`, `data-phone="${phone}" data-deal="${esc(s.deal_id)}"`, 'border-color:#92400e;color:#92400e') : ''}
      ${btn('cbAttach', r.match_source === 'deal' || r.match_source === 'manual' ? 'Change card' : 'Attach to card', `data-phone="${phone}"`)}
    </div>
    ${cb.attaching === r.phone10 ? attachHtml(r) : ''}
    ${open.length > 1 ? `<div style="font-size:11px;color:#94a3b8;margin-top:6px">${open.map(c => esc(when(c.called_at)) + ' ' + esc(TYPE[c.call_type] || '')).join(' · ')}</div>` : ''}`}
  </div>`;
}

/** The sub-tab body. section = the tab's card wrapper; canSee(clientName) = the SDR's assignment rule;
 *  reps = [{email, name}], the tab's rep list (the one Manager → "View the queue as" shows). */
export function renderCallbacks(section, canSee, reps = []) {
  if (!cb.rows) {
    if (!cb.loading) loadCallbacks();
    return section('Callbacks', '<div style="font-size:12px;color:#94a3b8">Loading…</div>');
  }
  if (cb.error) return section('Callbacks', `<div style="font-size:12px;color:#dc2626">${esc(cb.error)}</div>`);
  const visible = visibleRows(canSee);
  // Client / Acquisition, counted on the callers waiting now. SDRs never get the Acquisition button (they see none).
  const sides = SIDES.filter(([k]) => !(isSdr() && k === 'acquisition'));
  if (!sides.some(([k]) => k === cb.side)) cb.side = 'all';
  const waitingAll = waitingGroups(visible);
  const sideBtn = ([k, label]) => {
    const n = waitingAll.filter(g => isSide(g[0], k)).length;
    const on = cb.side === k;
    return `<button data-action="cbSide" data-side="${k}" style="font-size:12px;padding:4px 12px;border:1px solid ${on ? 'var(--purple)' : 'var(--border)'};background:${on ? '#f3e8ff' : '#fff'};color:${on ? 'var(--purple)' : 'var(--text-muted)'};border-radius:6px;cursor:pointer;font-weight:600">${label} (${n})</button>`;
  };
  const sideFilter = `<div style="display:flex;gap:6px;margin-bottom:10px">${sides.map(sideBtn).join('')}</div>`;
  const rows = visible.filter(inSide);
  const recent = Date.now() - RECENT_DAYS * 864e5;
  const doneSince = Date.now() - DONE_SHOW_DAYS * 864e5;
  const all = groupByCaller(rows);
  // Rep filter: the login that dialled this caller last. Anything else (no dial, a login no longer on the team) is "No dial on record".
  const NO_DIAL = '__none';
  const repNames = new Map(reps.map(r => [r.email, r.name]));
  const repOf = g => (repNames.has(dialerOf(g[0])) ? dialerOf(g[0]) : NO_DIAL);
  const since = Date.now() - RECENT_DAYS * 864e5;
  const waiting = all.filter(g => g.some(c => c.status === 'open') && Date.parse(g[0].called_at) >= since);
  const counts = new Map();
  for (const g of waiting) counts.set(repOf(g), (counts.get(repOf(g)) || 0) + 1);
  if (cb.rep && cb.rep !== NO_DIAL && !repNames.has(cb.rep)) cb.rep = '';
  const groups = cb.rep ? all.filter(g => repOf(g) === cb.rep) : all;
  const opt = (v, label) => `<option value="${esc(v)}"${cb.rep === v ? ' selected' : ''}>${esc(label)}</option>`;
  const repFilter = `<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;font-size:12px;color:#475569">Rep
    <select data-action="cbRep" style="padding:4px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px">
      ${opt('', `All reps (${waiting.length})`)}${reps.map(r => opt(r.email, `${r.name} (${counts.get(r.email) || 0})`)).join('')}${opt(NO_DIAL, `No dial on record (${counts.get(NO_DIAL) || 0})`)}
    </select></div>`;
  const isOpen = g => g.some(c => c.status === 'open');
  const openNow = groups.filter(g => isOpen(g) && Date.parse(g[0].called_at) >= recent);
  const older = groups.filter(g => isOpen(g) && Date.parse(g[0].called_at) < recent);
  const done = groups.filter(g => !isOpen(g) && g[0].call_type !== 'answered' && Date.parse(g[0].called_at) >= doneSince);
  const intro = `<div style="font-size:12px;color:#475569;margin-bottom:10px">Everyone who rang our JustCall lines and wasn't answered, matched to their card, the dial we made or the list they're on. Updated every 3 minutes. A callback clears by itself once anyone dials the number back; use <b>Called back</b> if you rang from another phone.</div>`;
  const list = gs => gs.map(g => callerCard(g, repNames)).join('');
  const toggle = (action, shown, n, label) => `<button data-action="${action}" style="font-size:12px;border:none;background:none;color:#2563eb;cursor:pointer;padding:0">${shown ? 'Hide' : 'Show'} ${label} (${n})</button>`;
  return section(`To call back (${openNow.length})`, (isSdr() ? sideFilter : intro + sideFilter + repFilter) + (openNow.length ? list(openNow) : '<div style="font-size:12px;color:#94a3b8">Nobody waiting. 🎉</div>'))
    + (older.length ? section(`Older than ${RECENT_DAYS} days, still open (${older.length})`, toggle('cbToggleOlder', cb.showOlder, older.length, 'them') + (cb.showOlder ? '<div style="margin-top:8px">' + list(older) + '</div>' : '')) : '')
    + (done.length ? section(`Dealt with, last ${DONE_SHOW_DAYS} days (${done.length})`, toggle('cbToggleDone', cb.showDone, done.length, 'them') + (cb.showDone ? '<div style="margin-top:8px">' + list(done) + '</div>' : '')) : '');
}

/** The client a card belongs to, the same way callback-sync reads it. */
const dealClient = d => str(d.coldCallClient) || (str(d.pipeline) === 'Client' ? str(d.stage) : '') || null;
/** The card's side, by callback-sync's rule (lib.ts candidateSide): keep the two in step. */
const dealSide = d => (dealClient(d) ? 'client' : ['Acquisition', 'Nurture', 'Renewal'].includes(str(d.pipeline)) ? 'acquisition' : 'unknown');

/** Attach every call from this number to a card, by hand. callback-sync never re-matches it afterwards. */
async function attachTo(el, phone, d) {
  const ids = (cb.rows || []).filter(r => r.phone10 === phone).map(r => r.call_id);
  el.disabled = true;
  const { data, error } = await supabase.from('inbound_calls').update({
    match_source: 'manual', side: dealSide(d), suggestion: null, deal_id: String(d.id), deal_archived: false,
    deal_stage: str(d.stage) || null, deal_pipeline: str(d.pipeline) || null, client_name: dealClient(d),
    company: str(d.company) || null, contact_name: str(d.contact) || null, interaction_written: false,
    matched_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).in('call_id', ids).select('call_id');
  // No rows back = nothing was written (no permission, or the calls are gone): that is a failure, not a save.
  const failed = error || (!data || data.length < ids.length ? new Error('the change was not saved') : null);
  if (failed) { reportError('write_failed', failed, { op: 'attach_callback' }); alert('Could not attach: ' + failed.message); el.disabled = false; return; }
  cb.attaching = null; cb.rows = null; loadCallbacks();
}

/** Why the database said no, in words. */
const refusal = (res) => {
  if (res.result === 'held') return `${res.claimed_by_name || 'Another rep'} is on this one.`;
  if (res.result === 'state_changed' || res.result === 'not_open' || res.result === 'already_closed') return `This callback was already dealt with${res.handled_by ? ' by ' + res.handled_by : ''}.`;
  if (res.result === 'forbidden') return 'Your sign-in has expired or has no access. Reload the page.';
  return 'This callback is no longer there.';
};

registerActions({
  /** Take the caller first, so two reps do not ring the same person, then dial. */
  async cbCall(el) {
    el.disabled = true;
    const { data, error } = await supabase.rpc('claim_callback', { p_id: Number(el.dataset.id), p_expected_state: 'open' });
    el.disabled = false;
    // A request that failed outright must not stop the rep ringing back: dial, and record that nobody was told.
    if (error) reportError('write_failed', error, { op: 'claim_callback' });
    else if (data && !data.ok) { alert(refusal(data)); loadCallbacks(); return; }
    callNumberInJustCall(el.dataset.phone, el.dataset.title, el.dataset.line || null, el.dataset.deal || null);
    repaint(); // the claim itself arrives over realtime
  },
  async cbRelease(el) {
    el.disabled = true;
    const { data, error } = await supabase.rpc('release_callback', { p_id: Number(el.dataset.id) });
    if (error || (data && data.result !== 'released' && data.result !== 'not_claimed')) {
      if (error) reportError('write_failed', error, { op: 'release_callback' });
      alert('Could not release: ' + (error ? error.message : refusal(data)));
    }
    loadCallbacks();
  },
  async cbClose(el) {
    el.disabled = true;
    const { data, error } = await supabase.rpc('close_callback', { p_id: Number(el.dataset.id), p_status: el.dataset.status });
    if (error || !data || !data.ok) {
      if (error) reportError('write_failed', error, { op: 'close_callback' });
      alert('Could not save: ' + (error ? error.message : data ? refusal(data) : 'the server did not confirm it'));
      el.disabled = false;
    }
    loadCallbacks();
  },
  cbAttach(el) { cb.attaching = el.dataset.phone; render(); },
  cbAttachCancel() { cb.attaching = null; render(); },
  async cbAttachSave(el) {
    const v = str(document.getElementById('cb-attach-input')?.value);
    const id = (/#([^#\s]+)$/.exec(v) || [])[1];
    const d = id && (state.deals || []).find(x => String(x.id) === id);
    if (!d) { alert('Pick a card from the list.'); return; }
    await attachTo(el, el.dataset.phone, d);
  },
  async cbAttachSuggested(el) {
    const d = (state.deals || []).find(x => String(x.id) === el.dataset.deal);
    if (!d) { alert('That card is no longer on the board.'); return; }
    await attachTo(el, el.dataset.phone, d);
  },
  cbSide(el) { cb.side = el.dataset.side || 'all'; render(); },
  cbRep(el, e) { if (e.type !== 'change') return; cb.rep = el.value; render(); },
  cbToggleOlder() { cb.showOlder = !cb.showOlder; render(); },
  cbToggleDone() { cb.showDone = !cb.showDone; render(); },
});
