// ─── Booking texts + No-show button on cold-call demo cards (Tim, 2026-12-11) ───
// The SDR books the demo on the Calendly event "Demo Call with The Headline Theory - Cold Calling";
// backend ghl-cc-texts mirrors it into GoHighLevel, which texts the confirmation and reminders.
// The no-show texts (GHL workflow C: +5 min, +1 day, +3 days) start ONLY from the button here, never
// from absence or a stage drag: if we already reached the lead by email, phone or iMessage, a no-show
// text makes no sense. The panel ticks off each text as GoHighLevel sends it and can stop the
// sequence mid-flight. All state lives in the backend (ghl_cc_sync); this file only calls
// ghl-cc-texts {action: status | noshow | stop, dealId}.
import { callEdgeFunction } from './edge-auth.js?v=20261212010440';
import { esc, jsArg } from './utils.js?v=20261212010440';

const FN = 'ghl-cc-texts';
const STEP_LABELS = ['+5 min', '+1 day', '+3 days'];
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
        <span>Unavailable: ${esc(d.blockedReason || 'this booking was never texted')}</span></div></div>`;
  }

  const appt = d.appointment?.status === 'confirmed'
    ? `Confirmation + reminders texted for <b>${esc(when(d.appointment.startAt))}</b>`
    : `GoHighLevel appointment ${esc(d.appointment?.status || '')}`;
  const ns = d.noshow;
  let h = `<div style="${BOX} #c7d2fe;background:#eef2ff;color:#1e1b4b">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
      <div style="flex:1">📱 ${appt}</div>${c.busy ? '<span style="color:#6366f1">…</span>' : ''}</div>`;

  if (ns.state === 'not_started') {
    const dis = !d.canStart || c.busy;
    h += `<div style="display:flex;align-items:center;gap:10px">
      <button ${dis ? 'disabled' : ''} onclick="ccNoshowStart(${jsArg(dealId)});event.stopPropagation()"
        style="padding:5px 12px;background:${dis ? '#cbd5e1' : '#dc2626'};color:#fff;border:none;border-radius:6px;font-weight:600;cursor:${dis ? 'not-allowed' : 'pointer'}">No-show: start texts</button>
      <span style="color:#475569">${d.canStart ? 'Only if we have NOT reached them another way (email, phone, iMessage).' : esc(d.blockedReason || '')}</span></div>`;
    h += `<div style="color:#94a3b8;margin-top:6px">${STEP_LABELS.map((l, i) => `○ Text ${i + 1} (${l})`).join(' · ')}</div>`;
  } else {
    const sent = ns.sent || [];
    const steps = STEP_LABELS.map((lbl, i) => sent[i]
      ? `<span style="color:#065f46">✓ Text ${i + 1} (${lbl}) sent ${esc(when(sent[i]))}</span>`
      : `<span style="color:${ns.state === 'stopped' ? '#94a3b8' : '#64748b'}">${ns.state === 'stopped' ? '✕' : '○'} Text ${i + 1} (${lbl})${ns.state === 'stopped' ? ' not sent' : ''}</span>`).join('<br>');
    const head = ns.state === 'running' ? `No-show texts running since ${esc(when(ns.startedAt))}`
      : ns.state === 'stopped' ? `No-show texts stopped ${esc(when(ns.stoppedAt))}` : 'No-show texts: all 3 sent';
    h += `<div style="display:flex;gap:10px;align-items:flex-start">
      <div style="flex:1"><b>${head}</b><br>${steps}</div>
      ${ns.state === 'running' ? `<button ${c.busy ? 'disabled' : ''} onclick="ccNoshowStop(${jsArg(dealId)});event.stopPropagation()"
        style="padding:5px 12px;background:#fff;color:#b91c1c;border:1px solid #fca5a5;border-radius:6px;font-weight:600;cursor:pointer">Stop sequence</button>` : ''}
      ${ns.state === 'stopped' && d.canStart ? `<button onclick="ccNoshowStart(${jsArg(dealId)});event.stopPropagation()"
        style="padding:5px 12px;background:#dc2626;color:#fff;border:none;border-radius:6px;font-weight:600;cursor:pointer">Restart</button>` : ''}</div>`;
  }
  if (c.error) h += `<div style="color:#b91c1c;margin-top:4px">${esc(c.error)}</div>`;
  return h + '</div>';
}

window.ccNoshowStart = (dealId) => {
  if (!confirm('Start the no-show texts (+5 min, +1 day, +3 days)?\n\nOnly do this if nobody has reached the lead another way.')) return;
  load(dealId, 'noshow');
};
window.ccNoshowRetry = (dealId) => load(dealId, 'status');
window.ccNoshowStop = (dealId) => {
  if (!confirm('Stop the no-show texts? Texts not sent yet will not go out.')) return;
  load(dealId, 'stop');
};
