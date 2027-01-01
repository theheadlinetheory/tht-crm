// ═══════════════════════════════════════════════════════════
// PASSOFF — Passoff instructions generator + transcript polling
// ═══════════════════════════════════════════════════════════

import { clientIdOf } from './client-info.js?v=20270101170000';
import { state, pendingWrites } from './app.js?v=20270101170000';
import { invokeEdgeFunction, sbUpdateDeal, camelToSnake, supabase } from './api.js?v=20270101170000';
import { esc, jsArg, str, confirmNoPlaceholders } from './utils.js?v=20270101170000';
import { refreshModal } from './render.js?v=20270101170000';
import { isAdmin, isStaff, isSdr } from './auth.js?v=20270101170000';
import { renderCallPoints } from './call-points.js?v=20270101170000';
import { isClientEmailLead, prepareBookingCall, sourceBody, rememberSource, renderPassoffSource } from './passoff-source.js?v=20270101170000'; // brief 7 B
import { chooseCalls, callsBody, rememberCalls, renderCallsUsed } from './passoff-calls.js?v=20270101170000'; // several conversations, 2026-12-16
import { passoffInFlight, buttonState, textLocked, onScreenText, reviseBody, checkDraft, mayHaveFinished, recoveredDrafts, sendOnce, leadInfoBlock, calNotesAfterEdit, calNotesUntouched, relabelInfoLine, prefillAfterCardEdit, CARD_FIELD_LABELS, bookingPhrases, fillAppointmentTime, passoffCardStatus, passoffRunning, noteStoppedPassoff } from './passoff-core.js?v=20270101170000';

// passoffInFlight (passoff-core.js): what is running per deal + action (generate / revise / send /
// gmail-draft). Renders draw the buttons from it, so a re-render mid-request can no longer bring them
// back idle (Tim, 2026-11-12). cold-call-email.js shares it for the Gmail draft button.

const isOpen = dealId => !!state.selectedDeal && String(state.selectedDeal.id) === String(dealId);

// Deals whose last draft was written without the Smartlead email thread (generate-passoff threadMissing, audit
// A4 #1, 2026-11-13). The card says so until the next draft, so the SDR checks the reply before sending.
const threadMissing = new Set();

// Draw the in-flight state onto the card that is on screen now, without waiting for a re-render.
export function paintPassoffButtons(dealId) {
  for (const el of document.querySelectorAll('[data-passoff-deal]')) {
    if (el.dataset.passoffDeal !== String(dealId)) continue;
    if (el.dataset.passoffAction === 'text') {
      const locked = textLocked(passoffInFlight, dealId);
      if (locked && document.activeElement === el) el.blur();
      el.disabled = locked;
      continue;
    }
    const st = buttonState(passoffInFlight, dealId, el.dataset.passoffAction, el.dataset.idleLabel || '');
    el.disabled = st.disabled;
    if (el.dataset.idleLabel !== undefined) el.textContent = st.label; // buttons without one keep their own markup
  }
}

// Attributes for a pass-off button, drawn from the in-flight map.
function btnAttrs(dealId, action, idleLabel) {
  const st = buttonState(passoffInFlight, dealId, action, idleLabel);
  return { attrs: `data-passoff-deal="${esc(String(dealId))}" data-passoff-action="${action}" data-idle-label="${esc(idleLabel)}"${st.disabled ? ' disabled' : ''}`, label: esc(st.label) };
}

function textAttrs(dealId) {
  return `data-passoff-deal="${esc(String(dealId))}" data-passoff-action="text"${textLocked(passoffInFlight, dealId) ? ' disabled' : ''}`;
}

// ─── Transcript Polling ───
// One poller per deal: calling deal B used to cancel deal A's polling (Tim, 2026-11-12).

const transcriptPolls = new Map(); // deal id -> { timer, count }
const MAX_POLL_ATTEMPTS = 10;
const POLL_INTERVAL_MS = 30000;

export function startTranscriptPolling(dealId, phone) {
  stopTranscriptPolling(dealId);
  transcriptPolls.set(String(dealId), { timer: null, count: 0 });
  pollTranscript(dealId, phone);
}

/** Stops one deal's poller, or every poller when called without a deal (closing the card). */
export function stopTranscriptPolling(dealId) {
  const ids = dealId === undefined ? [...transcriptPolls.keys()] : [String(dealId)];
  for (const id of ids) {
    const p = transcriptPolls.get(id);
    if (p && p.timer) clearTimeout(p.timer);
    transcriptPolls.delete(id);
  }
}

async function pollTranscript(dealId, phone) {
  const p = transcriptPolls.get(String(dealId));
  if (!p) return; // stopped meanwhile
  if (p.count >= MAX_POLL_ATTEMPTS) {
    stopTranscriptPolling(dealId);
    return;
  }
  p.count++;

  try {
    const resp = await invokeEdgeFunction('justcall-transcript', { phone, dealId });
    if (transcriptPolls.get(String(dealId)) !== p) return; // stopped or restarted meanwhile
    if (resp.transcript) {
      const deal = state.deals.find(d => String(d.id) === String(dealId));
      if (deal) {
        setLocal(dealId, 'callTranscript', resp.transcript);
        // Compared an object with an id, so the open card never showed the transcript (Tim, 2026-11-12).
        if (isOpen(dealId)) refreshModal();
      }
      stopTranscriptPolling(dealId);
      return;
    }
    if (resp.pending) {
      p.timer = setTimeout(() => pollTranscript(dealId, phone), POLL_INTERVAL_MS);
    } else {
      stopTranscriptPolling(dealId);
    }
  } catch (e) {
    console.warn('Transcript poll error:', e);
    stopTranscriptPolling(dealId);
  }
}

// ─── Calendly notes follow the pass-off box ───
// The calendar invite carries the same details as the pass-off (Ioannis, 2026-11-06). The pass-off
// box is the one copy (Aidan, 2026-12-02): whenever its lead-info part (Business: … Instructions)
// changes, typed by hand or rewritten by Claude, the Calendly notes become that part. A brand-new
// draft only fills the Calendly box when nobody typed there. Rules in passoff-core.js.
const lastAutoCalNotes = new Map(); // deal id -> the block we last put in

function putCalendlyNotes(dealId, notes) {
  lastAutoCalNotes.set(String(dealId), notes);
  // The boxes on the open card (Calendly clients / "Send Instructions" for the others).
  if (isOpen(dealId)) {
    for (const id of ['cal-prefill-notes', 'send-instructions-notes']) {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) el.value = notes;
    }
  }
  // Same debounced save as typing in the Calendly box, so the two can never write out of order.
  window.savePrefillField(dealId, 'calNotes', notes);
}

/** before / after: the pass-off text. fresh = a new draft (Draft / Start over), not an edit. */
function syncCalendlyNotes(dealId, before, after, fresh, claudeNotes) {
  const deal = state.deals.find(d => String(d.id) === String(dealId)) || state.selectedDeal;
  if (fresh) {
    if (!calNotesUntouched(deal && deal.calNotes, before, lastAutoCalNotes.get(String(dealId)))) return;
    const notes = leadInfoBlock(after) || str(claudeNotes).trim();
    if (notes) putCalendlyNotes(dealId, notes);
    return;
  }
  const notes = calNotesAfterEdit(before, after);
  if (notes !== null && notes !== str(deal && deal.calNotes).trim()) putCalendlyNotes(dealId, notes);
}

// ─── Talking to generate-passoff (C1) ───
// 90s abort (the server gives up at ~55s). On our abort or a dropped connection the server may
// still have finished, so re-read the deal and show what it saved instead of "timed out".

async function callGeneratePassoff(dealId, body, before) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    return { live: true, resp: checkDraft(await invokeEdgeFunction('generate-passoff', body, controller.signal)) };
  } catch (e) {
    if (!mayHaveFinished(e)) throw e;
    let row = null;
    try {
      const { data, error } = await supabase.from('deals')
        .select('passoff_instructions, passoff_lead_message, call_points').eq('id', dealId).maybeSingle();
      if (!error) row = data;
    } catch { /* offline: fall through to the timeout message */ }
    const got = recoveredDrafts(row, before);
    if (!got) throw new Error(e.name === 'AbortError' ? 'Request timed out — try again' : 'Connection lost — try again');
    return { live: false, resp: got };
  } finally {
    clearTimeout(timeout);
  }
}

function applyDrafts(dealId, resp) {
  setLocal(dealId, 'passoffInstructions', resp.instructions);
  if (resp.leadMessage !== undefined) setLocal(dealId, 'passoffLeadMessage', resp.leadMessage);
  if (Array.isArray(resp.callPoints)) setLocal(dealId, 'callPoints', resp.callPoints.join('\n')); // call-points.js
  else if (typeof resp.callPoints === 'string') setLocal(dealId, 'callPoints', resp.callPoints);
}

// ─── Generate Passoff ───

async function generatePassoff(dealId, clientName) {
  if (!passoffInFlight.begin(dealId, 'generate')) return; // already running for this deal
  paintPassoffButtons(dealId);
  try {
    const before = onScreenText(document.getElementById('passoff-text')?.value, currentCopy(dealId, 'passoffInstructions'));
    await flushPassoffSaves(dealId); // the database matches the screen, so a re-read after a timeout is comparable
    // Client email lead booked on a call: transcribe the booking call into the card first (passoff-source.js).
    const deal = state.deals.find(d => String(d.id) === String(dealId)) || state.selectedDeal;
    const emailLead = isClientEmailLead(deal);
    // Two or more conversations with this lead: ask which to draft from (passoff-calls.js). One call: keys is
    // null and everything below runs as it always has.
    const pick = await chooseCalls(dealId, clientName, emailLead ? sourceBody(dealId) : {});
    if (pick.cancelled) return;
    if (emailLead && !pick.keys) {
      const transcript = await prepareBookingCall(dealId);
      if (transcript) setLocal(dealId, 'callTranscript', transcript);
    }
    const { live, resp } = await callGeneratePassoff(dealId,
      { dealId, clientId: clientIdOf(clientName), clientName, ...(emailLead ? sourceBody(dealId) : {}), ...(pick.keys ? { calls: pick.keys } : {}) }, before);
    applyDrafts(dealId, resp);
    if (live) rememberCalls(dealId, resp);
    if (live && emailLead) rememberSource(dealId, resp);
    if (live) {
      if (resp.threadMissing) threadMissing.add(String(dealId)); else threadMissing.delete(String(dealId));
    }
    syncCalendlyNotes(dealId, before, resp.instructions, true, resp.calendlyNotes);
  } catch (e) {
    alert('Failed to generate passoff: ' + e.message);
  } finally {
    passoffInFlight.end(dealId, 'generate');
    // refreshModal() alone only swaps the activity/meeting/reply boxes, never this panel.
    if (isOpen(dealId)) refreshModal(true); else paintPassoffButtons(dealId);
  }
}

async function regeneratePassoff(dealId, clientName) {
  if (passoffInFlight.any(dealId)) return;
  if (!confirm('This will overwrite your current edits. Continue?')) return;
  generatePassoff(dealId, clientName);
}

// ─── Save Passoff Text (debounced) ───

// Every in-memory copy of the deal gets the text on each keystroke (state.selectedDeal can be a
// different object from the state.deals row after a background sync); only the write is debounced.
function setLocal(dealId, field, value) {
  for (const d of new Set([state.deals.find(x => String(x.id) === String(dealId)), state.selectedDeal])) {
    if (d && String(d.id) === String(dealId)) d[field] = value;
  }
}

function currentCopy(dealId, field) {
  const row = state.deals.find(d => String(d.id) === String(dealId));
  return onScreenText(row && row[field], isOpen(dealId) ? state.selectedDeal[field] : '');
}

// One pending save per deal + field. A single shared timer let typing on card B cancel card A's
// unsaved text (Tim, 2026-11-12).
const pendingSaves = new Map(); // "dealId|field" -> { timer, dealId, field, text }

function writeSave(p) {
  pendingWrites.value++;
  return sbUpdateDeal(p.dealId, camelToSnake({ [p.field]: p.text }))
    .catch(e => console.error('Saving pass-off text failed:', e))
    .finally(() => { pendingWrites.value--; });
}

function queueSave(dealId, field, text) {
  const key = String(dealId) + '|' + field;
  const old = pendingSaves.get(key);
  if (old) clearTimeout(old.timer);
  const p = { dealId, field, text, timer: null };
  p.timer = setTimeout(() => { pendingSaves.delete(key); writeSave(p); }, 1500);
  pendingSaves.set(key, p);
}

/** Write every pending pass-off box save now (or just this deal's). For closing / switching cards. */
export function flushPassoffSaves(dealId) {
  const writes = [];
  for (const [key, p] of pendingSaves) {
    if (dealId !== undefined && String(p.dealId) !== String(dealId)) continue;
    clearTimeout(p.timer);
    pendingSaves.delete(key);
    writes.push(writeSave(p));
  }
  return Promise.all(writes);
}

function savePassoffText(dealId, text) {
  syncCalendlyNotes(dealId, currentCopy(dealId, 'passoffInstructions'), text, false);
  setLocal(dealId, 'passoffInstructions', text);
  queueSave(dealId, 'passoffInstructions', text);
}

function saveLeadMessage(dealId, text) {
  setLocal(dealId, 'passoffLeadMessage', text);
  queueSave(dealId, 'passoffLeadMessage', text);
}

// ─── A card field edited after the notes were written (Marcell, 2026-12-04) ───
// Guest Name / Guest Email, the Calendly notes and the pass-off are their own text, drawn or saved
// before the edit: a contact renamed on the card still went to Calendly under the old name. Each
// keystroke in a card field now carries into them, while they still hold the card's old value
// (rules in passoff-core.js). An emptied field changes nothing; the next value replaces the old one.
const cardEditFrom = new Map(); // "dealId|field" -> the value the notes still carry while the field is empty

function followCard(dealId, field, boxId, before, now) {
  const saved = state.selectedDeal[field];
  const next = prefillAfterCardEdit(saved, before, now);
  if (next === null) return;
  const el = document.getElementById(boxId);
  if (el) el.value = next;
  if (str(saved).trim()) window.savePrefillField(dealId, field, next);
}

export function cardFieldEdited(dealId, key, prevVal, val) {
  if (!isOpen(dealId)) return;
  const deal = state.selectedDeal;
  if (key === 'contact') followCard(dealId, 'calName', 'cal-prefill-name', prevVal || deal.company, val || deal.company);
  if (key === 'company') followCard(dealId, 'calName', 'cal-prefill-name', deal.contact || prevVal, deal.contact || val);
  if (key === 'email') followCard(dealId, 'calEmail', 'cal-prefill-email', prevVal, val);
  const label = CARD_FIELD_LABELS[key];
  if (!label) return;
  const k = String(dealId) + '|' + key;
  const was = cardEditFrom.has(k) ? cardEditFrom.get(k) : prevVal;
  if (!str(val).trim()) { cardEditFrom.set(k, was); return; }
  cardEditFrom.delete(k);
  // The pass-off first: its lead-info part is the one copy, and the Calendly notes follow it.
  if (!textLocked(passoffInFlight, dealId) && isStaff()) {
    const box = document.getElementById('passoff-text');
    const text = onScreenText(box ? box.value : '', currentCopy(dealId, 'passoffInstructions'));
    const next = relabelInfoLine(text, label, was, val);
    if (next !== null) { if (box) box.value = next; savePassoffText(dealId, next); }
  }
  const boxes = ['cal-prefill-notes', 'send-instructions-notes'].map(id => document.getElementById(id)).filter(Boolean);
  const saved = str(deal.calNotes);
  if (saved.trim()) {
    const next = relabelInfoLine(saved, label, was, val);
    if (next === null) return;
    if (lastAutoCalNotes.get(String(dealId)) === saved.trim()) lastAutoCalNotes.set(String(dealId), next.trim());
    for (const el of boxes) el.value = next;
    window.savePrefillField(dealId, 'calNotes', next);
    return;
  }
  // Nothing saved yet: the boxes hold the template as it was drawn from the card.
  for (const el of boxes) { const next = relabelInfoLine(el.value, label, was, val); if (next !== null) el.value = next; }
}

// ─── [APPOINTMENT TIME] → the booked time ───
// A draft made before the meeting was booked carries the placeholder (Aidan, 2026-12-02). Once the
// card has a date and time, both boxes get the phrase generate-passoff would have written, through
// the same save as typing. Runs after a booking is saved, when the card draws, and before a send.
// Nothing happens without a full booking, for At Your Convenience, or while Claude is writing.
export function fillPassoffAppointment(dealId, bookedDeal) {
  if (dealId === undefined || dealId === null || textLocked(passoffInFlight, dealId)) return;
  if (!isStaff()) return; // the pass-off is not the client's to write
  const open = isOpen(dealId) ? state.selectedDeal : null;
  const row = state.deals.find(d => String(d.id) === String(dealId));
  if ((open || row || {})._archived) return;
  const deal = [bookedDeal, open, row].find(d => d && String(d.id) === String(dealId) && bookingPhrases(d));
  const phrases = bookingPhrases(deal);
  if (!phrases) return;
  for (const [field, boxId, phrase, save] of [
    ['passoffInstructions', 'passoff-text', phrases.client, savePassoffText],
    ['passoffLeadMessage', 'passoff-lead-text', phrases.lead, saveLeadMessage],
  ]) {
    const box = open ? document.getElementById(boxId) : null;
    const text = onScreenText(box ? box.value : '', currentCopy(dealId, field));
    const filled = fillAppointmentTime(text, phrase);
    if (filled === text) continue;
    if (box) box.value = filled;
    save(dealId, filled);
  }
}
window.fillPassoffAppointment = fillPassoffAppointment;

// ─── Chat with Claude about the drafts (cold-call leads) ───
// The caller types what to change; generate-passoff (mode 'revise') rewrites both drafts on THT's key.
const chatLog = new Map(); // deal id → [{role, content}] for this session

async function reviseWithClaude(dealId, clientName) {
  const input = document.getElementById('passoff-chat-input');
  const instruction = (input && input.value || '').trim();
  if (!instruction) return;
  if (!passoffInFlight.begin(dealId, 'revise')) return;
  // Revise what is on screen, not the last saved copy (C1).
  const clientBox = document.getElementById('passoff-text');
  const leadBox = document.getElementById('passoff-lead-text');
  const clientText = clientBox ? clientBox.value : null;
  const leadText = leadBox ? leadBox.value : '';
  paintPassoffButtons(dealId); // locks + blurs both boxes, so a re-render has no typed text to put back over Claude's
  if (input) input.disabled = true;
  const log = chatLog.get(dealId) || [];
  let ok = false;
  try {
    await flushPassoffSaves(dealId);
    const body = { clientId: clientIdOf(clientName), ...reviseBody(dealId, clientName, instruction, log, clientText, leadText), ...callsBody(dealId) };
    const sent = clientText ?? currentCopy(dealId, 'passoffInstructions');
    const { resp } = await callGeneratePassoff(dealId, body, sent);
    log.push({ role: 'user', content: instruction });
    chatLog.set(dealId, log);
    applyDrafts(dealId, resp);
    syncCalendlyNotes(dealId, sent, resp.instructions, false);
    ok = true;
  } catch (e) {
    alert('Claude could not apply that: ' + e.message);
  } finally {
    passoffInFlight.end(dealId, 'revise');
    const inp = document.getElementById('passoff-chat-input');
    if (inp) { inp.disabled = false; if (ok) inp.value = ''; }
    // Only the card this revise was for (it used to refresh whichever card was open).
    if (isOpen(dealId)) refreshModal(true); else paintPassoffButtons(dealId);
  }
}

// ─── Send Passoff to Client ───

async function sendPassoffToClient(dealId, clientName) {
  if (passoffInFlight.any(dealId)) return; // a second click while the first send runs
  // What goes out is what is on screen: the box first, then whichever copy of the deal has the
  // text. This used to read only the state.deals row and return without a word when that copy
  // had lost the text (see realtime-merge.js) — the button looked dead (Ioannis, 2026-11-10).
  fillPassoffAppointment(dealId);
  const box = document.getElementById('passoff-text');
  const row = state.deals.find(d => String(d.id) === String(dealId));
  const open = isOpen(dealId) ? state.selectedDeal : null;
  const text = onScreenText(box ? box.value : '', row && row.passoffInstructions, open && open.passoffInstructions);
  if (!str(text).trim()) { alert('There is no pass-off text to send.'); return; }
  if (!confirmNoPlaceholders(text)) return;

  if (!passoffInFlight.begin(dealId, 'send')) return;
  paintPassoffButtons(dealId);
  const sentBefore = str((row && row.passoffSentAt) || (open && open.passoffSentAt));
  try {
    const body = { action: 'send_to_client_thread', dealId, clientId: clientIdOf(clientName), clientName, messageBody: text };
    // "Resend" is an explicit resend; "Send" on a pass-off someone already sent gets asked first (C2).
    if (sentBefore) body.resend = true;
    const resp = await sendOnce(b => invokeEdgeFunction('send-email', b), body, {
      confirm: msg => confirm(msg), canResend: !isSdr(), clientName, sentAt: sentBefore ? new Date(sentBefore).toLocaleString() : '',
    });
    if (resp === null) return; // they chose not to send again
    // send-email answers some refusals ("No email configured for client") with HTTP 200.
    if (!resp || resp.ok === false || resp.error) throw new Error((resp && resp.error) || 'No response from server');

    // send-email stamps passoff_sent_at itself, after Gmail accepted the message (C2). The browser used to write its
    // own clock over it, which made a second SDR's Resend fail its compare-and-set (audit A3 #7, 2026-11-13).
    // The card shows the server's time; the realtime echo brings the same value.
    setLocal(dealId, 'passoffInstructions', text);
    setLocal(dealId, 'passoffSentAt', resp.sentAt || new Date().toISOString());
    if (resp.warning) alert('Sent, but: ' + resp.warning);
  } catch (e) {
    // 409 while another SDR's send is still running (send-email's claim, A4 #18).
    if (e && (e.message === 'already_sent' || e.inProgress)) {
      alert('Someone else is sending this pass-off right now. Wait a minute, then check the card before sending again.');
      return;
    }
    alert('Failed to send passoff: ' + e.message);
  } finally {
    passoffInFlight.end(dealId, 'send');
    if (isOpen(dealId)) refreshModal(true); else paintPassoffButtons(dealId);
  }
}

// ─── Pass-off job status on the card ───
// Read once each time the card is opened; re-renders draw from what was read.
const jobStatus = new Map(); // deal id -> the last passoff-run answer
let jobCardId = null;

function jobStatusHtml(dealId) {
  const line = passoffCardStatus(jobStatus.get(String(dealId)));
  if (!line) return '';
  return `<div style="margin:0 0 8px 0;padding:6px 10px;background:#fef3c7;border:1px solid #fde68a;border-radius:6px;font-size:11px;color:#92400e">${esc(line.text)}${line.retry
    ? ` <button class="btn btn-ghost" style="font-size:11px;padding:2px 8px;margin-left:6px" onclick="retryPassoffClick(${jsArg(dealId)})"${passoffRunning.has(String(dealId)) ? ' disabled' : ''}>Retry pass-off</button>` : ''}</div>`;
}

const jobSlot = dealId => [...document.querySelectorAll('[data-passoff-job]')].find(el => el.dataset.passoffJob === String(dealId));

/** A newer answer (or just a repaint) for this deal's status line. */
export function notePassoffStatus(dealId, resp) {
  if (resp) jobStatus.set(String(dealId), resp);
  noteStoppedPassoff(state.stoppedPassoffs, dealId, resp);
  const el = jobSlot(dealId);
  if (el) el.innerHTML = jobStatusHtml(dealId);
}

function renderJobStatus(deal) {
  const id = String(deal.id);
  // The slot is not on screen yet = the card has just been opened.
  if (jobCardId !== id || !jobSlot(id)) {
    jobCardId = id;
    if (!passoffRunning.has(id)) {
      jobStatus.delete(id);
      setTimeout(async () => {
        try { notePassoffStatus(deal.id, await invokeEdgeFunction('passoff-run', { action: 'status', dealId: deal.id })); }
        catch { /* nothing to show */ }
      }, 0);
    }
  }
  return `<div data-passoff-job="${esc(id)}">${jobStatusHtml(deal.id)}</div>`;
}

// ─── Render ───

function fmtSentDate(isoStr) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    return d.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' });
  } catch { return ''; }
}

export function renderPassoffSection(deal, clientName) {
  if (!isStaff()) return '';
  if (deal.pipeline !== 'Client') return '';

  const hasInstructions = str(deal.passoffInstructions).trim();
  // The card is drawn as a string first, so the boxes are filled once it is on screen.
  if (/\[APPOINTMENT TIME\]/i.test(str(deal.passoffInstructions) + str(deal.passoffLeadMessage)) && bookingPhrases(deal)) {
    setTimeout(() => fillPassoffAppointment(deal.id, deal), 0);
  }
  const hasSent = str(deal.passoffSentAt).trim();
  const hasTranscript = str(deal.callTranscript).trim();

  let h = `<div style="margin:16px 0 8px 0;padding:12px;background:#fdf4ff;border:1px solid #e9d5ff;border-radius:8px">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
      <div style="font-size:12px;font-weight:700;color:#7c3aed">Passoff Instructions</div>
      ${hasSent ? `<div style="font-size:10px;color:#059669;font-weight:600">✓ Sent ${fmtSentDate(deal.passoffSentAt)}</div>` : ''}
    </div>`;
  h += renderJobStatus(deal);
  if (threadMissing.has(String(deal.id)) && hasInstructions) {
    h += `<div style="margin:0 0 8px 0;padding:6px 10px;background:#fef3c7;border:1px solid #fde68a;border-radius:6px;font-size:11px;color:#92400e">
      ⚠️ Smartlead's email thread could not be read, so this draft was written from the card only. Check the lead's reply before sending.</div>`;
  }

  const coldCall = str(deal.leadSource) === 'cold_call';
  if (coldCall && hasInstructions) {
    const log = chatLog.get(deal.id) || [];
    const box = 'width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);resize:vertical;margin-bottom:8px';
    const ask = btnAttrs(deal.id, 'revise', 'Ask Claude');
    const again = btnAttrs(deal.id, 'generate', 'Start over');
    const send = btnAttrs(deal.id, 'send', hasSent ? 'Resend pass-off to client' : 'Send pass-off to client');
    h += renderCallsUsed(deal);
    h += `<div style="font-size:11px;font-weight:700;color:#6b7280;margin-bottom:4px">1. Pass-off to ${esc(clientName)}</div>
    <textarea id="passoff-text" rows="9" data-keep-focus="1" ${textAttrs(deal.id)} oninput="savePassoffTextClick(${jsArg(deal.id)},this.value)" style="${box}">${esc(deal.passoffInstructions)}</textarea>
    ${renderCallPoints(deal, clientName)}
    <div style="font-size:11px;font-weight:700;color:#6b7280;margin-bottom:4px">2. Confirmation to the lead (saved as a draft in the client's cold-call inbox by "Create draft" below)</div>
    <textarea id="passoff-lead-text" rows="6" data-keep-focus="1" ${textAttrs(deal.id)} oninput="saveLeadMessageClick(${jsArg(deal.id)},this.value)" style="${box}">${esc(deal.passoffLeadMessage)}</textarea>
    <div style="background:#fff;border:1px solid #e9d5ff;border-radius:6px;padding:8px;margin-bottom:8px">
      <div style="font-size:11px;font-weight:700;color:#7c3aed;margin-bottom:4px">Ask Claude to change something</div>
      ${log.length ? `<div style="font-size:11px;color:#6b7280;margin-bottom:6px">${log.map(m => '✓ ' + esc(m.content)).join('<br>')}</div>` : ''}
      <div style="display:flex;gap:6px">
        <input id="passoff-chat-input" type="text" placeholder="e.g. The meeting is Thursday at 10am, and mention the gate code 4411"
          ${passoffInFlight.has(deal.id, 'revise') ? 'disabled' : ''}
          onkeydown="if(event.key==='Enter'){event.preventDefault();reviseWithClaudeClick(${jsArg(deal.id)},${jsArg(clientName)})}"
          style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
        <button id="passoff-chat-btn" class="btn btn-primary" ${ask.attrs} style="font-size:12px;background:#7c3aed;border-color:#7c3aed"
          onclick="reviseWithClaudeClick(${jsArg(deal.id)},${jsArg(clientName)})">${ask.label}</button>
      </div>
    </div>
    <div style="display:flex;gap:6px">
      <button class="btn btn-ghost" ${again.attrs} style="flex:1;justify-content:center;font-size:12px"
        onclick="regeneratePassoffClick(${jsArg(deal.id)},${jsArg(clientName)})">${again.label}</button>
      <button id="passoff-send-btn" class="btn btn-primary" ${send.attrs} style="flex:1;justify-content:center;font-size:12px;background:#7c3aed;border-color:#7c3aed"
        onclick="sendPassoffClick(${jsArg(deal.id)},${jsArg(clientName)})">${send.label}</button>
    </div>`;
  } else if (!hasInstructions) {
    const gen = btnAttrs(deal.id, 'generate', coldCall ? 'Draft pass-off + lead confirmation with Claude' : 'Generate Passoff Instructions');
    h += `<button id="passoff-generate-btn" class="btn btn-primary" ${gen.attrs}
      style="width:100%;justify-content:center;gap:6px;font-size:13px;background:#7c3aed;border-color:#7c3aed"
      onclick="generatePassoffClick(${jsArg(deal.id)},${jsArg(clientName)})">${gen.label}</button>
    <div style="font-size:10px;color:var(--text-muted);margin-top:6px">
      ${coldCall ? 'Claude reads the call (your JustCall notes, and the transcript when there is one) and drafts the pass-off, the lead confirmation and the Calendly notes. Book on Calendly first so the meeting time is on the card.'
        : renderPassoffSource(deal, clientName)}
    </div>`;
  } else {
    const again = btnAttrs(deal.id, 'generate', 'Regenerate');
    const send = btnAttrs(deal.id, 'send', hasSent ? 'Resend to Client' : 'Send to Client');
    h += renderPassoffSource(deal, clientName);
    h += `<textarea id="passoff-text" rows="8" data-keep-focus="1" ${textAttrs(deal.id)}
      oninput="savePassoffTextClick(${jsArg(deal.id)},this.value)"
      style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);resize:vertical;margin-bottom:8px">${esc(deal.passoffInstructions)}</textarea>
    <div style="display:flex;gap:6px">
      <button class="btn btn-ghost" ${again.attrs} style="flex:1;justify-content:center;font-size:12px"
        onclick="regeneratePassoffClick(${jsArg(deal.id)},${jsArg(clientName)})">${again.label}</button>
      <button id="passoff-send-btn" class="btn btn-primary" ${send.attrs} style="flex:1;justify-content:center;font-size:12px;background:#7c3aed;border-color:#7c3aed"
        onclick="sendPassoffClick(${jsArg(deal.id)},${jsArg(clientName)})">${send.label}</button>
    </div>`;
  }

  // Collapsible call transcript
  if (hasTranscript) {
    h += `<div style="margin-top:10px;border-top:1px solid #e9d5ff;padding-top:8px">
      <div onclick="toggleTranscriptSection()" style="cursor:pointer;font-size:11px;font-weight:600;color:#6b7280;display:flex;align-items:center;gap:4px">
        <span id="transcript-arrow">▶</span> Call Transcript
      </div>
      <div id="transcript-body" style="display:none;margin-top:6px;padding:8px;background:var(--bg);border-radius:6px;font-size:11px;color:var(--text);white-space:pre-wrap;max-height:300px;overflow-y:auto">${esc(deal.callTranscript)}</div>
    </div>`;
  }

  h += '</div>';
  return h;
}

// ─── Window Handlers ───

window.generatePassoffClick = function(dealId, clientName) {
  generatePassoff(dealId, clientName);
};
window.regeneratePassoffClick = function(dealId, clientName) {
  regeneratePassoff(dealId, clientName);
};
window.savePassoffTextClick = function(dealId, text) {
  savePassoffText(dealId, text);
};
window.saveLeadMessageClick = function(dealId, text) {
  saveLeadMessage(dealId, text);
};
window.reviseWithClaudeClick = function(dealId, clientName) {
  reviseWithClaude(dealId, clientName);
};
window.sendPassoffClick = function(dealId, clientName) {
  sendPassoffToClient(dealId, clientName);
};
window.retryPassoffClick = function(dealId) {
  window.executePassOff(dealId);
};
window.flushPassoffSaves = flushPassoffSaves;
window.toggleTranscriptSection = function() {
  const body = document.getElementById('transcript-body');
  const arrow = document.getElementById('transcript-arrow');
  if (body && arrow) {
    const show = body.style.display === 'none';
    body.style.display = show ? 'block' : 'none';
    arrow.textContent = show ? '▼' : '▶';
  }
};
