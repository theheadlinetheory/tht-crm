// ─── Booking texts + No-show button on cold-call demo cards (Tim, 2026-12-11) ───
// The SDR books the demo on the Calendly event "Demo Call with The Headline Theory - Cold Calling";
// backend ghl-cc-texts mirrors it into GoHighLevel, which texts the confirmation and reminders.
// The no-show texts (GHL workflow C: +5 min, +1 day, +3 days) start ONLY from the button here, never
// from absence or a stage drag: if we already reached the lead by email, phone or iMessage, a no-show
// text makes no sense. The panel ticks off each text as GoHighLevel sends it and can stop the
// sequence mid-flight. Since 2026-12-12 the card shows EVERY text as a progress bar (confirmation, day before,
// 1 hour before, no-show 1-3) and "Stop texts" stops whatever is still to come, before or after the call. All state lives in the backend (ghl_cc_sync); this file only calls
// ghl-cc-texts {action: status | noshow | stop, dealId}.
import { callEdgeFunction } from './edge-auth.js?v=20270101170000';
import { esc, jsArg } from './utils.js?v=20270101170000';

const FN = 'ghl-cc-texts';
const STALE_MS = 60_000;
const cache = new Map(); // dealId -> { at, data, error, busy }

const when = (iso) => iso
  ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : '';

/** The panel for a cold-call card. Paints from cache at once and refreshes in the background. */
export function renderCcNoshow(deal) {
  const c = cache.get(deal.id);
  if (!c || (!c.busy && Date.now() - c.at > STALE_MS)) load(deal.id, 'status');
  return `<div id="cc-noshow-${esc(deal.id)}">${panel(deal.id)}</div>`;
}

async function load(dealId, action) {
  const prev = cache.get(dealId) || {};
  cache.set(dealId, { ...prev, busy: true, at: prev.at || Date.now() });
  paint(dealId);
  let next;
  try {
    const { resp, data } = await callEdgeFunction(FN, { action, dealId });
    if (!resp.ok || data.ok === false) {
      next = { ...prev, error: data.error || `${FN} failed (${resp.status})` };
      if (action !== 'status') { cache.set(dealId, { ...next, busy: false, at: Date.now() }); return load(dealId, 'status').then(() => alert(next.error)); }
    } else {
      next = { data, error: null };
    }
  } catch (e) {
    next = { ...prev, error: e.message };
  }
  cache.set(dealId, { ...next, busy: false, at: Date.now() });
  paint(dealId);
}

function paint(dealId) {
  const el = document.getElementById(`cc-noshow-${dealId}`);
  if (el) el.innerHTML = panel(dealId);
}

const BOX = 'border-radius:8px;padding:8px 12px;margin-bottom:12px;font-size:12px;border:1px solid';

function panel(dealId) {
  const c = cache.get(dealId);
  // Always visible on a cold-call card (Tim, 2026-12-12: a hidden panel read as "the button is missing").
  if (!c || (!c.data && c.busy)) return `<div style="${BOX} #e2e8f0;background:#f8fafc;color:#64748b">📱 Booking texts: checking…</div>`;
  const d = c.data;
  if (!d) return `<div style="${BOX} #fecaca;background:#fef2f2;color:#991b1b">📱 Booking texts: could not load (${esc(c.error || 'unknown error')})
    <button onclick="ccNoshowRetry(${jsArg(dealId)});event.stopPropagation()" style="margin-left:8px;padding:2px 8px;border:1px solid #fca5a5;background:#fff;border-radius:5px;cursor:pointer">Retry</button></div>`;
  if (!d.texted) {
    return `<div style="${BOX} #e2e8f0;background:#f8fafc;color:#475569">
      <div style="margin-bottom:6px">📱 No booking texts on this card. Texts start when the demo is booked on the <b>Cold Calling demo link</b>.</div>
      <div style="display:flex;align-items:center;gap:10px">
        <button disabled style="padding:5px 12px;background:#cbd5e1;color:#fff;border:none;border-radius:6px;font-weight:600;cursor:not-allowed">No-show: start texts</button>
        <span>Unavailable: ${esc(d.blockedReason || 'this booking was never texted')}</span></div>
      ${d.lastError ? `<div style="margin-top:6px;color:#b91c1c">The confirmation did not go out: ${esc(d.lastError)}
        <button ${c.busy ? 'disabled' : ''} onclick="ccBookingRetry(${jsArg(dealId)});event.stopPropagation()" style="margin-left:8px;padding:2px 8px;border:1px solid #fca5a5;background:#fff;border-radius:5px;cursor:pointer">Retry confirmation text</button></div>` : ''}</div>`;
  }

  return texted(dealId, c, d);
}

// ─── Follow-up progress: every text this booking gets, in order (Tim, 2026-12-12) ───
const STEP_STYLE = {
  sent: ['✓', '#059669', '#d1fae5'], scheduled: ['○', '#4f46e5', '#e0e7ff'], skipped: ['–', '#94a3b8', '#f1f5f9'],
  stopped: ['✕', '#b91c1c', '#fee2e2'], missed: ['!', '#b45309', '#fef3c7'], not_started: ['○', '#cbd5e1', '#f8fafc'],
};
const STEP_WORD = { sent: 'sent', scheduled: 'due', skipped: 'skipped', stopped: 'stopped', missed: 'not seen', not_started: 'only if no-show' };

function stepsBar(steps) {
  return `<div style="display:flex;gap:4px;margin:6px 0">${steps.map((st) => {
    const [icon, fg, bg] = STEP_STYLE[st.state] || STEP_STYLE.not_started;
    const t = st.at || st.due;
    const tip = `${st.label}: ${STEP_WORD[st.state] || st.state}${t ? ' ' + when(t) : ''}${st.note ? ' (' + st.note + ')' : ''}`;
    return `<div title="${esc(tip)}" style="flex:1;min-width:0;background:${bg};border-top:3px solid ${fg};border-radius:4px;padding:3px 4px">
      <div style="font-weight:700;color:${fg};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${icon} ${esc(st.label)}</div>
      <div style="color:#475569;font-size:11px;white-space:nowrap">${esc(STEP_WORD[st.state] || st.state)}${t && st.state !== 'not_started' ? ' ' + esc(when(t)) : ''}</div></div>`;
  }).join('')}</div>`;
}

function texted(dealId, c, d) {
  const ns = d.noshow;
  const btn = (label, fn, color, enabled) => `<button ${enabled && !c.busy ? '' : 'disabled'} onclick="${fn}(${jsArg(dealId)});event.stopPropagation()"
    style="padding:5px 12px;background:${enabled ? color : '#cbd5e1'};color:#fff;border:none;border-radius:6px;font-weight:600;cursor:${enabled ? 'pointer' : 'not-allowed'}">${label}</button>`;
  const head = d.appointment?.status === 'confirmed'
    ? `📱 Texts for the demo on <b>${esc(when(d.appointment.startAt))}</b>`
    : `📱 GoHighLevel appointment ${esc(d.appointment?.status || '')}`;
  const nsLabel = ns.state === 'stopped' || ns.state === 'done' ? 'No-show: restart texts' : 'No-show: start texts';
  let h = `<div style="${BOX} #c7d2fe;background:#eef2ff;color:#1e1b4b">
    <div style="display:flex;align-items:center;gap:8px"><div style="flex:1">${head}</div>${c.busy ? '<span style="color:#6366f1">…</span>' : ''}</div>
    ${stepsBar(d.steps || [])}
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      ${ns.state === 'running' ? '' : btn(nsLabel, 'ccNoshowStart', '#dc2626', d.canStart)}
      ${btn('Stop texts', 'ccNoshowStop', '#475569', d.canStop)}
      <span style="color:#475569;flex:1;min-width:160px">${ns.state === 'running' ? 'No-show texts running.'
        : d.canStart ? 'No-show only if we have NOT reached them another way (email, phone, iMessage).' : esc(d.blockedReason || '')}</span></div>`;
  if (d.logRead === false) h += `<div style="color:#b45309;margin-top:4px">Could not read the GoHighLevel message log: ticks may lag.</div>`;
  if (c.error) h += `<div style="color:#b91c1c;margin-top:4px">${esc(c.error)}</div>`;
  return h + '</div>';
}

window.ccNoshowStart = (dealId) => {
  if (!confirm('Start the no-show texts (+5 min, +1 day, +3 days)?\n\nOnly do this if nobody has reached the lead another way.')) return;
  load(dealId, 'noshow');
};
window.ccNoshowRetry = (dealId) => load(dealId, 'status');
window.ccBookingRetry = (dealId) => {
  if (!confirm('Try to book the demo in GoHighLevel again? This texts the lead the confirmation.')) return;
  load(dealId, 'retry');
};
window.ccNoshowStop = (dealId) => {
  if (!confirm('Stop all texts still to come for this lead (reminders and/or no-show texts)?')) return;
  load(dealId, 'stop');
};
