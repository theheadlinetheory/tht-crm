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

import { state } from './app.js?v=20261218105952';
import { render } from './render.js?v=20261218105952';
import { supabase } from './supabase-client.js?v=20261218105952';
import { esc, str } from './utils.js?v=20261218105952';
import { currentUser, isSdr } from './auth.js?v=20261218105952';
import { registerActions } from './delegate.js?v=20261218105952';
import { callNumberInJustCall } from './dialer.js?v=20261218105952';

const LOOKBACK_DAYS = 30;
const RECENT_DAYS = 14;     // open callbacks older than this fold away under "Older"
const DONE_SHOW_DAYS = 7;

const cb = { rows: null, loading: false, error: '', attaching: null, showOlder: false, showDone: false, channel: null, rep: '', dialer: new Map(), nameEmail: new Map() };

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
const isAcq = r => !r.client_name && (r.deal_pipeline === 'Acquisition' || (r.match_source && r.match_source !== 'contact'));

async function loadCallbacks() {
  if (cb.loading) return;
  cb.loading = true;
  const since = new Date(Date.now() - LOOKBACK_DAYS * 864e5).toISOString();
  const { data, error } = await supabase.from('inbound_calls').select('*').gte('called_at', since)
    .order('called_at', { ascending: false }).limit(1000);
  cb.rows = error ? [] : (data || []);
  await loadDialers(cb.rows).catch(() => null);
  cb.error = error ? error.message : '';
  cb.loading = false;
  watch();
  render();
}

/** Which login made each caller's last dial. Fills cb.dialer (inbound call_id → email) and cb.nameEmail (a JustCall
 *  display name → email, only for names that belong to one login) as the fallback when the dial row is not found. */
async function loadDialers(rows) {
  const phones = [...new Set(rows.filter(r => r.last_dial_at && r.phone10).map(r => r.phone10))];
  const dials = [];
  for (let i = 0; i < phones.length; i += 150) {
    const { data, error } = await supabase.from('cold_calls').select('phone10,agent_email,agent_name,called_at')
      .in('phone10', phones.slice(i, i + 150)).order('called_at', { ascending: false }).limit(5000);
    if (error) throw error;
    dials.push(...(data || []));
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
  cb.dialer = dialer;
  cb.nameEmail = new Map([...names].filter(([, e]) => e));
}
/** The login that dialled this caller last, or '' when there is no dial (or it can't be tied to a login). */
const dialerOf = r => cb.dialer.get(r.call_id) || cb.nameEmail.get(r.last_dial_agent) || '';

/** Realtime: a new call or a close shows up without a reload (skipped while someone is typing). */
function watch() {
  if (cb.channel) return;
  cb.channel = supabase.channel('inbound-calls-' + Math.random().toString(36).slice(2, 8))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'inbound_calls' }, () => {
      cb.rows = null;
      const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      if (state.pipeline === 'cold_calling' && !typing) loadCallbacks();
    })
    .subscribe();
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
    return !isAcq(r) && dialerOf(r) === me; // only the callers this rep dialled last
  });
}

/** Open callbacks the current user should ring, for the sub-tab badge. */
export function openCallbackCount(canSee) {
  if (!cb.rows && !cb.loading) loadCallbacks();
  const recent = Date.now() - RECENT_DAYS * 864e5;
  return groupByCaller(visibleRows(canSee).filter(r => r.status === 'open' && Date.parse(r.called_at) >= recent)).length;
}

const chip = (label, bg, fg) => `<span style="font-size:10px;font-weight:700;background:${bg};color:${fg};padding:2px 7px;border-radius:8px;white-space:nowrap">${esc(label)}</span>`;
const btn = (action, label, data, style = '') => `<button data-action="${action}" ${data} style="font-size:11px;padding:4px 10px;border:1px solid var(--border);background:#fff;border-radius:6px;cursor:pointer;font-weight:600;${style}">${label}</button>`;

function matchLine(r, repNames) {
  if (!r.match_source) return '<span style="color:#b45309">No match: not on any card, dial or list. Ring back and attach it to a card.</span>';
  const who = r.client_name ? `<b>${esc(r.client_name)}</b> lead` : isAcq(r) ? '<b>THT acquisition</b> lead' : 'Lead';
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
  const [srcLabel, bg, fg] = SOURCE[r.match_source] || ['No match', '#fee2e2', '#b91c1c'];
  const times = calls.length > 1 ? ` · rang ${calls.length}×` : '';
  const vm = calls.find(c => c.call_type === 'voicemail' && c.recording_url);
  const onBoard = r.deal_id && !r.deal_archived && (state.deals || []).some(d => String(d.id) === String(r.deal_id));
  const phone = esc(r.phone10 || '');
  const done = r.status !== 'open';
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
    ${done ? `<div style="font-size:11px;margin-top:6px;color:#15803d"><b>${doneTxt}</b>${r.handled_note ? ' · ' + esc(r.handled_note) : ''}</div>` : `
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
      ${btn('cbCall', 'Call back', `data-phone="${phone}" data-line="${esc(r.justcall_number || '')}" data-title="${esc(name)}" data-deal="${esc(onBoard ? r.deal_id : '')}"`, 'background:#f97316;border-color:#f97316;color:#fff')}
      ${onBoard ? btn('ccOpenDeal', 'Open card', `data-id="${esc(r.deal_id)}"`) : ''}
      ${vm ? `<a href="${esc(vm.recording_url)}" target="_blank" rel="noopener" style="font-size:11px;padding:4px 10px;border:1px solid var(--border);border-radius:6px;font-weight:600;color:#0f172a;text-decoration:none">▶ Voicemail</a>` : ''}
      ${btn('cbClose', 'Called back', `data-phone="${phone}" data-status="called_back"`, 'border-color:#16a34a;color:#15803d')}
      ${btn('cbClose', 'Dismiss', `data-phone="${phone}" data-status="dismissed"`, 'color:#64748b')}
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
  const rows = visibleRows(canSee);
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
  return section(`To call back (${openNow.length})`, (isSdr() ? '' : intro + repFilter) + (openNow.length ? list(openNow) : '<div style="font-size:12px;color:#94a3b8">Nobody waiting. 🎉</div>'))
    + (older.length ? section(`Older than ${RECENT_DAYS} days, still open (${older.length})`, toggle('cbToggleOlder', cb.showOlder, older.length, 'them') + (cb.showOlder ? '<div style="margin-top:8px">' + list(older) + '</div>' : '')) : '')
    + (done.length ? section(`Dealt with, last ${DONE_SHOW_DAYS} days (${done.length})`, toggle('cbToggleDone', cb.showDone, done.length, 'them') + (cb.showDone ? '<div style="margin-top:8px">' + list(done) + '</div>' : '')) : '');
}

const me = () => (currentUser && (currentUser.name || currentUser.email)) || '';
const openIdsFor = phone => (cb.rows || []).filter(r => r.phone10 === phone && r.status === 'open').map(r => r.call_id);

/** The client a card belongs to, the same way callback-sync reads it. */
const dealClient = d => str(d.coldCallClient) || (str(d.pipeline) === 'Client' ? str(d.stage) : '') || null;

registerActions({
  cbCall(el) {
    callNumberInJustCall(el.dataset.phone, el.dataset.title, el.dataset.line || null, el.dataset.deal || null);
  },
  async cbClose(el) {
    const ids = openIdsFor(el.dataset.phone);
    if (!ids.length) return;
    el.disabled = true;
    const { error } = await supabase.from('inbound_calls').update({
      status: el.dataset.status, handled_by: me(), handled_at: new Date().toISOString(),
      handled_note: el.dataset.status === 'called_back' ? 'Marked by hand' : null, updated_at: new Date().toISOString(),
    }).in('call_id', ids);
    if (error) { alert('Could not save: ' + error.message); el.disabled = false; return; }
    cb.rows = null; loadCallbacks();
  },
  cbAttach(el) { cb.attaching = el.dataset.phone; render(); },
  cbAttachCancel() { cb.attaching = null; render(); },
  async cbAttachSave(el) {
    const v = str(document.getElementById('cb-attach-input')?.value);
    const id = (/#([^#\s]+)$/.exec(v) || [])[1];
    const d = id && (state.deals || []).find(x => String(x.id) === id);
    if (!d) { alert('Pick a card from the list.'); return; }
    const ids = (cb.rows || []).filter(r => r.phone10 === el.dataset.phone).map(r => r.call_id);
    el.disabled = true;
    const { error } = await supabase.from('inbound_calls').update({
      match_source: 'manual', deal_id: String(d.id), deal_archived: false, deal_stage: str(d.stage) || null,
      deal_pipeline: str(d.pipeline) || null, client_name: dealClient(d), company: str(d.company) || null,
      contact_name: str(d.contact) || null, interaction_written: false, matched_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).in('call_id', ids);
    if (error) { alert('Could not attach: ' + error.message); el.disabled = false; return; }
    cb.attaching = null; cb.rows = null; loadCallbacks();
  },
  cbRep(el, e) { if (e.type !== 'change') return; cb.rep = el.value; render(); },
  cbToggleOlder() { cb.showOlder = !cb.showOlder; render(); },
  cbToggleDone() { cb.showDone = !cb.showDone; render(); },
});
