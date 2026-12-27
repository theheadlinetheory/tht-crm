// ═══════════════════════════════════════════════════════════
// NOT A REAL LEAD — take a bad client lead out of the CRM AND out of Smartlead's positives
// ═══════════════════════════════════════════════════════════
// Tim, 2026-11-10: a client campaign showed 17 "positive replies" in Smartlead but
// only 3 were passed off, so the campaign (and what we have done for the client)
// looked better than it was. One button on a client lead's card now:
//   1. writes "Removed — Miscategorized · client lead: <reason>" on the Timeline.
//      The DB trigger interactions_miscategorized_to_smartlead (tht-crm-backend
//      20261109_miscategorized_to_smartlead.sql) hands that to the
//      smartlead-recategorize edge function, which moves the lead to
//      "DQ / out of service area" in its campaign. It only changes a lead that is
//      still positive there, so a person's own later tag is never overwritten.
//   2. archives the card with the reason, the same way the Archive button does.
// Staff only.
//
// Acquisition leads (asked for 2026-11-12) get the same button. It is a shortcut
// for Archive → "Miscategorized" in the removal picker (removal-reason.js): the
// same "Removed — Miscategorized" note (so the same trigger re-tags Smartlead,
// and level 02 of the sales pipeline counts it as removed by us) and the same
// "Miscategorized" archive status.
//
// Ioannis, 2026-11-18: client leads also get "Lost: not interested or no response
// after we worked it". That one is a REAL positive that fizzled, so it only
// archives the card (status "Lost: …") with a plain Timeline note. It does NOT
// write the "Removed — Miscategorized" note, so Smartlead keeps it as a positive.
// Dragging a client lead onto the board's Lost / Delete zone opens this same
// menu with Lost preselected (deal-modal.js doLostDrop). Only before any call: a lead that had a
// discovery call or a demo is told to use Archive, which asks how that ended.
import { state } from './app.js?v=20261227205331';
import { esc, jsArg } from './utils.js?v=20261227205331';
import { sbCreateInteraction, showToast } from './api.js?v=20261227205331';
import { isAdmin, isEmployee, currentUser } from './auth.js?v=20261227205331';
import { deleteDeal } from './deals.js?v=20261227205331';
import { REMOVAL_PREFIX, writeRemovalNote, leadStage } from './removal-reason.js?v=20261227205331';

const REASONS = [
  { label: 'Not actually interested',        hint: 'the AI tagged a no / an auto-reply / a question as positive' },
  { label: 'Wrong contact',                  hint: 'not the decision maker, left the company, wrong property' },
  { label: 'Not a fit for the client',       hint: 'outside the service area, wrong service, too small' },
  { label: 'Duplicate or existing customer', hint: 'already on the board, or already works with the client' },
  { label: 'Lost: not interested or no response after we worked it', lost: true,
    hint: 'a real positive reply that went nowhere. Archived as Lost; stays a positive in Smartlead' },
  { label: 'Other',                          hint: 'say why in the box below' },
];

// Zoran Properties (Greenblock), 2026-11-24: a lead already sent to the client was removed here as
// "Duplicate or existing customer" right after its pass-off, which took it off the client's invoice and the
// setter's pay. A delivered lead is never "not real" from our side — if the client rejects it, it is called
// back in the Lead Tracker (🚫 CB). So the button refuses once the lead has gone to the client.
export function wasDelivered(deal) {
  return !!(deal && (deal.pushedToTracker || deal.forwardedAt || deal.pushedToClientSheet));
}

// Who clicked, on every note this button writes (the CRM had no record of who removed Zoran).
function byWho() {
  const name = currentUser && (currentUser.name || currentUser.email);
  return name ? ` · by ${name}` : '';
}

export function isClientLead(deal) {
  return !!deal && deal.pipeline === 'Client' && deal.leadSource !== 'cold_call';
}

export function isAcqLead(deal) {
  return !!deal && deal.pipeline === 'Acquisition';
}

export function renderNotALeadButton(deal) {
  if (!(isClientLead(deal) || isAcqLead(deal)) || !(isAdmin() || isEmployee())) return '';
  if (isClientLead(deal) && wasDelivered(deal)) return '';
  return `<div style="margin-top:12px;padding-top:10px;border-top:1px solid #e9d5ff">
    <button onclick="event.stopPropagation();openNotALead(${jsArg(deal.id)})" title="Take this lead off the board and stop Smartlead counting it as a positive reply"
      style="padding:7px 14px;background:#fff;color:#b91c1c;border:1px solid #fca5a5;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--font)">
      Not a real lead: remove + recategorize in Smartlead
    </button>
  </div>`;
}

function acqModalHtml(deal) {
  return `<div class="modal" style="width:480px" onclick="event.stopPropagation()">
    <div class="modal-header"><h3>Not a real lead</h3><button class="modal-close" onclick="this.closest('.modal-overlay').remove()">×</button></div>
    <div class="modal-body">
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px">
        <b>${esc(deal.company || deal.contact || deal.email || 'This lead')}</b> is archived as <b>Miscategorized</b> (the AI tagged a
        non-positive reply as positive) and stops counting as a positive reply in Smartlead (moved to "DQ / out of service area").
        Same as Archive → Miscategorized.
      </div>
      <input id="not-a-lead-detail" type="text" placeholder="Detail (optional), e.g. auto-reply, said no" style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font)">
      <button id="not-a-lead-go" class="btn btn-primary" style="width:100%;margin-top:12px;justify-content:center;background:#dc2626;border-color:#dc2626"
        onclick="confirmNotALead(${jsArg(deal.id)})">Remove from CRM + recategorize in Smartlead</button>
    </div>
  </div>`;
}

const GO_LABEL = (lost) => lost ? 'Archive as Lost (Smartlead unchanged)' : 'Remove from CRM + recategorize in Smartlead';
const LOST_IDX = REASONS.findIndex(r => r.lost);

window.notALeadReasonChanged = () => {
  const idx = Number(document.querySelector('input[name="not-a-lead-reason"]:checked')?.value || 0);
  const btn = document.getElementById('not-a-lead-go');
  if (btn) btn.textContent = GO_LABEL(!!REASONS[idx]?.lost);
};

function modalHtml(deal, opts = {}) {
  if (isAcqLead(deal)) return acqModalHtml(deal);
  const sel = opts.preselectLost ? LOST_IDX : 0;
  return `<div class="modal" style="width:480px" onclick="event.stopPropagation()">
    <div class="modal-header"><h3>Not a real lead</h3><button class="modal-close" onclick="this.closest('.modal-overlay').remove()">×</button></div>
    <div class="modal-body">
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px">
        <b>${esc(deal.company || deal.contact || deal.email || 'This lead')}</b> leaves the board (it stays in the Archive) and
        stops counting as a positive reply in Smartlead (moved to "DQ / out of service area"). <b>Lost</b> only archives it: it stays a positive in Smartlead.
      </div>
      <div style="display:flex;flex-direction:column;gap:6px">
        ${REASONS.map((r, i) => `<label style="display:flex;gap:8px;align-items:flex-start;padding:8px;border:1px solid var(--border);border-radius:6px;cursor:pointer">
          <input type="radio" name="not-a-lead-reason" value="${i}" ${i === sel ? 'checked' : ''} onchange="notALeadReasonChanged()" style="margin-top:2px">
          <span><b style="font-size:13px">${esc(r.label)}</b><br><span style="font-size:11px;color:var(--text-muted)">${esc(r.hint)}</span></span>
        </label>`).join('')}
      </div>
      <input id="not-a-lead-detail" type="text" placeholder="Detail (optional)" style="width:100%;box-sizing:border-box;margin-top:10px;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font)">
      <button id="not-a-lead-go" class="btn btn-primary" style="width:100%;margin-top:12px;justify-content:center;background:#dc2626;border-color:#dc2626"
        onclick="confirmNotALead(${jsArg(deal.id)})">${GO_LABEL(!!REASONS[sel]?.lost)}</button>
    </div>
  </div>`;
}

// opts.preselectLost: opened from the board's Lost / Delete drop zone.
export function openNotALead(dealId, opts = {}) { return window.openNotALead(dealId, opts); }

window.openNotALead = async (dealId, opts = {}) => {
  const deal = state.deals.find(d => d.id === dealId);
  if (!deal) return;
  if (isClientLead(deal) && wasDelivered(deal)) {
    showToast('This lead was already sent to the client, so it can\'t be removed here. Archive it as Passed Off; if the client rejects it, mark it 🚫 CB in the Lead Tracker.', 'error');
    return;
  }
  if (isAcqLead(deal)) {
    // Miscategorized is a pre-call answer; past a call the outcome dropdown owns it.
    const info = await leadStage(dealId);
    if (info.stage !== 'pre') {
      showToast('This lead had a discovery call or a demo. Use Archive, which asks how it ended.', 'error');
      return;
    }
  }
  const overlay = document.createElement('div');
  overlay.id = 'not-a-lead-overlay';
  overlay.className = 'modal-overlay';
  overlay.onclick = () => overlay.remove();
  overlay.innerHTML = modalHtml(deal, opts);
  document.body.appendChild(overlay);
};

window.confirmNotALead = async (dealId) => {
  const deal = state.deals.find(d => d.id === dealId);
  const overlay = document.getElementById('not-a-lead-overlay');
  if (!deal) { overlay?.remove(); return; }
  if (isAcqLead(deal)) return confirmAcq(deal, overlay);
  const idx = Number(document.querySelector('input[name="not-a-lead-reason"]:checked')?.value || 0);
  const reason = REASONS[idx].label;
  const lost = !!REASONS[idx].lost;
  const detail = (document.getElementById('not-a-lead-detail')?.value || '').trim();
  if (reason === 'Other' && !detail) { showToast('Say why in the detail box', 'error'); return; }
  const btn = document.getElementById('not-a-lead-go');
  if (btn) { btn.disabled = true; btn.textContent = 'Removing…'; }

  const why = reason + (detail ? ' — ' + detail : '');
  if (lost) {
    // A real positive that fizzled: no "Removed — Miscategorized" note, so the
    // Smartlead trigger never fires. The note is a record only; if it fails,
    // archiving still goes ahead.
    try { await sbCreateInteraction({ deal_id: dealId, type: 'Note', content: `Archived · client lead: ${why} · marked in the CRM${byWho()}` }); }
    catch (e) { console.warn('[not-a-lead] Lost note not saved:', e); }
    overlay?.remove();
    // deleteDeal rejects when the lead was not archived (card put back, reason shown): no success message then.
    try { await deleteDeal(dealId, why, deal.stage, { checkVersion: true }); } catch (e) { return; }
    showToast('Archived as Lost. Smartlead is unchanged.', 'success');
    return;
  }
  try {
    // The trigger keys on this exact prefix ("Removed — Miscategorized").
    await sbCreateInteraction({ deal_id: dealId, type: 'Note', content: `${REMOVAL_PREFIX}Miscategorized · client lead: ${why} · marked in the CRM${byWho()}` });
  } catch (e) {
    // No note = no Smartlead change, so do not archive either: nothing half-done.
    showToast('Could not save the reason, nothing was removed: ' + (e && e.message || e), 'error');
    if (btn) { btn.disabled = false; btn.textContent = GO_LABEL(false); }
    return;
  }
  overlay?.remove();
  try { await deleteDeal(dealId, 'Not a real lead — ' + why, deal.stage, { checkVersion: true }); }
  catch (e) { if (e.result !== 'archived_differently') showToast('The reason was saved, but the lead is still on the board — archive it again.', 'error'); return; }
  showToast('Removed. Smartlead is being updated (if the lead is still positive there).', 'success');
};

// Acquisition: exactly what Archive → Miscategorized writes (removal-reason.js).
async function confirmAcq(deal, overlay) {
  const detail = (document.getElementById('not-a-lead-detail')?.value || '').trim();
  const btn = document.getElementById('not-a-lead-go');
  if (btn) { btn.disabled = true; btn.textContent = 'Removing…'; }
  // writeRemovalNote prefixes "Removed — " and toasts its own error.
  const ok = await writeRemovalNote(deal.id, 'Miscategorized' + (detail ? ': ' + detail : '') + byWho());
  if (!ok) {
    // No note = no Smartlead change, so do not archive either.
    if (btn) { btn.disabled = false; btn.textContent = 'Remove from CRM + recategorize in Smartlead'; }
    return;
  }
  overlay?.remove();
  try { await deleteDeal(deal.id, 'Miscategorized', undefined, { checkVersion: true }); }
  catch (e) { if (e.result !== 'archived_differently') showToast('The reason was saved, but the lead is still on the board — archive it again.', 'error'); return; }
  showToast('Removed. Smartlead is being updated (if the lead is still positive there).', 'success');
}
