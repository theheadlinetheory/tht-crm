// ═══════════════════════════════════════════════════════════
// DIALER — JustCall Dialer (embedded iframe via SDK protocol)
// ═══════════════════════════════════════════════════════════
import { state } from './app.js?v=20261218102715';
import { str, esc, uid, getToday } from './utils.js?v=20261218102715';
import { invokeEdgeFunction, sbCreateActivity, camelToSnake } from './api.js?v=20261218102715';
import { getBestNumberForLead, getRegionForPhone, recordCallOutcome } from './number-health.js?v=20261218102715';
import { JUSTCALL_USER_MAP } from './config.js?v=20261218102715';
import { currentUser } from './auth.js?v=20261218102715';

const DIALER_URL = 'https://app.justcall.io/dialer';
let dialerReady = false;
let currentCallDealId = null;
let currentCallNumber = null; // outbound number used
let currentCallPhone = null;  // lead's phone
let justcallNumbers = [];     // numbers available in JustCall account

// Persistent iframe — created once, reused for all calls
let persistentIframe = null;

export function initJustCallDialer(){
  // Listen for SDK events from JustCall iframe
  window.addEventListener('message', (e) => {
    if(e.origin !== 'https://app.justcall.io') return;
    const data = e.data;
    if(!data) return;
    console.log('[JustCall msg]', JSON.stringify(data).substring(0, 500));

    // SDK events use data.name for event type
    const evtName = data.name || data.type || '';
    const evtData = data.data || data;

    if(evtName === 'logged-in-status' || evtName === 'login-status' || evtName === 'login') {
      dialerReady = true;
      const nums = evtData.login_numbers || data.login_numbers;
      if(nums && nums.length) {
        justcallNumbers = nums;
        console.log('[JustCall] Available numbers:', JSON.stringify(nums));
      }
    }
    if(evtName === 'call-ended' || evtName === 'hangup' || data.type === 'call-ended') {
      onCallEnded();
    }
  });
}

function getOrCreateIframe(){
  if(persistentIframe && document.body.contains(persistentIframe)) return persistentIframe;
  const iframe = document.createElement('iframe');
  iframe.id = 'justcall-dialer-iframe';
  let src = DIALER_URL;
  const jcId = currentUser && currentUser.email ? JUSTCALL_USER_MAP[currentUser.email.toLowerCase()] : null;
  if(jcId) src += '?agent_id=' + jcId;
  iframe.src = src;
  iframe.allow = 'microphone; autoplay; clipboard-read; clipboard-write; hid';
  iframe.style.cssText = 'width:100%;height:100%;border:none';
  persistentIframe = iframe;
  return iframe;
}

function sendToDialer(msg){
  const iframe = document.getElementById('justcall-dialer-iframe');
  if(iframe && iframe.contentWindow){
    iframe.contentWindow.postMessage(msg, 'https://app.justcall.io');
  }
}

export async function callInJustCall(dealId, phoneField){
  const deal = state.deals.find(d => d.id === dealId);
  if(!deal) return;
  const phone = phoneField === 'mobilePhone' ? (str(deal.mobilePhone) || str(deal.phone)) : (str(deal.phone) || str(deal.mobilePhone));
  if(!phone){ alert('No phone number on this deal.'); return; }
  openDialer({ phone, title: deal.contact || deal.company, dealId });
}

/**
 * Ring a number that may have no card (a callback from Cold Calling → Callbacks). callerId = the JustCall line to
 * call from — the one they rang, so they see a number they know. dealId, when the caller has a card, keeps the
 * usual outcome logging on that card.
 */
export function callNumberInJustCall(phone, title, callerId, dealId){
  if(!str(phone)){ alert('No phone number.'); return; }
  openDialer({ phone, title, dealId: dealId || null, callerId });
}

const toE164 = p => {
  const digits = String(p).replace(/\D/g, '');
  return digits.length === 10 ? '+1' + digits : '+' + digits;
};

function openDialer({ phone, title, dealId, callerId }){
  const formatted = toE164(phone);

  // A given line wins; otherwise smart number selection — healthiest number closest to the lead's area code,
  // falling back to the default JustCall number if health data isn't loaded.
  const bestNumber = callerId ? { number: toE164(callerId), region: '' } : getBestNumberForLead(formatted);
  const outboundNumber = bestNumber ? bestNumber.number : null;

  // Show the widget
  const widget = document.getElementById('justcall-widget');
  const titleEl = document.getElementById('justcall-widget-title');
  const dialerEl = document.getElementById('justcall-dialer');
  const formattedOutbound = outboundNumber ? outboundNumber.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3') : '';

  titleEl.textContent = title || formatted;
  widget.style.display = 'flex';
  widget.style.height = '90vh';
  dialerEl.style.display = '';

  const regionBadge = document.getElementById('justcall-region-badge');
  if(regionBadge) regionBadge.textContent = outboundNumber ? 'From: ' + formattedOutbound + (bestNumber && bestNumber.region ? ' (' + bestNumber.region + ')' : '') : '';

  // Track current call for outcome logging (no card = nothing to log against)
  currentCallDealId = dealId || null;
  currentCallNumber = outboundNumber;
  currentCallPhone = formatted;

  // Build dialer URL with destination + caller ID pre-selected
  let dialerSrc = DIALER_URL + '?numbers=' + encodeURIComponent(formatted);
  if(outboundNumber) dialerSrc += '&caller_id=' + encodeURIComponent(outboundNumber);
  const jcAgentId = currentUser && currentUser.email ? JUSTCALL_USER_MAP[currentUser.email.toLowerCase()] : null;
  if(jcAgentId) dialerSrc += '&agent_id=' + jcAgentId;

  // Check if we can reuse the existing iframe (same agent, no active call)
  const existing = document.getElementById('justcall-dialer-iframe');
  if(existing && existing.contentWindow){
    // Update src to load new call params — keeps same iframe element
    existing.src = dialerSrc;
  } else {
    dialerEl.innerHTML = '';
    const iframe = document.createElement('iframe');
    iframe.id = 'justcall-dialer-iframe';
    iframe.src = dialerSrc;
    iframe.allow = 'microphone; autoplay; clipboard-read; clipboard-write; hid';
    iframe.style.cssText = 'width:100%;height:100%;border:none';
    dialerEl.appendChild(iframe);
  }
}

async function onCallEnded(){
  if(!currentCallDealId || !currentCallPhone) return;
  const dealId = currentCallDealId;
  const number = currentCallNumber;
  const phone = currentCallPhone;
  currentCallDealId = null;
  currentCallNumber = null;
  currentCallPhone = null;
  const deal = state.deals.find(d => d.id === dealId);

  // NOTE: the deal-card touchpoint is NOT written here.
  //
  // JustCall posts call.completed and then call.updated (when the rep sets the
  // disposition) to the justcall-crm-touchpoint edge function, which writes and
  // then updates the timeline entry. Writing from here as well produced two
  // rows for one call — the browser stamps "now", the webhook stamps the call's
  // own start time, so they never dedupe against each other.
  //
  // It also means calls placed from the JustCall desktop or mobile app get a
  // touchpoint too, which this path could never see.

  try {
    let call = null;
    for(let attempt = 0; attempt < 3; attempt++){
      if(attempt > 0) await new Promise(r => setTimeout(r, 4000));
      const result = await invokeEdgeFunction('justcall-dialer', { action: 'call-log', phone: phone });
      call = result?.call;
      if(call?.type && call.type !== 'unknown') break;
    }
    // Answered = JustCall says so in any wording ("answered", "Answered", never "Unanswered"), or there was talk
    // time. No call found / unknown type = no definite result: null, not counted (Dec 2026).
    const t = String(call?.type || '').toLowerCase();
    const wasAnswered = !call || t === 'unknown' || !t ? ((call?.duration || 0) > 0 ? true : null)
      : (/answer/.test(t) && !/unanswer|not.?answer/.test(t)) || (call.duration || 0) > 0 ? true
      : /miss|unanswer|not.?answer|voicemail|busy|fail|abandon|no.?answer|cancel/.test(t) ? false : null;
    const duration = call?.duration || 0;
    const outcome = call?.type || 'unknown';

    await recordCallOutcome(number, wasAnswered);

    const region = getRegionForPhone(phone);
    const subject = outcome.charAt(0).toUpperCase() + outcome.slice(1)
      + (duration > 0 ? ' \u2014 ' + duration + 's' : '')
      + ' via ' + region;
    await sbCreateActivity(camelToSnake({
      id: uid(),
      dealId: dealId,
      type: 'Call',
      subject: subject,
      dueDate: getToday(),
      done: true,
      completedAt: new Date().toISOString(),
    }));

    // The webhook has had a few seconds by now — pull its touchpoint in.
    const { refreshModal } = await import('./render.js?v=20261218102715');
    // selectedDeal is the deal object, not its id — this never matched (Tim, 2026-11-12).
    if(state.selectedDeal && String(state.selectedDeal.id) === String(dealId)) refreshModal();

    if(wasAnswered && deal && deal.pipeline === 'Client' && phone){
      window.startTranscriptPolling && window.startTranscriptPolling(dealId, phone);
    }
  } catch(e){
    console.warn('[Dialer] Failed to log call outcome:', e);
  }
}

export function closeJustCallWidget(){
  document.getElementById('justcall-widget').style.display = 'none';
}

export function toggleJustCallMinimize(){
  const widget = document.getElementById('justcall-widget');
  const dialer = document.getElementById('justcall-dialer');
  const btn = document.getElementById('justcall-minimize-btn');
  if(dialer.style.display === 'none'){
    dialer.style.display = '';
    widget.style.height = '90vh';
    btn.textContent = '\u2500';
  } else {
    dialer.style.display = 'none';
    widget.style.height = 'auto';
    btn.textContent = '\u25A1';
  }
}

// Expose to inline HTML handlers
window.callInJustCall = callInJustCall;
window.closeJustCallWidget = closeJustCallWidget;
window.toggleJustCallMinimize = toggleJustCallMinimize;
