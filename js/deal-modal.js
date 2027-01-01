// ═══════════════════════════════════════════════════════════
// DEAL-MODAL — Deal detail modal, SmartLead thread viewer
// ═══════════════════════════════════════════════════════════
//
// NOTE: renderDealModal() is 450+ lines. It will be fully
// populated during the final migration. This module provides
// the key functions other modules depend on.

import { state, pendingWrites, pendingDealFields } from './app.js?v=20270101205556';
import { flushRealtimeQueue, showToast } from './api.js?v=20270101205556';
import { ACQUISITION_STAGES, NURTURE_STAGES, SOP_DAYS, REACTIVATION_DAYS, ACTIVITY_TYPES, ACTIVITY_ICONS, SUPABASE_URL, SUPABASE_ANON_KEY, detectCountry, ACQ_STRATEGY_BOOKERS, ACQ_DEMO_BOOKERS } from './config.js?v=20270101205556';
import { INDUSTRY_CHOICES, industryChoice } from './deal-industry.js?v=20270101205556';
import { CHANNEL_SOURCE_OPTIONS } from './acquisition-channel.js?v=20270101205556';
import { render, refreshModal } from './render.js?v=20270101205556';
import { writeKeepingVersion, knownVersion } from './archive-core.js?v=20270101205556';
import { invokeEdgeFunction, sbUpdateDeal, sbGetDealHeavyFields, camelToSnake, normalizeRow } from './api.js?v=20270101205556';
import { supabase } from './supabase-client.js?v=20270101205556';
import { casSave, liveUpdate, watchDeal } from './deal-cas.js?v=20270101205556';
import { esc, escAttr, safeUrl, jsArg, str, getToday, TODAY, uid, svgIcon, brandIcon, fmtDate, fmtTime12, fmtTimestamp, stripHtml, applyTemplate, availabilitySummary } from './utils.js?v=20270101205556';
import { DEFAULT_INSTRUCTIONS_TEMPLATE } from './settings.js?v=20270101205556';
import { renderBookingSmsButton } from './booking-sms.js?v=20270101205556';
import { renderColdCallEmailButton } from './cold-call-email.js?v=20270101205556';
import { renderCcNoshow } from './cc-noshow.js?v=20270101205556'; // booking texts + No-show button (Tim 2026-12-11)
import { renderDemoHandoffSection } from './demo-handoff.js?v=20270101205556';
import { coldCallHistoryHtml } from './cold-calling-tab.js?v=20270101205556';
import { JUSTCALL_DISPOSITIONS, applyDisposition, isCallTouchpoint } from './call-touchpoints.js?v=20270101205556';
import { HELD, NO_SHOW, OUTCOME_PREFIX, DEMO_OUTCOME_PREFIX, markDisco, markDemo, outcomeSelect, demoOutcomeSelect } from './disco-outcome.js?v=20270101205556';
import { thirdCallSlotToMark, thirdCallOutcomeSelect, markThirdCall } from './third-call.js?v=20270101205556';
import { renderDealInvoiceButton } from './deal-invoice.js?v=20270101205556';
import { isAdmin, isStaff, isStaffNonSdr, isSdr, loadAssignableUsers, currentUser, hasCompanyGoogle } from './auth.js?v=20270101205556';
import { createDeal, moveDeal, moveCardStage, deleteDeal as deleteDealFn, purgeDeal } from './deals.js?v=20270101205556';
import { showAcquisitionRemovalPicker } from './removal-reason.js?v=20270101205556';
import { renderNotALeadButton, isClientLead, openNotALead } from './not-a-lead.js?v=20270101205556';
import { addActivity, assignSequence, getSopDays, renderUpcomingMeetings, generateAppointmentSequence, reschedulePreCallSequence, assignNoShowSequence } from './activities.js?v=20270101205556';
import { addClient, findClientForDeal, lookupClientInfo, isRetainerClient, getWarmCallQA } from './client-info.js?v=20270101205556';
import { getStagesForPipeline } from './dashboard.js?v=20270101205556';
import { renderServiceAreaMap, findPolygonForClient, serviceAreaResults, geocodeCache, geocodeAndCheckDeal, serviceAreaBannerHtml } from './maps.js?v=20270101205556';
import { loadSmartleadThread, renderSmartleadThread, renderThreadMessage, toggleFullThread, getThreadCache, openSendToClientPreview, doSendToClientThread } from './threads.js?v=20270101205556';
import { renderGmailSection } from './gmail-threads.js?v=20270101205556';
import { renderRecordingsSection } from './deal-recordings.js?v=20270101205556';
import { renderPassoffSection, startTranscriptPolling, stopTranscriptPolling } from './passoff.js?v=20270101205556';
import * as passoffMod from './passoff.js?v=20270101205556';
import { createDealSaveQueue } from './deal-save-queue.js?v=20270101205556';
import './blooio.js?v=20270101205556';
import './google-task.js?v=20270101205556';
import './demo-tracker.js?v=20270101205556';
import { renderClientPropertiesButton } from './client-properties.js?v=20270101205556';
import { renderCallSheetLink } from './call-sheet.js?v=20270101205556';
import { isAimfoxDeal, renderAimfoxSource } from './aimfox.js?v=20270101205556';
import { isGhlSmsDeal, renderGhlSmsSource, renderGhlConversationLink } from './ghl-sms.js?v=20270101205556';
import { renderInfoEmailButton } from './info-email.js?v=20270101205556'; // Send info email (brief 7 A, Tim 2026-11-18)
import { authedFetch } from './edge-auth.js?v=20270101205556'; // session token, not the anon key (A2#2, S1, 2026-11-13)
import { renderSdrOwnerField } from './cold-call-owner.js?v=20270101205556';
import { pushEvents, mergeTimeline } from './deal-timeline.js?v=20270101205556';
import { notSaved } from './not-saved.js?v=20270101205556';
import { adoptDeals, clientIdAt, stageNow } from './client-identity.js?v=20270101205556';

function actTypeClass(type){
  const t=(type||'').toLowerCase();
  if(t==='call') return 'act-call';
  if(t==='text') return 'act-text';
  if(t==='email') return 'act-email';
  if(t==='task') return 'act-task';
  if(t==='discovery call') return 'act-discovery';
  if(t==='demo') return 'act-demo';
  if(t==='meeting') return 'act-meeting';
  if(t==='follow-up') return 'act-followup';
  return '';
}

function renderSuggestedUpdates(deal) {
  const su = deal.suggestedUpdates;
  if (!su || !su.suggestions || su.suggestions.length === 0) return '';
  const fieldLabels = {
    contact: 'Contact', phone: 'Phone', mobilePhone: 'Mobile', address: 'Address', jobTitle: 'Title',
    contact2: 'Contact 2', email2: 'Email 2', phone2: 'Phone 2', title2: 'Title 2',
    contact3: 'Contact 3', email3: 'Email 3', phone3: 'Phone 3', title3: 'Title 3',
  };
  let rows = su.suggestions.map((s, i) => {
    const label = fieldLabels[s.field] || s.field;
    const current = s.current ? '"' + esc(s.current) + '"' : '(empty)';
    return `<div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid rgba(0,0,0,0.06)">
      <span style="min-width:70px;font-weight:600;font-size:11px;color:#374151">${label}</span>
      <span style="font-size:11px;color:#6b7280">${current} → <strong style="color:#059669">"${esc(s.suggested)}"</strong></span>
      <div style="margin-left:auto;display:flex;gap:4px">
        <button onclick="acceptSuggestion(${jsArg(deal.id)},${i})" style="font-size:10px;padding:2px 8px;background:#059669;color:#fff;border:none;border-radius:4px;cursor:pointer">Accept</button>
        <button onclick="skipSuggestion(${jsArg(deal.id)},${i})" style="font-size:10px;padding:2px 8px;background:#e5e7eb;color:#374151;border:none;border-radius:4px;cursor:pointer">Skip</button>
      </div>
    </div>`;
  }).join('');

  return `<div style="background:linear-gradient(135deg,#ecfdf5,#f0fdf4);border:1px solid #86efac;border-radius:10px;padding:10px 14px;margin-bottom:12px">
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px">
      <span style="font-size:12px;font-weight:700;color:#065f46">Suggested Updates</span>
      <span style="font-size:10px;color:#6b7280;margin-left:4px">from email signature</span>
      <div style="margin-left:auto;display:flex;gap:6px">
        <button onclick="acceptAllSuggestions(${jsArg(deal.id)})" style="font-size:10px;padding:2px 10px;background:#059669;color:#fff;border:none;border-radius:4px;cursor:pointer;font-weight:600">Accept All</button>
        <button onclick="dismissSuggestions(${jsArg(deal.id)})" style="font-size:10px;padding:2px 10px;background:transparent;color:#6b7280;border:1px solid #d1d5db;border-radius:4px;cursor:pointer">Dismiss</button>
      </div>
    </div>
    ${rows}
  </div>`;
}

// A write that fails puts the card back how it was. sbCall (api.js) has already
// shown the error toast; this stops the screen claiming it saved. (Tim, 2026-11-12)
function restoreDealOnFail(dealId, before) {
  return (e) => {
    console.error('Update deal failed:', e);
    for (const d of dealObjs(dealId)) Object.assign(d, before);
    if (state.selectedDeal && String(state.selectedDeal.id) === String(dealId)) refreshModal(true);
  };
}
const cloneSu = (su) => su ? JSON.parse(JSON.stringify(su)) : su;

async function acceptSuggestion(dealId, index) {
  const deal = state.deals.find(d => d.id === dealId);
  if (!deal || !deal.suggestedUpdates) return;
  const su = deal.suggestedUpdates;
  const suggestion = su.suggestions[index];
  if (!suggestion) return;
  const before = { [suggestion.field]: deal[suggestion.field], suggestedUpdates: cloneSu(su) };
  // Apply the suggested value to the deal
  deal[suggestion.field] = suggestion.suggested;
  // Remove this suggestion
  su.suggestions.splice(index, 1);
  const newSu = su.suggestions.length > 0 ? su : null;
  deal.suggestedUpdates = newSu;
  // Also update selectedDeal so modal re-render sees the change
  if (state.selectedDeal && state.selectedDeal.id === dealId) {
    state.selectedDeal[suggestion.field] = suggestion.suggested;
    state.selectedDeal.suggestedUpdates = newSu;
  }
  // Single DB call with both the field update and the suggestions update
  const dbFields = camelToSnake({ [suggestion.field]: suggestion.suggested });
  dbFields.suggested_updates = newSu;
  pendingWrites.value++;
  sbUpdateDeal(dealId, dbFields).catch(restoreDealOnFail(dealId, before)).finally(() => { pendingWrites.value--; });
  refreshModal(true);
}

async function acceptAllSuggestions(dealId) {
  const deal = state.deals.find(d => d.id === dealId);
  if (!deal || !deal.suggestedUpdates) return;
  const su = deal.suggestedUpdates;
  const before = { suggestedUpdates: cloneSu(su) };
  for (const s of su.suggestions) before[s.field] = deal[s.field];
  const fields = {};
  for (const s of su.suggestions) {
    deal[s.field] = s.suggested;
    fields[s.field] = s.suggested;
  }
  deal.suggestedUpdates = null;
  // Also update selectedDeal
  if (state.selectedDeal && state.selectedDeal.id === dealId) {
    for (const s of su.suggestions) {
      state.selectedDeal[s.field] = s.suggested;
    }
    state.selectedDeal.suggestedUpdates = null;
  }
  const dbFields = camelToSnake(fields);
  dbFields.suggested_updates = null;
  pendingWrites.value++;
  sbUpdateDeal(dealId, dbFields).catch(restoreDealOnFail(dealId, before)).finally(() => { pendingWrites.value--; });
  refreshModal(true);
}

async function skipSuggestion(dealId, index) {
  const deal = state.deals.find(d => d.id === dealId);
  if (!deal || !deal.suggestedUpdates) return;
  const su = deal.suggestedUpdates;
  const before = { suggestedUpdates: cloneSu(su) };
  su.suggestions.splice(index, 1);
  const newSu = su.suggestions.length > 0 ? su : null;
  deal.suggestedUpdates = newSu;
  if (state.selectedDeal && state.selectedDeal.id === dealId) {
    state.selectedDeal.suggestedUpdates = newSu;
  }
  pendingWrites.value++;
  sbUpdateDeal(dealId, { suggested_updates: newSu }).catch(restoreDealOnFail(dealId, before)).finally(() => { pendingWrites.value--; });
  refreshModal(true);
}

async function dismissSuggestions(dealId) {
  const deal = state.deals.find(d => d.id === dealId);
  if (!deal) return;
  const before = { suggestedUpdates: cloneSu(deal.suggestedUpdates) };
  deal.suggestedUpdates = null;
  if (state.selectedDeal && state.selectedDeal.id === dealId) {
    state.selectedDeal.suggestedUpdates = null;
  }
  pendingWrites.value++;
  sbUpdateDeal(dealId, { suggested_updates: null }).catch(restoreDealOnFail(dealId, before)).finally(() => { pendingWrites.value--; });
  refreshModal(true);
}

window.acceptSuggestion = acceptSuggestion;
window.acceptAllSuggestions = acceptAllSuggestions;
window.skipSuggestion = skipSuggestion;
window.dismissSuggestions = dismissSuggestions;

export function openDeal(id){
  const deal=state.deals.find(d=>d.id===id);
  if(!deal) return;
  // Switching cards: start the previous card's unsaved edits before it goes. (Tim, 2026-11-12)
  if(state.selectedDeal && String(state.selectedDeal.id)!==String(id)) flushDealFieldSaves(state.selectedDeal.id);
  // Clear new-reply / new-text indicators when opening the deal card
  const clearFlags = {};
  if(deal.hasNewReply){ deal.hasNewReply=false; clearFlags.has_new_reply=false; }
  if(deal.hasNewText){ deal.hasNewText=false; clearFlags.has_new_text=false; }
  // sbCall already toasts the failure; put the dot back so it isn't silently lost.
  // The write moves updated_at: keep the card's version in step, or archiving it says someone else changed it.
  if(Object.keys(clearFlags).length) writeKeepingVersion({
    seen: knownVersion(deal.lastUpdated),
    writeIfUnchanged: seen => casUpdateRow(String(id), clearFlags, seen),
    write: () => sbUpdateDeal(id, clearFlags),
    saw: v => sawVersion(String(id), v),
  }).catch(()=>{
    if('has_new_reply' in clearFlags) deal.hasNewReply=true;
    if('has_new_text' in clearFlags) deal.hasNewText=true;
  });
  state.selectedDeal=deal;
  startCardWatch(id);
  render();
  // Lazy-load heavy fields (email_body, call_transcript) if not already cached
  if(!deal._heavyLoaded){
    sbGetDealHeavyFields(id).then(heavy => {
      if(!heavy) return;
      if(heavy.email_body) deal.emailBody = heavy.email_body;
      if(heavy.call_transcript) deal.callTranscript = heavy.call_transcript;
      deal._heavyLoaded = true;
      if(state.selectedDeal && String(state.selectedDeal.id) === String(id)) refreshModal();
    }).catch(() => {});
  }
  loadInteractions(id);
}

export function closeDealModal(){
  // Transcript pollers keep running after the card closes (each stops itself after 10 tries): justcall-transcript
  // saves the transcript to the deal as it polls, so stopping on close lost it until the card was reopened
  // (Tim, 2026-11-12).
  // Closing inside the 800ms debounce used to drop the edit. (Tim, 2026-11-12)
  if(state.selectedDeal) flushDealFieldSaves(state.selectedDeal.id);
  stopCardWatch();
  // An archived deal opened to look at (archive.js) is parked in state.deals only while its card is open.
  if(state.selectedDeal && state.selectedDeal._archived){ const id=String(state.selectedDeal.id); state.deals=state.deals.filter(d=>String(d.id)!==id); }
  state.selectedDeal=null;
  state.showSop=false;
  state.sopSeq=null;
  flushRealtimeQueue();
  render();
  import('./api.js?v=20270101205556').then(m => m.catchUpSync()).catch(() => {});
}

// Shared acquisition call picker — routes a deal to a chosen person's Calendly.
// options: [{label, color, type}] where type is a key in ACQ_CALENDLY_URLS.
function showAcqCallPicker(dealId, title, options) {
  const existing = document.getElementById('acq-call-picker');
  if (existing) existing.remove();
  const div = document.createElement('div');
  div.id = 'acq-call-picker';
  div.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.5);display:flex;justify-content:center;align-items:center';
  div.onclick = (e) => { if (e.target === div) div.remove(); };
  const buttons = options.map(o =>
    `<button class="btn btn-primary" style="width:100%;padding:12px;font-size:13px;background:${o.color};border-color:${o.color}" onclick="document.getElementById('acq-call-picker').remove();openAcqCalendly('${dealId}','${o.type}')">${o.label}</button>`
  ).join('');
  div.innerHTML = `<div style="background:#fff;border-radius:12px;padding:24px;width:320px;box-shadow:0 8px 30px rgba(0,0,0,.2)">
    <h3 style="margin:0 0 16px;font-size:16px">${title}</h3>
    <div style="display:flex;flex-direction:column;gap:8px">${buttons}</div>
    <button class="btn btn-ghost" style="width:100%;margin-top:12px;font-size:12px" onclick="document.getElementById('acq-call-picker').remove()">Cancel</button>
  </div>`;
  document.body.appendChild(div);
}

window.showStrategyCallPicker = (dealId) => showAcqCallPicker(dealId, "Who's booking the strategy call?", ACQ_STRATEGY_BOOKERS);

window.showDemoCallPicker = (dealId) => showAcqCallPicker(dealId, "Who's taking the demo call?", ACQ_DEMO_BOOKERS);

window.triggerNurtureFromArchive = function(dealId){
  state.selectedDeal = null;
  state._nurtureEntryDealId = dealId;
  render();
};

window.showArchiveReasonPicker = function(dealId){
  const existing = document.getElementById('archive-reason-picker');
  if (existing) existing.remove();
  const deal = state.deals.find(d => String(d.id) === String(dealId));
  const isAcq = deal?.pipeline === 'Acquisition';
  // Acquisition leads get the sales-pipeline reason list (removal-reason.js):
  // the reason decides level 02's denominator, so it cannot be skipped.
  if (isAcq) {
    showAcquisitionRemovalPicker([dealId], {
      onPick: (label) => deleteDealFn(dealId, label, undefined, { checkVersion: true }),
      onNurture: () => window.triggerNurtureFromArchive(dealId),
      onPurge: isAdmin() ? () => purgeDeal(dealId) : null,
    });
    return;
  }
  const div = document.createElement('div');
  div.id = 'archive-reason-picker';
  div.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.5);display:flex;justify-content:center;align-items:center';
  div.onclick = (e) => { if (e.target === div) div.remove(); };
  const acqButtons = `
      <button class="btn" style="width:100%;justify-content:start;padding:10px 14px;background:#fef2f2;color:#dc2626;border:1px solid #fecaca" onclick="document.getElementById('archive-reason-picker').remove();deleteDeal('${dealId}','Closed Lost')">Closed Lost</button>
      <button class="btn" style="width:100%;justify-content:start;padding:10px 14px;background:#f0fdf4;color:#059669;border:1px solid #a7f3d0" onclick="document.getElementById('archive-reason-picker').remove();triggerNurtureFromArchive('${dealId}')">Move to Nurture</button>`;
  div.innerHTML = `<div style="background:#fff;border-radius:12px;padding:24px;width:340px;box-shadow:0 8px 30px rgba(0,0,0,.2)">
    <h3 style="margin:0 0 16px;font-size:16px">Why are you archiving this?</h3>
    <div style="display:flex;flex-direction:column;gap:8px">
      ${isAcq ? acqButtons : ''}
      ${!isAcq?'<button class="btn" style="width:100%;justify-content:start;padding:10px 14px;background:#fffbeb;color:#d97706;border:1px solid #fde68a" onclick="document.getElementById(\'archive-reason-picker\').remove();deleteDeal(\''+dealId+'\',\'Passed Off\')">Passed Off</button>':''}
      <button class="btn" style="width:100%;justify-content:start;padding:10px 14px;background:#fff7ed;color:#c2410c;border:1px solid #fed7aa" onclick="document.getElementById('archive-reason-picker').remove();deleteDeal('${dealId}','Not Interested')">Not Interested</button>
      <button class="btn" style="width:100%;justify-content:start;padding:10px 14px;background:#fef9c3;color:#a16207;border:1px solid #fde68a" onclick="document.getElementById('archive-reason-picker').remove();deleteDeal('${dealId}','Bad Lead')">Bad Lead</button>
      ${!isAcq?'<button class="btn" style="width:100%;justify-content:start;padding:10px 14px;background:#fef2f2;color:#dc2626;border:1px solid #fecaca" onclick="document.getElementById(\'archive-reason-picker\').remove();deleteDeal(\''+dealId+'\',\'Not in Service Area\')">Not in Service Area</button>':''}
      <button class="btn" style="width:100%;justify-content:start;padding:10px 14px;background:#eff6ff;color:#2563eb;border:1px solid #bfdbfe" onclick="var r=prompt('Enter reason:');if(r){document.getElementById('archive-reason-picker').remove();deleteDeal('${dealId}',r);}">Custom...</button>
    </div>
    <button class="btn btn-ghost" style="width:100%;margin-top:12px;font-size:12px" onclick="document.getElementById('archive-reason-picker').remove()">Cancel</button>
  </div>`;
  document.body.appendChild(div);
};

window.markDealUnread = function(dealId){
  const deal = state.deals.find(d => String(d.id) === String(dealId));
  if(!deal) return;
  deal.hasNewReply = true;
  sbUpdateDeal(dealId, { has_new_reply: true }).catch(e => { console.error('Mark unread failed:', e); deal.hasNewReply = false; });
  closeDealModal();
};

// SmartLead thread viewer and client thread sender moved to threads.js
// Re-exported above for backward compatibility

export function openNewDeal(){ state.showNew=true; render(); }
export function openAddClient(){ state.showAddClient=true; render(); }

export function changeDealPipeline(newPipeline){
  const deal = state.selectedDeal;
  if(!deal) return;

  // If moving to Nurture, show the nurture entry modal instead of instant switch
  if(newPipeline === 'Nurture'){
    state._nurtureEntryDealId = deal.id;
    state.selectedDeal = null;
    render();
    return;
  }

  const before = { pipeline: deal.pipeline, stage: deal.stage, clientId: deal.clientId };
  deal.pipeline = newPipeline;
  if(newPipeline === 'Acquisition'){
    deal.stage = ACQUISITION_STAGES[0]?.id || 'Initial Response';
  } else if(newPipeline === 'Client'){
    deal.stage = 'Client Not Distributed';
    deal.clientId = clientIdAt(state.clients, deal, deal.stage);
  } else if(newPipeline === 'Renewal'){
    deal.stage = 'Onboarded';
  }
  pendingWrites.value++;
  sbUpdateDeal(deal.id, camelToSnake({ pipeline: deal.pipeline, stage: deal.stage }))
    .catch(restoreDealOnFail(deal.id, before))
    .finally(() => { pendingWrites.value--; });
  refreshModal(true);
}

export function changeDealOwner(val){
  // Acquisition: overrides the campaign owner. Nurture: setting it to
  // MANUAL_OUTREACH_OWNER moves the lead from Automated to Manual reactivation.
  if(!state.selectedDeal) return;
  const before={ownerOverride:state.selectedDeal.ownerOverride};
  state.selectedDeal.ownerOverride=val;
  pendingWrites.value++;
  sbUpdateDeal(state.selectedDeal.id, camelToSnake({ownerOverride:val})).catch(restoreDealOnFail(state.selectedDeal.id, before)).finally(()=>{pendingWrites.value--;});
  refreshModal();
}

window.updateDealVertical = function(dealId, val) {
  const deal = state.deals.find(d => String(d.id) === String(dealId));
  if (!deal) return;
  const before = { vertical: deal.vertical };
  deal.vertical = val;
  pendingWrites.value++;
  sbUpdateDeal(dealId, { vertical: val }).catch(restoreDealOnFail(dealId, before)).finally(() => { pendingWrites.value--; });
};

// Line type per phone (Aidan 2026-12-04): automated texts only ever go to a number marked mobile. Set from the
// cold-call list, corrected here as calls reveal the truth. field = 'phoneLineType' | 'mobilePhoneLineType'.
const LINE_TYPES = [['', 'Line type?'], ['mobile', 'Mobile'], ['landline', 'Landline'], ['voip', 'VoIP'], ['unsure', 'Unsure']];
window.updateDealLineType = function(dealId, field, val) {
  const deal = state.deals.find(d => String(d.id) === String(dealId));
  if (!deal) return;
  const before = { [field]: deal[field] };
  deal[field] = val || null;
  pendingWrites.value++;
  sbUpdateDeal(dealId, camelToSnake({ [field]: val || null })).catch(restoreDealOnFail(dealId, before)).finally(() => { pendingWrites.value--; });
};
function lineTypeSelect(deal, phoneKey) {
  const field = phoneKey + 'LineType';
  return '<select title="Line type: automated texts only go to Mobile" onchange="updateDealLineType(' + jsArg(deal.id) + ',\'' + field + '\',this.value)" style="margin-top:4px;padding:3px 6px;font-size:11px;border:1px solid var(--border);border-radius:4px">'
    + LINE_TYPES.map(([v, l]) => '<option value="' + v + '"' + ((deal[field] || '') === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>';
}

// ─── Debounced Deal Field Save ───
// Per-deal queue (js/deal-save-queue.js): the value is captured at edit time and
// closeDealModal/openDeal flush it, so closing or switching cards inside the
// 800ms no longer drops the edit or saves the wrong card's inputs. (Tim, 2026-11-12)
function dealObjs(dealId){
  const id=String(dealId);
  const out=state.deals.filter(d=>String(d.id)===id);
  if(state.selectedDeal && String(state.selectedDeal.id)===id && !out.includes(state.selectedDeal)) out.push(state.selectedDeal);
  return out;
}
function clearPendingField(dealId, k, val){
  const pending=pendingDealFields[String(dealId)];
  if(pending && pending[k]===val) delete pending[k];
  if(pending && Object.keys(pending).length===0) delete pendingDealFields[String(dealId)];
}
// A write that failed must not stay on screen as if saved, and must stop being
// re-applied over every sync from pendingDealFields. Put back the value from
// before the edit (unless the user has typed something newer since). (Tim, 2026-11-12)
function rollbackDealFields(dealId, fields, prev, err){
  let changed=false;
  for(const k of Object.keys(fields)){
    clearPendingField(dealId, k, fields[k]);
    for(const d of dealObjs(dealId)){
      if(d[k]===fields[k]){ d[k]=prev[k]; changed=true; }
    }
  }
  console.error('Update deal failed:', err);
  notSaved('Card change (undone)', err, { deal: String(dealId) });
  if(changed && state.selectedDeal && String(state.selectedDeal.id)===String(dealId)) refreshModal(true);
}
// ─── Compare-and-set card saves (audit A3 #1, 2026-11-13) — logic and tests in js/deal-cas.js ───
// casSeen: the deals.updated_at this tab last saw for a card (unknown → the first save reads the row first).
// casBase: per card, each field's value before this tab's unsaved edit — what "nobody else touched it" means.
const casSeen=new Map();
const casBase=new Map();
// The card's lastUpdated follows, so archiving it can tell a colleague's edit from this tab's own save.
function sawVersion(id, updatedAt){
  casSeen.set(id, updatedAt);
  for(const d of dealObjs(id)) d.lastUpdated=updatedAt;
}
function noteBase(dealId, key, prevVal){
  const id=String(dealId);
  if(!casBase.has(id)) casBase.set(id,{});
  const b=casBase.get(id);
  if(!(key in b)) b[key]=prevVal;
}
async function casUpdateRow(id, fields, seen){
  const { data, error }=await supabase.from('deals').update(camelToSnake(fields)).eq('id',id).eq('updated_at',seen).select('updated_at');
  if(error) throw error;
  return data && data.length ? data[0].updated_at : null;
}
async function casReadRow(id, keys){
  const cols=Object.keys(camelToSnake(Object.fromEntries(keys.map(k=>[k,1]))));
  if(cols.includes('stage') && !cols.includes('client_id')) cols.push('client_id');
  const { data, error }=await supabase.from('deals').select([...cols,'updated_at'].join(',')).eq('id',id).maybeSingle();
  if(error) throw error;
  if(!data) return null;
  const row=normalizeRow(data);
  if('stage' in row) row.stage=stageNow(state.clients, row.stage, row.clientId); // a former name of the same client is no conflict
  return { ...row, updatedAt: data.updated_at };
}
function setCardField(dealId, k, v){
  for(const d of dealObjs(dealId)) d[k]=v;
  const el=document.getElementById('deal-'+k);
  if(el && el!==document.activeElement && state.selectedDeal && String(state.selectedDeal.id)===String(dealId)) el.value=v;
}
// After a save: a field the user kept typing in keeps a base (the value now saved); the rest are clean again.
function settleBase(dealId, written){
  const id=String(dealId), b=casBase.get(id); if(!b) return;
  const pending=pendingDealFields[id]||{};
  for(const [k,v] of Object.entries(written)){ if(k in pending && pending[k]!==v) b[k]=v; else delete b[k]; }
  if(!Object.keys(b).length) casBase.delete(id);
}
// Notes were merged with another writer's: show the merged text, keeping anything typed since the save started.
function adoptMergedNotes(dealId, sent, merged){
  const cur=String(dealObjs(dealId)[0]?.notes ?? '');
  const next=cur.startsWith(sent) ? merged+cur.slice(sent.length) : merged;
  const el=document.getElementById('deal-notes');
  for(const d of dealObjs(dealId)) d.notes=next;
  if(el && state.selectedDeal && String(state.selectedDeal.id)===String(dealId)) el.value=next;
  if(next!==merged){ const p=pendingDealFields[String(dealId)]; if(p) p.notes=next; }
  showToast('Someone else edited these notes at the same time — both versions are kept','info');
}
/** Save `fields` (camelCase, changed fields only) with a compare-and-set. Throws only on a real write error. */
async function casWrite(dealId, fields){
  const id=String(dealId);
  const base={...(casBase.get(id)||{})};
  for(const k of Object.keys(fields)) if(!(k in base)) base[k]=dealObjs(id)[0]?.[k];
  let r=await casSave({ id, fields, base, seen: casSeen.get(id)||null, update: casUpdateRow, read: casReadRow });
  if(!r.ok){
    const names=r.conflicts.join(', ');
    const reload=confirm('Someone else changed this card ('+names+') while you had it open.\n\n'+
      'OK = reload: show their version and drop your change to '+names+'.\nCancel = keep yours and overwrite theirs.');
    if(reload){
      for(const k of Object.keys(fields)){ clearPendingField(id, k, fields[k]); setCardField(id, k, r.fresh[k]); }
      settleBase(id, Object.fromEntries(Object.keys(fields).map(k=>[k,r.fresh[k]])));
      if(r.fresh.updatedAt) casSeen.set(id, r.fresh.updatedAt);
      if(state.selectedDeal && String(state.selectedDeal.id)===id) refreshModal(true);
      return;
    }
    // Overwrite on purpose: measured against their version, so only a newer write still stops it.
    const theirs=Object.fromEntries(Object.keys(r.fields).map(k=>[k,r.fresh[k]]));
    r=await casSave({ id, fields: r.fields, base: theirs, seen: r.fresh.updatedAt, update: casUpdateRow, read: casReadRow });
    if(!r.ok) throw new Error('the card changed again while saving — reopen it and retry');
  }
  if(r.updatedAt) sawVersion(id, r.updatedAt);
  if(r.merged.includes('notes')) adoptMergedNotes(id, fields.notes, r.fields.notes);
  settleBase(id, { ...fields, ...r.fields });
}
// Live updates for the open card: a field the user is not editing takes another writer's value at once (it used to
// wait until the card closed); fields being edited are left to the save's merge.
let stopWatch=null;
function startCardWatch(dealId){
  stopCardWatch();
  const id=String(dealId);
  try{
    stopWatch=watchDeal(supabase, id, raw=>{
      if(!state.selectedDeal || String(state.selectedDeal.id)!==id) return;
      const incoming=adoptDeals([normalizeRow(raw)], state.clients)[0];
      const dirty={...(casBase.get(id)||{}), ...(pendingDealFields[id]||{})};
      for(const k of Object.keys(casBase.get(id)||{})) dirty[k]=pendingDealFields[id]?.[k] ?? state.selectedDeal[k];
      const { apply, advance }=liveUpdate(state.selectedDeal, incoming, dirty, casBase.get(id)||{});
      for(const [k,v] of Object.entries(apply)) setCardField(id, k, v);
      if(advance && raw.updated_at) sawVersion(id, raw.updated_at);
      if(Object.keys(apply).some(k=>CARD_REDRAW_FIELDS.has(k) && !document.getElementById('deal-'+k))) redrawCardWhenIdle(id);
    });
  }catch(e){ console.warn('Open-card live updates unavailable:', e); }
}
function stopCardWatch(){ if(stopWatch){ stopWatch(); stopWatch=null; } }
// Server-written fields with no input of their own (the pass-off drafts, the booking, the pushed/sent marks): the
// watcher updated the data but nothing redrew the card, so a draft that generate-passoff saved after the browser had
// given up stayed invisible until the card was reopened (Marcell, 2026-12-03). Redraw once the rep isn't typing and
// no save or pass-off request is running.
const CARD_REDRAW_FIELDS=new Set(['passoffInstructions','passoffLeadMessage','passoffSentAt','bookedDate','bookedTime',
  'bookedTimezone','stage','pushedToClientSheet','pushedToTracker','pushedToGhl','forwardedAt','callPoints']);
let _redrawTimer=null;
function redrawCardWhenIdle(id, tries=0){
  clearTimeout(_redrawTimer);
  _redrawTimer=setTimeout(()=>{
    if(!state.selectedDeal || String(state.selectedDeal.id)!==String(id)) return;
    const a=document.activeElement, typing=a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
    const busy=typing || pendingWrites.value>0 || (window.__crmBusy>0) || document.querySelector('.calendly-overlay,.calendly-popup');
    if(busy){ if(tries<120) redrawCardWhenIdle(id, tries+1); return; }
    refreshModal(true);
  }, 500);
}

const dealSaveQueue=createDealSaveQueue({
  save:(dealId, fields)=>{
    pendingWrites.value++;
    return casWrite(dealId, fields).finally(()=>{pendingWrites.value--;});
  },
  onSaved:(dealId, fields)=>{ for(const k of Object.keys(fields)) clearPendingField(dealId, k, fields[k]); },
  onFailed:(dealId, fields, prev, err)=>{ settleBase(dealId, Object.fromEntries(Object.keys(fields).map(k=>[k,prev[k]]))); rollbackDealFields(dealId, fields, prev, err); },
});
// Start any unsaved edits now — called when the card closes or another opens.
export function flushDealFieldSaves(dealId){
  // F1's pass-off draft saves (passoff.js) flush on the same close/switch.
  if(typeof passoffMod.flushPassoffSaves==='function'){ try{ passoffMod.flushPassoffSaves(dealId); }catch(e){ console.error('flushPassoffSaves failed:',e); } }
  return dealSaveQueue.flush(dealId);
}
// Kept for the window.* hook: starts the pending writes for the open card now.
export function debouncedDealFieldSave(){
  if(state.selectedDeal) dealSaveQueue.flush(state.selectedDeal.id);
}

// An archived deal's card is for looking (archive.js): every write path refuses and points at the Funnel row, where the
// answer is dated to the call or demo it belongs to (hardening review, 2026-09-15).
function archivedReadOnly(){
  const d=state.selectedDeal;
  if(d && d._archived){ showToast('This deal is archived — record the outcome from its row on the Funnel tab','error'); return true; }
  return false;
}
// The card moves only if it is still on the board and in the stage shown here. A refused move says so and the list
// goes back to where the card really is; a stage somebody else chose is never overwritten.
async function changeStage(deal, from, to){
  if(from===to) return;
  const id=String(deal.id);
  noteBase(id,'stage',from);
  deal.stage=to;
  const moving=moveCardStage(deal.id, from, to);
  const onBoard=()=>state.deals.find(d=>String(d.id)===id);
  const takeClient=()=>{ const b=onBoard(); if(b) for(const d of dealObjs(id)) d.clientId=b.clientId; }; // the column's client comes with it
  takeClient();
  const moved=await moving;
  const held=onBoard();
  const now=held?held.stage:(moved?to:from);
  for(const d of dealObjs(id)) d.stage=now;
  takeClient();
  if(held && held.lastUpdated && moved) sawVersion(id, held.lastUpdated);
  settleBase(id,{stage:now});
  if(now!==to && state.selectedDeal && String(state.selectedDeal.id)===id) refreshModal(true);
}
export function updateDealField(key,val){
  if(archivedReadOnly()) return;
  if(!state.selectedDeal) return;
  const prevVal=state.selectedDeal[key];
  if(key==='stage'){ changeStage(state.selectedDeal, prevVal, val); return; }
  noteBase(state.selectedDeal.id, key, prevVal);
  state.selectedDeal[key]=val;
  // Pipeline and booking fields save immediately — not debounced.
  // The debounced save is killed when the modal closes, so these were lost.
  if(key==='pipeline'||key==='bookedDate'||key==='bookedTime'||key==='leadSource'||key==='sdrEmail'){
    const dealId=state.selectedDeal.id;
    if(!pendingDealFields[String(dealId)]) pendingDealFields[String(dealId)]={};
    pendingDealFields[String(dealId)][key]=val;
    pendingWrites.value++;
    casWrite(dealId, {[key]:val}).then(()=>clearPendingField(dealId, key, val),
      err=>{ settleBase(dealId, {[key]:prevVal}); rollbackDealFields(dealId, {[key]:val}, {[key]:prevVal}, err); }
    ).finally(()=>{pendingWrites.value--;});
    if((key==='bookedDate'||key==='bookedTime')&&window.fillPassoffAppointment) window.fillPassoffAppointment(dealId, state.selectedDeal);
    if(key==='bookedDate'&&val){
      const deal=state.selectedDeal;
      const isSchedulingStage=['Discovery Scheduled','Demo Scheduled'].includes(deal.stage);
      if(isSchedulingStage) reschedulePreCallSequence(deal);
    }
    return;
  }
  // Overlay now, not when the timer fires, so a sync inside the 800ms can't revert it.
  const dealId=state.selectedDeal.id;
  // The Calendly prefill and the pass-off carry their own copy of these fields (passoff.js).
  try{ passoffMod.cardFieldEdited(dealId, key, prevVal, val); }catch(e){ console.error('cardFieldEdited failed:',e); }
  if(!pendingDealFields[String(dealId)]) pendingDealFields[String(dealId)]={};
  pendingDealFields[String(dealId)][key]=val;
  dealSaveQueue.queue(dealId, key, val, prevVal);
}

export function refreshPushButton(){
  const btn=document.getElementById('push-tracker-btn');
  if(!btn||!state.selectedDeal) return;
  if(state.selectedDeal.pushedToTracker){
    btn.textContent='\u2713 Pushed';
    btn.disabled=true;
    btn.style.opacity='0.5';
  }
}

// Save sends only the fields that changed, through the same compare-and-set as the autosave (audit A3 #1,
// 2026-11-13). It used to write all ten form fields, touched or not, over whatever anyone else had saved.
export function doSaveDeal(id){
  if(archivedReadOnly()) return;
  const deal=state.deals.find(d=>d.id===id);
  if(!deal) return;
  const fieldMap=['company','contact','email','phone','mobilePhone','website','location','address','value','notes'];
  for(const f of fieldMap){
    const el=document.getElementById('deal-'+f);
    // Every input autosaves through updateDealField; this only catches a value that slipped past it.
    if(el && el.value!==String(deal[f]??'')) updateDealField(f, el.value);
  }
  deal.lastUpdated=getToday();
  closeDealModal();
}

export function doCreateDeal(){
  const fields=['company','contact','email','phone','value','stage','leadSource'];
  const form={};
  for(const f of fields){
    const el=document.getElementById('new-'+f);
    if(el) form[f]=el.value.trim();
  }
  if(!form.company&&!form.contact){alert('Enter a company or contact name');return;}
  if(!form.stage){alert('Select a stage');return;}
  // Channel (Lars, 2026-10-08): a hand-made card must say where the lead came from, or the sales pipeline never sees it.
  if(state.pipeline!=="client"&&!form.leadSource){alert('Pick the channel this lead came from');return;}
  if(!form.leadSource) delete form.leadSource;
  state.showNew=false;
  flushRealtimeQueue();
  createDeal(form);
}

export function doAddClient(){
  const nameEl=document.getElementById('new-client-name');
  const name=nameEl?nameEl.value.trim():'';
  if(!name){alert('Enter a client name');return;}
  state.showAddClient=false;
  flushRealtimeQueue();
  addClient(name);
}

export function doAddActivity(dealId){
  const typeEl=document.getElementById('new-act-type');
  const subEl=document.getElementById('new-act-subject');
  const dateEl=document.getElementById('new-act-date');
  if(!typeEl||!subEl||!dateEl) return;
  const type=typeEl.value;
  const subject=subEl.value.trim()||type;
  const dueDate=dateEl.value;
  if(!dueDate){alert('Select a due date');return;}
  addActivity(dealId,{type,subject,dueDate});
  subEl.value='';
}

export function doAssignSequence(dealId,day){
  const sopDaysMap=getSopDaysForDeal(dealId);
  const acts=sopDaysMap[day];
  if(!acts) return;
  assignSequence(dealId,day,acts,getToday());
}

export function doAssignSequenceWithDate(dealId,day,seq){
  const dateEl=document.getElementById('sop-target-date');
  const targetDate=dateEl?dateEl.value:getToday();
  const sopDaysMap=seq==='reactivation'?REACTIVATION_DAYS:getSopDaysForDeal(dealId);
  const acts=sopDaysMap[day];
  if(!acts) return;
  assignSequence(dealId,day,acts,targetDate);
}

function getSopDaysForDeal(dealId){
  const deal=state.deals.find(d=>d.id===dealId);
  return getSopDays(deal);
}

// ─── Delete Zone (drag to archive/won) ───
export function showDeleteZone(){
  const zone=document.getElementById('delete-zone');
  if(zone) zone.style.display='flex';
}

export function hideDeleteZone(){
  const zone=document.getElementById('delete-zone');
  if(zone) zone.style.display='none';
}

export function doLostDrop(){
  hideDeleteZone();
  if(!state.dragId) return;
  const id=state.dragId;
  state.dragId=null;
  const deal=state.deals.find(d=>d.id===id);
  const client=deal?(findClientForDeal(deal)||{name:deal.stage}):null;
  const { deleteDeal } = window;
  if(!deleteDeal) return;
  // Dragging an acquisition lead to the delete zone still has to say why.
  if(deal && deal.pipeline === 'Acquisition'){
    showAcquisitionRemovalPicker([id], {
      onPick: (label) => deleteDeal(id, label, client?client.name:''),
      onNurture: () => window.triggerNurtureFromArchive(id),
      onPurge: isAdmin() ? () => purgeDeal(id) : null,
    });
    return;
  }
  // A client lead (staff) asks why too: the Not a real lead menu, Lost preselected (Ioannis, 2026-11-18).
  if(deal && isClientLead(deal) && isStaff()){
    openNotALead(id, {preselectLost: true});
    return;
  }
  deleteDeal(id, 'Deleted/Lost', client?client.name:'');
}

export async function doWonDrop(){
  hideDeleteZone();
  if(!state.dragId) return;
  const id=state.dragId;
  state.dragId=null;
  const deal=state.deals.find(d=>d.id===id);
  if(!deal) return;
  const client=findClientForDeal(deal);
  const clientName=client?client.name:deal.stage;

  // Acquisition Won → auto-create CRM client + Client Info + dropdowns
  // Client Won → push to Lead Tracker
  if(deal.pipeline==='Acquisition'){
    // Won-drop modal handles create + archive on success (or leaves the card in place on cancel)
    const { openWonModal } = await import('./won-modal.js?v=20270101205556');
    openWonModal(deal);
    return;
  }

  try {
    const { deliverBookedLead } = await import('./booked-lead-routing.js?v=20270101205556');
    await deliverBookedLead(deal, clientName);
  } catch(e){
    console.error('Won drop action failed:', e);
    const { showToast } = await import('./api.js?v=20270101205556');
    showToast('Won action failed: ' + e.message, 'error');
  }
}


export function toggleBadgeDropdown(dealId){
  const el=document.getElementById('badge-dropdown-'+dealId);
  if(el) el.style.display=el.style.display==='block'?'none':'block';
}

// ─── Enrich Lead (AI Ark Phone Finder) ───
function showEnrichOverlay(show, msg) {
  let ov = document.getElementById('enrich-overlay');
  if (show) {
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'enrich-overlay';
      ov.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;background:rgba(255,255,255,.85);backdrop-filter:blur(3px)';
      document.body.appendChild(ov);
    }
    ov.innerHTML = '<div style="text-align:center"><div class="pulse-spinner" style="width:40px;height:40px;border:3px solid #e9d5ff;border-top-color:#7c3aed;border-radius:50%;margin:0 auto 12px;animation:spin .8s linear infinite"></div><div style="font-size:15px;font-weight:700;color:#5b21b6">' + (msg || 'Searching for phone numbers...') + '</div><div style="font-size:12px;color:#6b7280;margin-top:4px">This usually takes 5–10 seconds</div></div>';
  } else if (ov) {
    ov.remove();
  }
}

const PHONE_FIELDS = [
  { key: 'phone', label: 'Business Phone' },
  { key: 'mobilePhone', label: 'Mobile Phone' },
  { key: 'phone2', label: 'Phone 2' },
  { key: 'phone3', label: 'Phone 3' },
];

let _phoneAssignCtx = null;

function showPhoneAssignPopup(deal, phones) {
  _phoneAssignCtx = { dealId: deal.id, phones };
  const existing = {};
  for (const f of PHONE_FIELDS) existing[f.key] = str(deal[f.key]).trim();

  let html = '<div style="position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);backdrop-filter:blur(2px)" id="phone-assign-overlay" onclick="if(event.target===this)closePhoneAssignPopup()">';
  html += '<div style="background:#fff;border-radius:12px;padding:24px 28px;max-width:400px;width:90%;box-shadow:0 8px 32px rgba(0,0,0,.18)">';
  html += '<div style="font-size:16px;font-weight:700;color:#1e1b4b;margin-bottom:4px">Phone Numbers Found</div>';
  html += '<div style="font-size:12px;color:#6b7280;margin-bottom:16px">Choose where to save each number</div>';

  phones.forEach((ph, i) => {
    const firstEmpty = PHONE_FIELDS.find(f => !existing[f.key]);
    const defaultKey = firstEmpty ? firstEmpty.key : '';
    if (firstEmpty) existing[firstEmpty.key] = '(pending)';

    html += '<div style="background:#f9fafb;border-radius:8px;border:1px solid #e5e7eb;padding:12px;margin-bottom:10px">';
    html += '<div style="font-size:15px;font-weight:700;color:#111827;letter-spacing:.3px;margin-bottom:8px">' + esc(ph) + '</div>';
    html += '<select id="phone-assign-' + i + '" style="width:100%;padding:8px 10px;border:1px solid #d1d5db;border-radius:6px;font-size:13px;font-family:var(--font);background:#fff">';
    html += '<option value="">Skip</option>';
    for (const f of PHONE_FIELDS) {
      const filled = str(deal[f.key]).trim();
      const sel = f.key === defaultKey ? ' selected' : '';
      const suffix = filled ? ' — ' + filled : '';
      html += '<option value="' + f.key + '"' + sel + '>' + esc(f.label + suffix) + '</option>';
    }
    html += '</select></div>';
  });

  html += '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:18px">';
  html += '<button onclick="closePhoneAssignPopup()" style="padding:8px 18px;border:1px solid #d1d5db;border-radius:6px;background:#fff;color:#374151;font-size:13px;font-weight:600;cursor:pointer">Cancel</button>';
  html += '<button onclick="confirmPhoneAssign()" style="padding:8px 18px;border:none;border-radius:6px;background:#7c3aed;color:#fff;font-size:13px;font-weight:600;cursor:pointer">Save</button>';
  html += '</div></div></div>';

  const container = document.createElement('div');
  container.innerHTML = html;
  document.body.appendChild(container.firstChild);
}

function closePhoneAssignPopup() {
  _phoneAssignCtx = null;
  const ov = document.getElementById('phone-assign-overlay');
  if (ov) ov.remove();
}

async function confirmPhoneAssign() {
  if (!_phoneAssignCtx) return;
  const { dealId, phones } = _phoneAssignCtx;
  const deal = state.deals.find(d => d.id === dealId);
  if (!deal) return;

  const updates = {};
  phones.forEach((ph, i) => {
    const sel = document.getElementById('phone-assign-' + i);
    if (!sel || !sel.value) return;
    updates[sel.value] = ph;
  });

  closePhoneAssignPopup();

  if (Object.keys(updates).length === 0) return;

  const before = {};
  for (const k of Object.keys(updates)) before[k] = deal[k];
  for (const [k, v] of Object.entries(updates)) {
    deal[k] = v;
    pendingDealFields[dealId] = { ...pendingDealFields[dealId], [k]: v };
  }
  if (state.selectedDeal && String(state.selectedDeal.id) === String(dealId)) state.selectedDeal = deal;
  refreshModal(true);

  const snakeUpdates = camelToSnake(updates);
  pendingWrites.value++;
  try { await sbUpdateDeal(dealId, snakeUpdates); }
  catch (e) {
    for (const k of Object.keys(updates)) clearPendingField(dealId, k, updates[k]);
    restoreDealOnFail(dealId, before)(e);
    return;
  }
  finally { pendingWrites.value--; }
  for (const k of Object.keys(updates)) clearPendingField(dealId, k, updates[k]);

  const { showToast } = await import('./api.js?v=20270101205556');
  showToast('Phone number(s) saved', 'success');
}

window.closePhoneAssignPopup = closePhoneAssignPopup;
window.confirmPhoneAssign = confirmPhoneAssign;

// ─── Interaction Timeline ───
const INTERACTION_TYPES = ['Call', 'Email', 'Meeting', 'Text', 'Note'];
const TYPE_COLORS = { Call: '#f97316', Email: '#2563eb', Meeting: '#7c3aed', Text: '#10b981', Note: '#6b7280', System: '#8b5cf6' };
const TYPE_ICONS = { Call: 'phone', Email: 'mail', Meeting: 'calendar', Text: 'message-circle', Note: 'edit', System: 'zap' };
let _interactionsCache = {};

async function loadInteractions(dealId) {
  try {
    const { sbGetInteractions } = await import('./api.js?v=20270101205556');
    const rows = await sbGetInteractions(dealId);
    _interactionsCache[dealId] = (rows || []).map(r => ({
      id: r.id, dealId: r.deal_id, type: r.type, content: r.content,
      createdAt: r.created_at, source: r.source || 'manual'
    }));
  } catch (e) {
    console.error('[interactions] load failed:', e);
    _interactionsCache[dealId] = _interactionsCache[dealId] || [];
  }
  const preview = document.getElementById('interaction-preview');
  if (preview) preview.innerHTML = buildPreviewHTML(dealId);
  const ccBox = document.getElementById('cc-check-box');
  if (ccBox) ccBox.innerHTML = ccCheckBoxHtml(dealId);
}

// ─── Pre-disco check on acquisition cold-call cards (Aidan 2026-12-04) ───
// A cold-call "Disco booked" is an interested response, not a qualified one. Before the disco the caller checks
// the company (service area, reviews, size) and either keeps it or desk-DQs it, like email's desk review. Keep writes
// the "Checked — keep" Timeline note the funnel reads (backend _shared/cold-call-channel.ts CC_KEEP_PREFIX).
const CC_KEEP_PREFIX = 'Checked — keep';
const isAcqColdCall = (deal) => deal.leadSource === 'cold_call' && deal.pipeline === 'Acquisition';
function ccCheckBoxHtml(dealId) {
  const items = _interactionsCache[dealId];
  if (!items) return '';
  const kept = items.filter(i => i.type === 'Note' && String(i.content || '').startsWith(CC_KEEP_PREFIX))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0];
  const box = 'border-radius:8px;padding:8px 12px;margin-bottom:12px;display:flex;align-items:center;gap:10px;font-size:12px';
  if (kept) return `<div style="${box};background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46">✓ Checked and kept ${esc(fmtShortDate(kept.createdAt) || '')}: counts as a qualified positive.</div>`;
  return `<div style="${box};background:#fffbeb;border:1px solid #fcd34d;color:#92400e">
    <div style="flex:1"><b>Pre-disco check.</b> Service area, reviews, size OK? Keep it to count it as qualified. Not a fit? Remove it as a Desk DQ.</div>
    <button onclick="ccKeepCard(${jsArg(dealId)});event.stopPropagation()" style="padding:5px 12px;background:#059669;color:#fff;border:none;border-radius:6px;font-weight:600;cursor:pointer">Keep</button></div>`;
}
window.ccKeepCard = async function(dealId) {
  const { sbCreateInteraction } = await import('./api.js?v=20270101205556');
  const row = await sbCreateInteraction({ deal_id: dealId, type: 'Note', content: `${CC_KEEP_PREFIX} · pre-disco check by ${currentUser?.name || currentUser?.email || "the caller"}` });
  if (!row) return;
  if (!_interactionsCache[dealId]) _interactionsCache[dealId] = [];
  _interactionsCache[dealId].unshift({ id: row.id, dealId: row.deal_id, type: row.type, content: row.content, createdAt: row.created_at });
  const ccBox = document.getElementById('cc-check-box');
  if (ccBox) ccBox.innerHTML = ccCheckBoxHtml(dealId);
  const preview = document.getElementById('interaction-preview');
  if (preview) preview.innerHTML = buildPreviewHTML(dealId);
};

function fmtShortDate(d) {
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// Timeline content is plain text, but recorded touchpoints append the recording
// URL on its own line — JustCall's for calls, Fathom's for meetings. Escape
// first, then linkify — never the other way round, or the anchor gets escaped
// too.
function fmtInteractionContent(content) {
  return esc(String(content || ''))
    .replace(/https?:\/\/[^\s<]+/g, (u) => {
      const label = /fathom\.video/i.test(u) ? 'Fathom recording'
        : /mail\.google\.com/i.test(u) ? 'Open in Gmail'
        : 'Recording';
      return '<a href="' + u + '" target="_blank" rel="noopener" style="color:#7c3aed;text-decoration:underline">' + label + '</a>';
    })
    .replace(/\n/g, '<br>');
}

// A card opened from the Cold Calling tab has its own layout (coldCallCardLayout) and one
// merged timeline. Every other card is laid out by standardCardLayout, as before.
function isColdCallCard(deal) {
  return !!deal && state.pipeline === 'cold_calling' && deal.pipeline === 'Client';
}

function dealForTimeline(dealId) {
  return state.selectedDeal && state.selectedDeal.id === dealId ? state.selectedDeal : state.deals.find(d => d.id === dealId);
}

/** Cold-call card: touchpoints and card events in one list, newest first (deal-timeline.js). */
function coldCallTimeline(deal) {
  const interactions = (_interactionsCache[deal.id] || []).map(it => ({ ...it, system: false }));
  return mergeTimeline(interactions, buildLifecycleEvents(deal, true));
}

function buildColdCallTimelineHTML(deal) {
  const all = coldCallTimeline(deal);
  if (all.length === 0) return '<span style="color:#9ca3af;font-size:12px">No touchpoints logged yet</span>';
  return '<div style="display:flex;flex-direction:column;gap:5px;max-height:190px;overflow-y:auto">' + all.map(ev => {
    const color = TYPE_COLORS[ev.type] || '#6b7280';
    const firstLine = String(ev.content || '').split('\n')[0];
    return '<div><span style="display:inline-block;padding:1px 6px;border-radius:3px;font-size:10px;font-weight:700;color:#fff;background:' + color + ';margin-right:6px">' + esc(ev.type) + '</span>'
      + '<span style="font-size:12px;color:#374151">' + esc(firstLine.length > 60 ? firstLine.slice(0, 60) + '...' : firstLine) + '</span>'
      + (ev.undated ? '' : '<span style="font-size:11px;color:#9ca3af;margin-left:6px">' + fmtTimestamp(ev.date || ev.createdAt) + '</span>') + '</div>';
  }).join('') + '</div>';
}

function buildPreviewHTML(dealId) {
  const items = _interactionsCache[dealId];
  if (!items) return '<span style="color:#9ca3af;font-size:12px">Loading...</span>';
  const deal = dealForTimeline(dealId);
  if (isColdCallCard(deal)) return buildColdCallTimelineHTML(deal);
  if (items.length === 0) return '<span style="color:#9ca3af;font-size:12px">No touchpoints logged yet</span>';
  const last = items[0];
  const color = TYPE_COLORS[last.type] || '#6b7280';
  const firstLine = String(last.content || '').split('\n')[0];
  return '<span style="display:inline-block;padding:1px 6px;border-radius:3px;font-size:10px;font-weight:700;color:#fff;background:' + color + ';margin-right:6px">' + esc(last.type) + '</span>'
    + '<span style="font-size:12px;color:#374151">' + esc(firstLine.length > 60 ? firstLine.slice(0, 60) + '...' : firstLine) + '</span>'
    + '<span style="font-size:11px;color:#9ca3af;margin-left:6px">' + fmtShortDate(last.createdAt) + '</span>';
}

// `full` (cold-call card only) adds what the old bottom "Lead Timeline" listed and the main one did not.
function buildLifecycleEvents(deal, full) {
  const events = [];
  if (deal.createdAt || deal.createdDate) {
    events.push({ type: 'System', content: 'Lead created — ' + (deal.pipeline || '') + ' pipeline', date: deal.createdAt || deal.createdDate, system: true });
  }
  if (deal.bookedDate) {
    const label = deal.stage && deal.stage.toLowerCase().includes('demo') ? 'Demo scheduled' : 'Meeting scheduled';
    const isAYC = deal.bookedFor === 'AYC';
    const dt = deal.bookedDate + (deal.bookedTime ? 'T' + deal.bookedTime : full ? 'T00:00' : '');
    const suffix = isAYC ? ' — At Your Convenience' : (deal.bookedFor ? ' with ' + deal.bookedFor : '');
    events.push({ type: 'System', content: label + suffix, date: dt, system: true });
  }
  if (deal.forwardedAt) {
    events.push({ type: 'System', content: 'Forwarded to client', date: deal.forwardedAt, system: true });
  }
  if (deal.autoFollowupStartedAt) {
    events.push({ type: 'System', content: 'Auto follow-up sequence started', date: deal.autoFollowupStartedAt, system: true });
  }
  if (full) events.push(...pushEvents(deal));
  return events;
}

// ─── Call disposition on a touchpoint ───
//
// Normally nobody touches this. JustCall posts call.updated to the
// justcall-crm-touchpoint edge function the moment a disposition is set, and
// the timeline entry updates itself — see call-touchpoints.js.
//
// This is the correction path, and it only appears on a call that has NO
// disposition after all that: an old call from before the webhook existed, or
// one the rep never classified. Picking rewrites the entry's outcome in place
// rather than adding a second one.
const ALL_DISPOSITIONS = Object.entries(JUSTCALL_DISPOSITIONS)
  .flatMap(([group, values]) => values.map(v => group + ': ' + v));

// Discos before this date were settled by the level 02 audit, which read the
// call recordings lead by lead. Asking about one again would double-count it
// against a baseline that already contains it — and would put ~100 questions in
// front of a rep when the real backlog is a handful. Same cutoff the queue uses.
const DISCO_BASELINE_DATE = '2026-08-25';

/** True for a "Discovery call scheduled" entry whose meeting time has passed,
 *  is after the audited baseline, and has no outcome recorded on the deal. */
function needsDiscoOutcome(ev, allEvents) {
  const c = String(ev.content || '');
  if (!c.startsWith('Discovery call scheduled')) return false;
  const m = c.match(/for (\d{4}-\d{2}-\d{2} \d{2}:\d{2})/);
  if (!m) return false;
  if (m[1].slice(0, 10) <= DISCO_BASELINE_DATE) return false;
  if (new Date(m[1].replace(' ', 'T') + 'Z') > new Date()) return false;
  return !allEvents.some(x => {
    const s = String(x.content || '');
    // OUTCOME_PREFIX covers the four-way answers; HELD/NO_SHOW are the older
    // two-button ones, still honoured so an answered call is never re-asked.
    return s.startsWith(OUTCOME_PREFIX) || s.startsWith(HELD) || s.startsWith(NO_SHOW);
  });
}

// Demos before the demo → closed baseline were settled by the 2026-08-27 re-QC,
// which checked the client roster rather than the demo tracker. Re-asking would
// double-count against a baseline that already contains them.
const DEMO_BASELINE_DATE = '2026-08-20';

function needsDemoOutcome(ev, allEvents) {
  const c = String(ev.content || '');
  if (!c.startsWith('Demo scheduled')) return false;
  const m = c.match(/for (\d{4}-\d{2}-\d{2} \d{2}:\d{2})/);
  if (!m) return false;
  if (m[1].slice(0, 10) <= DEMO_BASELINE_DATE) return false;
  if (new Date(m[1].replace(' ', 'T') + 'Z') > new Date()) return false;
  // Keep asking while the latest answer is "Qualified — Pending" (showed, no
  // decision yet); stop once a final answer is on the Timeline.
  const marks = allEvents.filter(x => String(x.content || '').startsWith(DEMO_OUTCOME_PREFIX))
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  if (!marks.length) return true;
  return /Qualified — Pending/.test(String(marks[marks.length - 1].content));
}

function renderDemoOutcomeButtons(dealId) {
  return `<div style="margin-top:6px;display:flex;align-items:center;gap:6px">
    <span style="font-size:11px;color:#6b7280">Demo outcome</span>
    <span onchange="markDemoFromTimeline(${jsArg(dealId)},event.target.value)">${demoOutcomeSelect(dealId).replace(/onchange="[^"]*"/, '')}</span>
  </div>`;
}

async function markThirdCallFromTimeline(dealId, slot, outcome) {
  if(archivedReadOnly()) return;
  if (!await markThirdCall(dealId, slot, outcome)) return;
  await loadInteractions(dealId);
  closeTimelinePanel();
  openTimelinePanel(dealId);
}

async function markDemoFromTimeline(dealId, outcome) {
  if(archivedReadOnly()) return;
  if (!outcome) return;
  await markDemo(dealId, outcome);
  await loadInteractions(dealId);
  closeTimelinePanel();
  openTimelinePanel(dealId);
}

function renderDiscoOutcomeButtons(dealId) {
  return `<div style="margin-top:6px;display:flex;align-items:center;gap:6px">
    <span style="font-size:11px;color:#6b7280">Outcome</span>
    <span onchange="markDiscoFromTimeline(${jsArg(dealId)},event.target.value)">${outcomeSelect(dealId).replace(/onchange="[^"]*"/, '')}</span>
  </div>`;
}

async function markDiscoFromTimeline(dealId, outcome) {
  if(archivedReadOnly()) return;
  if (!outcome) return;
  await markDisco(dealId, outcome);
  await loadInteractions(dealId);
  closeTimelinePanel();
  openTimelinePanel(dealId);
}

function hasDisposition(content) {
  return ALL_DISPOSITIONS.some(d => String(content || '').includes(d));
}

function renderDispositionPicker(interactionId, dealId) {
  let h = '<div style="margin-top:6px;display:flex;align-items:center;gap:6px">';
  h += '<select id="disp-' + esc(interactionId) + '" style="padding:3px 6px;border:1px solid #d1d5db;border-radius:5px;font-size:11px;background:#fff;max-width:230px">';
  h += '<option value="">Set call disposition\u2026</option>';
  Object.entries(JUSTCALL_DISPOSITIONS).forEach(([group, values]) => {
    h += '<optgroup label="' + esc(group) + '">';
    values.forEach(v => { h += '<option value="' + esc(group + ': ' + v) + '">' + esc(v) + '</option>'; });
    h += '</optgroup>';
  });
  h += '</select>';
  h += '<button onclick="setCallDisposition(\'' + esc(interactionId) + '\',\'' + esc(dealId) + '\')" style="padding:3px 10px;border:none;border-radius:5px;background:#7c3aed;color:#fff;font-size:11px;font-weight:600;cursor:pointer">Save</button>';
  h += '</div>';
  return h;
}

async function setCallDisposition(interactionId, dealId) {
  const sel = document.getElementById('disp-' + interactionId);
  const value = sel && sel.value;
  if (!value) return;
  const updated = await applyDisposition(dealId, interactionId, value);
  if (!updated) return;
  const item = (_interactionsCache[dealId] || []).find(i => i.id === interactionId);
  if (item) item.content = updated.content;
  closeTimelinePanel();
  openTimelinePanel(dealId);
  const preview = document.getElementById('interaction-preview');
  if (preview) preview.innerHTML = buildPreviewHTML(dealId);
}

// ─── Meeting recordings (Fathom) ───
//
// A booked call already lands on the timeline as its own Meeting touchpoint, so
// the recording belongs ON that touchpoint — the same shape JustCall gives a
// call, where the recording URL sits on its own line under the call. That way
// the timeline is the one place every recorded interaction lives: JustCall for
// the phone calls, Fathom for the demos and discos.
const MEETING_PREFIXES = ['Demo scheduled', 'Discovery call scheduled'];

function isMeetingTouchpoint(content) {
  const c = String(content || '');
  return MEETING_PREFIXES.some(p => c.startsWith(p));
}

function hasRecording(content) {
  return /https?:\/\/\S+/i.test(String(content || ''));
}

function renderRecordingAttach(interactionId, dealId) {
  return '<div style="margin-top:6px;display:flex;align-items:center;gap:6px">'
    + '<input id="rec-' + esc(interactionId) + '" type="url" placeholder="Paste Fathom link…" '
    + 'onkeydown="if(event.key===\'Enter\'){attachRecording(\'' + esc(interactionId) + '\',\'' + esc(dealId) + '\');event.preventDefault()}" '
    + 'style="flex:1;max-width:230px;padding:3px 8px;border:1px solid #d1d5db;border-radius:5px;font-size:11px;font-family:var(--font)">'
    + '<button onclick="attachRecording(\'' + esc(interactionId) + '\',\'' + esc(dealId) + '\')" '
    + 'style="padding:3px 10px;border:none;border-radius:5px;background:#7c3aed;color:#fff;font-size:11px;font-weight:600;cursor:pointer">Attach</button>'
    + '</div>';
}

async function attachRecording(interactionId, dealId) {
  const input = document.getElementById('rec-' + interactionId);
  const url = input && input.value.trim();
  if (!url) return;
  const { sbUpdateInteraction, showToast } = await import('./api.js?v=20270101205556');
  if (!/^https?:\/\/\S+$/i.test(url)) {
    showToast('That does not look like a link — paste the full https:// URL.', 'warn');
    return;
  }
  const item = (_interactionsCache[dealId] || []).find(i => i.id === interactionId);
  if (!item) return;
  // Appended on its own line, exactly as call-touchpoints.js does for JustCall,
  // so the existing linkifier picks it up with no special casing.
  const content = String(item.content || '') + '\n' + url;
  try {
    await sbUpdateInteraction(interactionId, { content });
    item.content = content;
    closeTimelinePanel();
    openTimelinePanel(dealId);
    const preview = document.getElementById('interaction-preview');
    if (preview) preview.innerHTML = buildPreviewHTML(dealId);
    showToast('Recording attached', 'success');
  } catch (e) {
    showToast('Could not attach the recording: ' + e.message, 'error');
  }
}

function openTimelinePanel(dealId) {
  const deal = state.deals.find(d => d.id === dealId);
  if (!deal) return;
  const interactions = (_interactionsCache[dealId] || []).map(it => ({ ...it, system: false }));
  const lifecycle = buildLifecycleEvents(deal);
  const all = isColdCallCard(deal) ? coldCallTimeline(deal)
    : [...interactions, ...lifecycle].sort((a, b) => new Date(b.date || b.createdAt) - new Date(a.date || a.createdAt));

  let html = '<div style="position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);backdrop-filter:blur(2px)" id="timeline-panel-overlay" onclick="if(event.target===this)closeTimelinePanel()">';
  html += '<div style="background:#fff;border-radius:12px;width:90%;max-width:520px;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 8px 32px rgba(0,0,0,.18)">';

  html += '<div style="padding:16px 20px;border-bottom:1px solid #e5e7eb;display:flex;justify-content:space-between;align-items:center">';
  html += '<div><div style="font-size:16px;font-weight:700;color:#1e1b4b">Lead Timeline</div><div style="font-size:12px;color:#6b7280">' + esc(deal.contact || deal.company || '') + '</div></div>';
  html += '<button onclick="closeTimelinePanel()" style="background:none;border:none;font-size:20px;cursor:pointer;color:#9ca3af;padding:4px">&times;</button>';
  html += '</div>';

  html += '<div style="padding:12px 20px;border-bottom:1px solid #e5e7eb">';
  html += '<div style="display:flex;gap:6px">';
  html += '<select id="tl-type" style="padding:6px 8px;border:1px solid #d1d5db;border-radius:6px;font-size:12px;background:#fff;min-width:90px">';
  INTERACTION_TYPES.forEach(t => { html += '<option value="' + t + '">' + t + '</option>'; });
  html += '</select>';
  html += '<input id="tl-content" type="text" placeholder="Log a touchpoint..." style="flex:1;padding:6px 10px;border:1px solid #d1d5db;border-radius:6px;font-size:13px" onkeydown="if(event.key===\'Enter\'){addInteraction(\'' + esc(dealId) + '\');event.preventDefault()}">';
  html += '<button onclick="addInteraction(\'' + esc(dealId) + '\')" style="padding:6px 14px;border:none;border-radius:6px;background:#7c3aed;color:#fff;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap">+ Add</button>';
  html += '</div>';
  html += '<div style="display:flex;align-items:center;gap:6px;margin-top:6px">';
  html += '<label style="font-size:11px;color:#6b7280;margin:0">Date:</label>';
  html += '<input id="tl-date" type="datetime-local" style="padding:4px 8px;border:1px solid #d1d5db;border-radius:6px;font-size:12px;font-family:var(--font)">';
  html += '<span style="font-size:10px;color:#9ca3af">Leave blank for now</span>';
  html += '</div></div>';

  html += '<div id="timeline-entries" style="flex:1;overflow-y:auto;padding:8px 20px">';
  if (all.length === 0) {
    html += '<div style="text-align:center;color:#9ca3af;font-size:13px;padding:24px 0">No timeline events yet</div>';
  } else {
    all.forEach((ev, i) => {
      const d = new Date(ev.date || ev.createdAt);
      const dateStr = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      const timeStr = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      const color = TYPE_COLORS[ev.type] || '#6b7280';
      const isLast = i === all.length - 1;
      html += '<div style="display:flex;gap:12px;position:relative">';
      html += '<div style="display:flex;flex-direction:column;align-items:center;min-width:20px">';
      html += '<div style="width:10px;height:10px;border-radius:50%;background:' + color + ';flex-shrink:0;margin-top:4px;border:2px solid #fff;box-shadow:0 0 0 2px ' + color + '40"></div>';
      if (!isLast) html += '<div style="width:2px;flex:1;background:#e5e7eb;margin:4px 0"></div>';
      html += '</div>';
      html += '<div style="flex:1;padding-bottom:' + (isLast ? '8' : '16') + 'px">';
      html += '<div style="display:flex;align-items:center;gap:6px;margin-bottom:2px">';
      html += '<span style="display:inline-block;padding:1px 6px;border-radius:3px;font-size:10px;font-weight:700;color:#fff;background:' + color + '">' + esc(ev.type) + '</span>';
      // A Gmail-synced row mirrors Gmail, which is the real source of truth —
      // and deleting it here would be futile, because the next poll re-inserts
      // it while the message is still inside the sync's 2-day window. To remove
      // one, delete the email in Gmail.
      const readOnly = ev.system || ev.source === 'gmail';
      if (!readOnly) {
        html += '<span onclick="editInteractionDate(\'' + esc(ev.id) + '\',\'' + esc(dealId) + '\')" style="font-size:11px;color:#9ca3af;cursor:pointer;border-bottom:1px dashed #d1d5db" title="Click to change date">' + esc(dateStr) + ' at ' + esc(timeStr) + '</span>';
        html += '<button onclick="deleteInteraction(\'' + esc(ev.id) + '\',\'' + esc(dealId) + '\')" style="background:none;border:none;cursor:pointer;color:#d1d5db;font-size:13px;margin-left:auto;padding:0 4px" title="Delete">&times;</button>';
      } else {
        html += ev.undated ? '' : '<span style="font-size:11px;color:#9ca3af">' + esc(dateStr) + ' at ' + esc(timeStr) + '</span>';
      }
      html += '</div>';
      html += '<div style="font-size:13px;color:' + (ev.system ? '#6b7280' : '#1f2937') + ';line-height:1.4;' + (ev.system ? 'font-style:italic' : '') + '">' + fmtInteractionContent(ev.content) + '</div>';
      if (!readOnly && ev.type === 'Call' && isCallTouchpoint(ev.content) && !hasDisposition(ev.content)) {
        html += renderDispositionPicker(ev.id, dealId);
      }
      // A discovery call that has been and gone, with no outcome recorded on the
      // deal. Asking here — on the booking itself — beats asking in a queue,
      // because the calls around it are right there as evidence.
      if (!readOnly && ev.type === 'Meeting' && needsDiscoOutcome(ev, all)) {
        html += renderDiscoOutcomeButtons(dealId);
      }
      if (!readOnly && ev.type === 'Meeting' && needsDemoOutcome(ev, all)) {
        html += renderDemoOutcomeButtons(dealId);
      }
      const thirdSlot = !readOnly && ev.type === 'Meeting' ? thirdCallSlotToMark(ev, all) : null;
      if (thirdSlot) html += thirdCallOutcomeSelect(dealId, thirdSlot, 'markThirdCallFromTimeline');
      if (!readOnly && ev.type === 'Meeting' && isMeetingTouchpoint(ev.content) && !hasRecording(ev.content)) {
        html += renderRecordingAttach(ev.id, dealId);
      }
      html += '</div></div>';
    });
  }
  html += '</div></div></div>';

  const container = document.createElement('div');
  container.innerHTML = html;
  document.body.appendChild(container.firstChild);
}

function closeTimelinePanel() {
  const el = document.getElementById('timeline-panel-overlay');
  if (el) el.remove();
}

async function addInteraction(dealId) {
  const typeEl = document.getElementById('tl-type');
  const contentEl = document.getElementById('tl-content');
  const dateEl = document.getElementById('tl-date');
  if (!typeEl || !contentEl) return;
  const type = typeEl.value;
  const content = contentEl.value.trim();
  if (!content) return;

  const fields = { deal_id: dealId, type, content };
  if (dateEl && dateEl.value) fields.created_at = new Date(dateEl.value).toISOString();

  contentEl.value = '';
  if (dateEl) dateEl.value = '';
  const { sbCreateInteraction } = await import('./api.js?v=20270101205556');
  const row = await sbCreateInteraction(fields);
  if (row) {
    if (!_interactionsCache[dealId]) _interactionsCache[dealId] = [];
    _interactionsCache[dealId].unshift({ id: row.id, dealId: row.deal_id, type: row.type, content: row.content, createdAt: row.created_at });
    closeTimelinePanel();
    openTimelinePanel(dealId);
    const preview = document.getElementById('interaction-preview');
    if (preview) preview.innerHTML = buildPreviewHTML(dealId);
  }
}

async function deleteInteraction(id, dealId) {
  const { sbDeleteInteraction } = await import('./api.js?v=20270101205556');
  await sbDeleteInteraction(id);
  if (_interactionsCache[dealId]) {
    _interactionsCache[dealId] = _interactionsCache[dealId].filter(i => i.id !== id);
  }
  closeTimelinePanel();
  openTimelinePanel(dealId);
  const preview = document.getElementById('interaction-preview');
  if (preview) preview.innerHTML = buildPreviewHTML(dealId);
}

async function editInteractionDate(id, dealId) {
  const item = (_interactionsCache[dealId] || []).find(i => i.id === id);
  if (!item) return;
  const current = new Date(item.createdAt);
  const iso = current.getFullYear() + '-' + String(current.getMonth()+1).padStart(2,'0') + '-' + String(current.getDate()).padStart(2,'0') + 'T' + String(current.getHours()).padStart(2,'0') + ':' + String(current.getMinutes()).padStart(2,'0');
  const input = prompt('Edit date/time (YYYY-MM-DDTHH:MM):', iso);
  if (!input) return;
  const parsed = new Date(input);
  if (isNaN(parsed.getTime())) return;

  const { sbUpdateInteraction } = await import('./api.js?v=20270101205556');
  await sbUpdateInteraction(id, { created_at: parsed.toISOString() });
  item.createdAt = parsed.toISOString();
  closeTimelinePanel();
  openTimelinePanel(dealId);
  const preview = document.getElementById('interaction-preview');
  if (preview) preview.innerHTML = buildPreviewHTML(dealId);
}

window.addInteraction = addInteraction;
window.deleteInteraction = deleteInteraction;
window.editInteractionDate = editInteractionDate;
window.openTimelinePanel = openTimelinePanel;
window.setCallDisposition = setCallDisposition;
window.markDiscoFromTimeline = markDiscoFromTimeline;
window.markDemoFromTimeline = markDemoFromTimeline;
window.markThirdCallFromTimeline = markThirdCallFromTimeline;
window.attachRecording = attachRecording;
window.closeTimelinePanel = closeTimelinePanel;

async function enrichLead(dealId) {
  const deal = state.deals.find(d => d.id === dealId);
  if (!deal) return;

  const hasLinkedin = deal.linkedinUrl && str(deal.linkedinUrl).trim();
  const hasWebsite = deal.website && str(deal.website).trim();
  const hasContact = deal.contact && str(deal.contact).trim();
  const canEnrich = hasLinkedin || (hasContact && hasWebsite);

  if (!canEnrich) {
    const { showToast } = await import('./api.js?v=20270101205556');
    showToast('Needs a LinkedIn URL or company name + website to enrich', 'warning');
    return;
  }

  const name = str(deal.contact || deal.company || '');
  if (!confirm('Use 1 AI Ark credit to find phone numbers for ' + name + '?')) return;

  showEnrichOverlay(true, 'Finding phone numbers for ' + name + '...');

  try {
    const result = await invokeEdgeFunction('enrich-lead', { dealId });
    const { showToast } = await import('./api.js?v=20270101205556');
    console.log('[enrich-lead] Response:', JSON.stringify(result));

    if (result.ok && result.phones && result.phones.length > 0) {
      showEnrichOverlay(false);
      showPhoneAssignPopup(deal, result.phones);
    } else if (result.ok) {
      showEnrichOverlay(false);
      showToast('No phone numbers found for ' + name, 'warning');
    } else {
      showEnrichOverlay(false);
      console.error('[enrich-lead] Error:', result.error);
      showToast(result.error || 'Enrichment failed', 'error');
    }
  } catch (e) {
    showEnrichOverlay(false);
    const { showToast } = await import('./api.js?v=20270101205556');
    console.error('[enrich-lead] Exception:', e);
    showToast('Enrichment failed: ' + e.message, 'error');
  }
}

async function enrichContact(dealId, contactIndex) {
  const deal = state.deals.find(d => d.id === dealId);
  if (!deal) return;

  const name = str(deal['contact' + contactIndex] || '').trim();
  const email = str(deal['email' + contactIndex] || '').trim();
  const website = str(deal.website || '').trim();
  const hasDomain = website || email.includes('@');

  if (!name || !hasDomain) {
    const { showToast } = await import('./api.js?v=20270101205556');
    showToast('Need contact name + company website or email to enrich', 'warning');
    return;
  }

  if (!confirm('Use 1 AI Ark credit to find phone numbers for ' + name + '?')) return;

  showEnrichOverlay(true, 'Finding phone numbers for ' + name + '...');

  try {
    const result = await invokeEdgeFunction('enrich-lead', { dealId, contactIndex });
    const { showToast } = await import('./api.js?v=20270101205556');

    if (result.ok && result.phones && result.phones.length > 0) {
      showEnrichOverlay(false);
      showPhoneAssignPopup(deal, result.phones);
    } else if (result.ok) {
      showEnrichOverlay(false);
      showToast('No phone numbers found for ' + name, 'warning');
    } else {
      showEnrichOverlay(false);
      showToast(result.error || 'Enrichment failed', 'error');
    }
  } catch (e) {
    showEnrichOverlay(false);
    const { showToast } = await import('./api.js?v=20270101205556');
    showToast('Enrichment failed: ' + e.message, 'error');
  }
}

// Expose to inline HTML handlers
window.enrichLead = enrichLead;
window.enrichContact = enrichContact;
window.openDeal = openDeal;
window.closeDealModal = closeDealModal;
window.openNewDeal = openNewDeal;
window.openAddClient = openAddClient;
window.changeDealPipeline = changeDealPipeline;
window.changeDealOwner = changeDealOwner;
window.updateDealField = updateDealField;
window.markAtYourConvenience = async (dealId) => {
  const today = new Date().toISOString().slice(0, 10);
  await updateDealField('bookedDate', today);
  await updateDealField('bookedTime', '');
  await updateDealField('bookedFor', 'AYC');
  const dateInput = document.getElementById('deal-bookedDate');
  if (dateInput) dateInput.value = today;
  const { showToast: toast } = await import('./api.js?v=20270101205556');
  toast('Marked as At Your Convenience', 'success');
  refreshModal();
};
window.debouncedDealFieldSave = debouncedDealFieldSave;
window.doSaveDeal = doSaveDeal;
window.doCreateDeal = doCreateDeal;
window.doAddClient = doAddClient;
window.doAddActivity = doAddActivity;
window.doAssignSequence = doAssignSequence;
window.doAssignSequenceWithDate = doAssignSequenceWithDate;
window.showDeleteZone = showDeleteZone;
window.hideDeleteZone = hideDeleteZone;
window.doLostDrop = doLostDrop;
window.doWonDrop = doWonDrop;
window.toggleBadgeDropdown = toggleBadgeDropdown;
window.refreshPushButton = refreshPushButton;
window.startTranscriptPolling = startTranscriptPolling;

// ─── Render Functions ───

export function renderDealModal(deal){
  if(deal.pipeline==='Acquisition' && state.assignableUsers.length === 0 && !state._loadingAssignableUsers){
    state._loadingAssignableUsers = true;
    loadAssignableUsers().then(() => { state._loadingAssignableUsers = false; refreshModal(); }).catch(() => { state._loadingAssignableUsers = false; });
  }
  const stages=getStagesForPipeline(deal.pipeline||'Client');
  const dealActs=state.activities.filter(a=>a.dealId===deal.id);
  const pending=dealActs.filter(a=>!a.done&&String(a.done)!=="TRUE");
  const completed=dealActs.filter(a=>a.done||String(a.done)==="TRUE");

  const dealFields=["company:Company","contact:Contact Name","email:Email","phone:Business Phone","mobilePhone:Mobile Phone","website:Website","jobTitle:Job Title","location:Address"];
  const dealFieldHtml=f=>{
            const[k,label]=f.split(":");
            let extra='';
            if((k==='phone'||k==='mobilePhone') && deal[k]){
              const ph=String(deal[k]).replace(/[^0-9+]/g,'');
              const isIntl=detectCountry(deal).code!=='US';
              extra=lineTypeSelect(deal,k)+'<div id="phone-btns-'+k+'" style="margin-top:4px;display:flex;gap:6px;flex-wrap:wrap">'
                +'<button onclick="navigator.clipboard.writeText(\''+esc(ph)+'\');this.textContent=\'Copied!\';setTimeout(()=>this.textContent=\'Copy\',1200);event.stopPropagation()" class="imessage-btn" style="display:inline-flex;align-items:center;gap:4px;background:#f3f4f6;color:#6b7280;border-color:#d1d5db;cursor:pointer;font-weight:600;font-size:11px">'+svgIcon('clipboard',12,'#6b7280')+' Copy</button>'
                +'<button onclick="callInJustCall(\''+esc(deal.id)+'\',\''+k+'\');event.stopPropagation()" class="imessage-btn" style="display:inline-flex;align-items:center;gap:4px;background:#f97316;color:#fff;border-color:#f97316;cursor:pointer;font-weight:600">'+svgIcon('phone',14,'#fff')+' Call</button>'
                +'<button onclick="openBlooioModal(\''+esc(deal.id)+'\',\''+k+'\');event.stopPropagation()" class="imessage-btn" style="display:inline-flex;align-items:center;gap:4px;background:#059669;color:#fff;border-color:#059669;cursor:pointer;font-weight:600">'+svgIcon('message-circle',14,'#fff')+' Text</button>'
                +(isIntl?'<a href="https://wa.me/'+esc(ph.replace(/^0+/,''))+'" target="_blank" rel="noopener" onclick="event.stopPropagation()" class="imessage-btn" style="display:inline-flex;align-items:center;gap:4px;background:#25D366;color:#fff;border-color:#25D366;cursor:pointer;font-weight:600;text-decoration:none">'+svgIcon('message-circle',14,'#fff')+' WhatsApp</a>':'')
                +'</div>';
            }
            if(k==='website'&&deal[k]){
              const url=String(deal[k]||'').trim();
              const href=url.match(/^https?:\/\//i)?url:'https://'+url;
              extra='<div style="margin-top:4px"><a href="'+esc(href)+'" target="_blank" rel="noopener" class="imessage-btn" style="display:inline-flex;align-items:center;gap:4px">🔗 Open Website</a></div>';
            }
            if(k==='location'&&deal[k]){
              const _addr=String(deal.address||'').trim(), _loc=String(deal[k]||'').trim();
              const _country=detectCountry(deal);
              const _base=_addr&&_loc&&_addr!==_loc?_addr+', '+_loc:_addr||_loc;
              const mapsAddr=_country.code!=='US'?_base+', '+_country.label:_base;
              extra+='<div style="margin-top:4px"><a href="https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(mapsAddr)+'" target="_blank" rel="noopener" class="imessage-btn" style="display:inline-flex;align-items:center;gap:4px;background:#4285f4;color:#fff;border-color:#4285f4">📍 Open in Google Maps</a></div>';
            }
            const extraOninput = (k === 'location' && deal.pipeline === 'Client') ? ';onAddressFieldChange(\''+deal.id+'\',this.value)' : '';
            return'<div class="form-group"><label>'+label+'</label><input id="deal-'+k+'" value="'+esc(String(deal[k]||''))+'" oninput="updateDealField(\''+k+'\',this.value)'+extraOninput+'">'+extra+'</div>';
          };

  let h=`<div class="modal-overlay" onmousedown="this._mdownTarget=event.target" onclick="if(event.target===this&&this._mdownTarget===this)closeDealModal()">
    <div class="modal" style="width:520px" onclick="event.stopPropagation()">
      <div class="modal-header"><h3>Edit Deal</h3><button class="modal-close" onclick="closeDealModal()">×</button></div>
      <div class="modal-body">
        ${deal._archived?`<div style="background:#fef3c7;border:2px solid #f59e0b;border-radius:8px;padding:8px 12px;margin-bottom:12px">
          <div style="font-size:13px;font-weight:700;color:#92400e">ARCHIVED${deal._archived.status?` · ${esc(deal._archived.status)}`:''}${deal._archived.at?` · ${esc(fmtDate(deal._archived.at)||'')}`:''}</div>
          <div style="font-size:11px;color:#92400e">For looking at what happened. To record the outcome for the pipeline, use the yellow row on the Funnel tab — it is dated to the call or demo, not to today. Restore only if the deal is actually back in play.</div>
        </div>`:''}
        ${isRetainerClient(deal)?`<div style="background:#dbeafe;border:2px solid #3b82f6;border-radius:8px;padding:8px 12px;margin-bottom:12px;display:flex;align-items:center;gap:8px">
          <span style="font-size:16px">${svgIcon('clipboard',16)}</span>
          <div>
            <div style="font-size:13px;font-weight:700;color:#1d4ed8">RETAINER CLIENT</div>
            <div style="font-size:11px;color:#1e40af">No calling needed — categorize, check service area, and forward to client.</div>
          </div>
        </div>`:''}
        ${renderSuggestedUpdates(deal)}
        ${isAcqColdCall(deal)?`<div id="cc-check-box">${ccCheckBoxHtml(deal.id)}</div>`:''}
        ${isAcqColdCall(deal)?renderCcNoshow(deal):''}
        <div class="form-grid">
          ${dealFields.map(dealFieldHtml).join("")}`;
  // The card is built as named sections (p); a layout function at the end puts them in order:
  // standardCardLayout for every card, coldCallCardLayout for a card opened from the Cold Calling tab.
  const p={clientContact:'',actionsTop:'',bookingBox:false,coldCallLead:deal.leadSource==='cold_call'};
  p.head=h;
  // Admin-only money field; then the whitespace that sat between the fields and the next block.
  p.valueField=(isAdmin()?dealFieldHtml("value:Deal Value ($)"):'')+`
          `;
  p.clientRef=`${renderClientPropertiesButton(deal)}
          ${renderCallSheetLink(deal)}
          `;
  h=`${(()=>{
            const hasC2=deal.contact2||deal.email2||deal.phone2||deal.title2;
            const hasC3=deal.contact3||deal.email3||deal.phone3||deal.title3;
            const hasC4=deal.email4;
            const hasAny=hasC2||hasC3||hasC4;
            let ac='<div class="form-group form-span2" style="margin-top:0">';
            ac+='<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px">';
            ac+='<label style="margin:0;font-size:11px;font-weight:600;color:var(--text-muted)">Additional Contacts</label>';
            if(!hasAny) ac+='<button onclick="document.getElementById(\'extra-contacts\').style.display=\'flex\';this.style.display=\'none\'" style="background:none;border:1px solid var(--border);border-radius:4px;font-size:11px;color:#2563eb;cursor:pointer;padding:1px 8px;font-weight:600">+ Add</button>';
            ac+='</div>';
            ac+='<div id="extra-contacts" style="display:'+(hasAny?'flex':'none')+';flex-direction:column;gap:8px">';
            // Contact 2 card
            ac+='<div style="background:#f9fafb;border:1px solid var(--border);border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:4px">';
            ac+='<div style="display:flex;gap:4px"><input id="deal-contact2" placeholder="Name" value="'+esc(String(deal.contact2||''))+'" oninput="updateDealField(\'contact2\',this.value)" style="flex:1;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:12px;font-family:var(--font)">';
            ac+='<input id="deal-title2" placeholder="Title" value="'+esc(String(deal.title2||''))+'" oninput="updateDealField(\'title2\',this.value)" style="width:100px;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:12px;font-family:var(--font)"></div>';
            ac+='<div style="display:flex;gap:4px;align-items:center"><input id="deal-email2" placeholder="Email" value="'+esc(String(deal.email2||''))+'" oninput="updateDealField(\'email2\',this.value)" style="flex:1;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:12px;font-family:var(--font)">';
            ac+='<input id="deal-phone2" placeholder="Phone" value="'+esc(String(deal.phone2||''))+'" oninput="updateDealField(\'phone2\',this.value)" style="width:130px;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:12px;font-family:var(--font)">';
            const can2=deal.contact2&&(deal.website||String(deal.email2||'').includes('@'));
            ac+='<button onclick="enrichContact(\''+esc(deal.id)+'\',2)" title="Enrich — Find Phone" style="flex-shrink:0;padding:3px 6px;border-radius:5px;border:1px solid '+(can2?'#7c3aed':'#d1d5db')+';background:'+(can2?'#f5f3ff':'#f9fafb')+';color:'+(can2?'#7c3aed':'#9ca3af')+';cursor:'+(can2?'pointer':'not-allowed')+';font-size:10px;font-weight:600;line-height:1">'+svgIcon('search',10,can2?'#7c3aed':'#9ca3af')+'</button>';
            ac+='</div>';
            ac+='</div>';
            // Contact 3 card
            ac+='<div style="background:#f9fafb;border:1px solid var(--border);border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:4px">';
            ac+='<div style="display:flex;gap:4px"><input id="deal-contact3" placeholder="Name" value="'+esc(String(deal.contact3||''))+'" oninput="updateDealField(\'contact3\',this.value)" style="flex:1;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:12px;font-family:var(--font)">';
            ac+='<input id="deal-title3" placeholder="Title" value="'+esc(String(deal.title3||''))+'" oninput="updateDealField(\'title3\',this.value)" style="width:100px;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:12px;font-family:var(--font)"></div>';
            ac+='<div style="display:flex;gap:4px;align-items:center"><input id="deal-email3" placeholder="Email" value="'+esc(String(deal.email3||''))+'" oninput="updateDealField(\'email3\',this.value)" style="flex:1;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:12px;font-family:var(--font)">';
            ac+='<input id="deal-phone3" placeholder="Phone" value="'+esc(String(deal.phone3||''))+'" oninput="updateDealField(\'phone3\',this.value)" style="width:130px;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:12px;font-family:var(--font)">';
            const can3=deal.contact3&&(deal.website||String(deal.email3||'').includes('@'));
            ac+='<button onclick="enrichContact(\''+esc(deal.id)+'\',3)" title="Enrich — Find Phone" style="flex-shrink:0;padding:3px 6px;border-radius:5px;border:1px solid '+(can3?'#7c3aed':'#d1d5db')+';background:'+(can3?'#f5f3ff':'#f9fafb')+';color:'+(can3?'#7c3aed':'#9ca3af')+';cursor:'+(can3?'pointer':'not-allowed')+';font-size:10px;font-weight:600;line-height:1">'+svgIcon('search',10,can3?'#7c3aed':'#9ca3af')+'</button>';
            ac+='</div>';
            ac+='</div>';
            // Email 4 standalone
            ac+='<input id="deal-email4" placeholder="Additional Email" value="'+esc(String(deal.email4||''))+'" oninput="updateDealField(\'email4\',this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:12px;font-family:var(--font)">';
            ac+='</div></div>';
            return ac;
          })()}
          ${(()=>{
            const hasLinkedin=deal.linkedinUrl&&str(deal.linkedinUrl).trim();
            const hasWebsite=deal.website&&str(deal.website).trim();
            const hasContact=deal.contact&&str(deal.contact).trim();
            const canEnrich=hasLinkedin||(hasContact&&hasWebsite);
            const reason=!canEnrich?'Needs a LinkedIn URL or company name + website to enrich':'';
            return '<div class="form-group form-span2" style="margin-top:0"><button id="enrich-btn" onclick="enrichLead(\''+esc(deal.id)+'\')" style="display:inline-flex;align-items:center;gap:4px;padding:3px 10px;border-radius:6px;font-size:11px;font-weight:600;cursor:'+(canEnrich?'pointer':'not-allowed')+';border:1px solid '+(canEnrich?'#7c3aed':'#d1d5db')+';background:'+(canEnrich?'#f5f3ff':'#f9fafb')+';color:'+(canEnrich?'#7c3aed':'#9ca3af')+'" '+(canEnrich?'':'title="'+reason+'" ')+'>'+svgIcon('search',12,canEnrich?'#7c3aed':'#9ca3af')+' Enrich — Find Phone</button></div>';
          })()}
`;
  p.contacts=h;
  h=`          <div class="form-group">
            <label>Pipeline</label>
            <select id="deal-pipeline" onchange="changeDealPipeline(this.value)" ${isSdr()?'disabled title="Only a manager can move a card out of Cold Calling"':''}>
              <option value="Acquisition" ${deal.pipeline==='Acquisition'?'selected':''}>Acquisition</option>
              <option value="Client" ${deal.pipeline==='Client'?'selected':''}>Client Leads</option>
              <option value="Nurture" ${deal.pipeline==='Nurture'?'selected':''}>Long Term Nurture</option>
              ${deal.pipeline==='Renewal'||isAdmin()?`<option value="Renewal" ${deal.pipeline==='Renewal'?'selected':''}>Renewal</option>`:''}
            </select>
          </div>
          <div class="form-group">
            <label>Stage</label>
            <select id="deal-stage" ${deal._archived?'disabled':''} onchange="updateDealField('stage',this.value)">
              ${stages.map(s=>`<option value="${esc(s.id)}" ${deal.stage===s.id?'selected':''}>${esc(s.label)}</option>`).join("")}
            </select>
          </div>
          `;
  p.pipelineStage=h;
  h=`${(deal.pipeline==='Acquisition'||deal.pipeline==='Nurture')&&isStaff()?`<div class="form-group">
            <label>Owner</label>
            <select id="deal-owner" onchange="changeDealOwner(this.value)">
              <option value="" ${!deal.ownerOverride?'selected':''}>Campaign Default${(()=>{const o=state.campaignAssignments[deal.campaignName];return o?' ('+o+')':'';})()}</option>
              ${state.assignableUsers.map(u=>`<option value="${esc(u.name)}" ${deal.ownerOverride===u.name?'selected':''}>${esc(u.name)}</option>`).join('')}
            </select>
          </div>`:''}
          ${(deal.pipeline==='Acquisition'||deal.pipeline==='Nurture')&&isStaffNonSdr()?(()=>{
            const src=deal.leadSource||'smartlead';
            const opts=src==='unknown'?[['unknown','? Not set — pick one'],...CHANNEL_SOURCE_OPTIONS]:[...CHANNEL_SOURCE_OPTIONS];
            if(!opts.some(o=>o[0]===src)) opts.push([src,src]);
            return `<div class="form-group">
            <label>Channel</label>
            <select id="deal-leadSource" onchange="updateDealField('leadSource',this.value);render()">
              ${opts.map(([v,l])=>`<option value="${esc(v)}" ${src===v?'selected':''}>${esc(l)}</option>`).join('')}
            </select>
          </div>`;})():''}
          ${deal.pipeline==='Acquisition'||deal.pipeline==='Nurture'?`<div class="form-group">
            <label>Industry</label>
            <select id="deal-industry" onchange="updateDealVertical(${jsArg(deal.id)},this.value)">
              ${INDUSTRY_CHOICES.map(v=>`<option value="${v}" ${industryChoice(deal)===v?'selected':''}>${v}</option>`).join('')}
            </select>
          </div>`:''}
          ${renderSdrOwnerField(deal)}
        </div>
        ${renderDealInvoiceButton(deal)}
        `;
  p.owners=h;   // owner / channel / rep, the end of the field grid, the invoice button
  const linkedinLink=safeUrl(deal.linkedinUrl)?`<a href="${escAttr(safeUrl(deal.linkedinUrl))}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:6px;padding:6px 14px;background:#0a66c2;color:#fff;border-radius:6px;font-size:12px;font-weight:600;text-decoration:none">${svgIcon('external-link',12,'#fff')} LinkedIn Profile</a>`:'';
  // Cold-call card: LinkedIn is a labelled field in the grid (the slot Deal Value has on other cards).
  p.linkedinField=`<div class="form-group"><label>LinkedIn</label>${linkedinLink||`<input id="deal-linkedinUrl" value="" placeholder="LinkedIn profile URL" oninput="updateDealField('linkedinUrl',this.value)">`}</div>
          `;
  p.linkedin=`<div class="form-group form-span2" style="margin-bottom:8px">
          ${safeUrl(deal.linkedinUrl)?`<a href="${escAttr(safeUrl(deal.linkedinUrl))}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:6px;padding:6px 14px;background:#0a66c2;color:#fff;border-radius:6px;font-size:12px;font-weight:600;text-decoration:none">${svgIcon('external-link',12,'#fff')} LinkedIn Profile</a>`
          :`<input id="deal-linkedinUrl" value="" placeholder="LinkedIn profile URL" oninput="updateDealField('linkedinUrl',this.value)"
            style="padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font);width:100%;box-sizing:border-box">`}
        </div>
        `;
  h=`<div class="form-group form-span2" style="margin-bottom:16px">
          <label>Notes</label>
          <textarea id="deal-notes" rows="6"oninput="updateDealField('notes',this.value)">${esc(deal.notes||'')}</textarea>
        </div>
        `;
  p.notes=h;
  p.timeline=`<div class="form-group form-span2" style="margin-bottom:16px">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
            <label style="margin:0">Timeline</label>
            <button onclick="openTimelinePanel(${jsArg(deal.id)})" style="display:inline-flex;align-items:center;gap:4px;padding:3px 10px;border:1px solid #7c3aed;border-radius:6px;background:#f5f3ff;color:#7c3aed;font-size:11px;font-weight:600;cursor:pointer">${svgIcon('clock',12,'#7c3aed')} View Full Timeline</button>
          </div>
          <div id="interaction-preview" style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--card);min-height:24px">
            ${buildPreviewHTML(deal.id)}
          </div>
        </div>
        `;
  p.passoff=`${(()=>{
          if(deal.pipeline==='Client'){
            const _mc=findClientForDeal(deal);
            return _mc ? renderPassoffSection(deal, _mc.name) : '';
          }
          return '';
        })()}
        `;
  p.callHistory=`${['Client','Acquisition','Nurture'].includes(deal.pipeline)?coldCallHistoryHtml(deal):''}
        `;
  h=`<div class="form-group form-span2" style="margin-bottom:16px">
          <label>${svgIcon('calendar',14)} Meeting Date & Time</label>
          <div style="display:flex;gap:8px">
            <input type="date" id="deal-bookedDate" value="${escAttr(deal.bookedDate||'')}"
              onchange="updateDealField('bookedDate',this.value)"
              style="flex:1;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font);background:var(--card);color:var(--text)">
            <input type="time" id="deal-bookedTime" value="${escAttr(deal.bookedTime||'')}"
              onchange="updateDealField('bookedTime',this.value)"
              style="flex:1;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font);background:var(--card);color:var(--text)">
            <button onclick="markAtYourConvenience(${jsArg(deal.id)})" style="padding:6px 12px;font-size:11px;font-weight:600;font-family:var(--font);cursor:pointer;border:1px solid #c4b5fd;border-radius:6px;background:#f5f3ff;color:#7c3aed;white-space:nowrap${deal.bookedFor==='AYC'?';opacity:.5;pointer-events:none':''}">
              ${deal.bookedFor==='AYC'?'✓ AYC':'At Your Convenience'}
            </button>
          </div>
        </div>`;

  p.meeting=h; h='';

  if(!isGhlSmsDeal(deal)) h+=renderGhlConversationLink(deal);
  p.sourceTop=h; h='';
  if(isAimfoxDeal(deal)){
    h+=renderAimfoxSource(deal);
  } else if(isGhlSmsDeal(deal)){
    h+=renderGhlSmsSource(deal);
  } else if(deal.campaignName){
    const isSubseqActive = !!str(deal.autoFollowupStartedAt).trim() || str(deal.leadCategory).toLowerCase() === 'ht subsequence fu';
    const followUpDate = deal.autoFollowupStartedAt ? new Date(deal.autoFollowupStartedAt).toLocaleDateString('en-US',{month:'short',day:'numeric'}) : '';
    const showStartBtn = (deal.pipeline==='Acquisition'||ACQUISITION_STAGES.some(s=>s.id===deal.stage))&&str(deal.slLeadId).trim()&&str(deal.slCampaignId).trim()&&!isSubseqActive;
    h+=`<div class="sl-info">
      <div class="sl-info-title">Smartlead Source</div>
      <div>Campaign: ${esc(deal.campaignName)}</div>
      ${deal.leadCategory?`<div>Category: ${esc(deal.leadCategory)}</div>`:''}
      ${(deal.smartleadUrl||deal.email)?`<a href="${escAttr(safeUrl(deal.smartleadUrl)||('https://app.smartlead.ai/app/master-inbox?sortBy=REPLY_TIME_DESC&search='+encodeURIComponent(deal.email||'')))}" target="_blank" rel="noopener">Open in Smartlead →</a>`:''}
      ${renderInfoEmailButton(deal)}
      ${showStartBtn
        ?`<div style="margin-top:12px;padding-top:10px;border-top:1px solid #e9d5ff"><button class="sl-subseq-btn" onclick="event.stopPropagation();startAutoFollowUp(${jsArg(deal.id)})" style="display:inline-flex;align-items:center;gap:6px;padding:7px 16px;background:linear-gradient(135deg,#7c3aed,#6d28d9);color:#fff;border:none;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--font);box-shadow:0 1px 3px rgba(124,58,237,.3);transition:opacity .15s" onmouseover="this.style.opacity='0.9'" onmouseout="this.style.opacity='1'">${svgIcon('send',14,'#fff')} Start Auto Follow-Up</button></div>`
        :''}
      ${isSubseqActive?`<div style="margin-top:12px;padding-top:10px;border-top:1px solid #e9d5ff"><div style="display:inline-flex;align-items:center;gap:6px;padding:7px 16px;background:#f3e8ff;color:#6d28d9;border-radius:8px;font-size:12px;font-weight:600">${svgIcon('check',14,'#6d28d9')} Auto Follow-Up Active${followUpDate?' · Started '+followUpDate:''}</div></div>`:''}
      ${renderNotALeadButton(deal)}
    </div>`;
  }

  p.sourceBox=h; h='';
  p.justCallSource=renderJustCallSource(deal);

  // Reply preview — show in ALL pipelines. email_body is lazy-loaded after the
  // modal first renders, so fall back to reply_snippet (always loaded) until it
  // lands; refreshModal swaps #reply-preview-container when it does.
  const replyText=stripHtml(str(deal.emailBody||deal.replySnippet||'')).trim();
  h+=`<div id="reply-preview-container">`;
  if(replyText){
    const catClass=str(deal.leadCategory||'').toLowerCase().includes('interested')?'cat-interested':
      str(deal.leadCategory||'').toLowerCase().includes('meeting')?'cat-meeting':'cat-info';
    const isSms=isGhlSmsDeal(deal);
    h+=`<div class="reply-preview">
      <div class="reply-preview-title">${isSms?svgIcon('message-circle',14,'#16a34a')+' Their Text':svgIcon('mail',14)+' Their Reply'} <span class="reply-preview-category ${catClass}">${esc(deal.leadCategory||'')}</span></div>
      <div class="reply-preview-body">${esc(replyText)}</div>
    </div>`;
  }
  h+=`</div>`;

  // SmartLead Email Thread — on-demand viewer (admin + employee only)
  if(isStaff() && str(deal.slLeadId).trim() && str(deal.slCampaignId).trim()){
    const _tc = getThreadCache();
    if(_tc[deal.id]){
      h+=renderSmartleadThread(deal.id, _tc[deal.id]);
    } else {
      h+=`<button id="sl-thread-btn-${esc(deal.id)}" class="sl-thread-btn" onclick="event.stopPropagation();var _b=this;_b.disabled=true;_b.innerHTML='Loading...';loadSmartleadThread(${jsArg(deal.id)}).then(function(ok){if(ok)_b.style.display='none'})">
        ${brandIcon('smartlead',15)} View Email Thread
      </button>`;
    }
  }

  // Gmail history — the conversation after it left SmartLead and moved into a
  // staff inbox. Read live, never stored. Admin + employee only.
  if(isStaff()){
    h+=renderGmailSection(deal);
  }
  // Call recordings (Voice Memos of Aidan's own phone calls) — acquisition cards, staff only.
  h+=renderRecordingsSection(deal);

  p.source=h; h='';

  // Client Action Buttons — CLIENT PIPELINE ONLY
  if(deal.pipeline==='Client'){
    // Find matched client for this deal (by campaign keyword OR by stage name)
    const matchedClient=findClientForDeal(deal);

    if(matchedClient){
      const isOn=(field)=>str(matchedClient[field]).toUpperCase()==='TRUE';

      // Enhanced Client Info panel
      {
        const cn=matchedClient;
        const info=lookupClientInfo(cn.name)||{};
        const fwdName=info.forwardName||str(cn.contactFirstName).trim()||'';
        const fwdEmail=info.forwardEmail||str(cn.notifyEmails).trim()||'';
        const priContact=info.primaryContact||str(cn.contactFirstName).trim()||'';
        const priEmail=info.primaryEmail||'';
        const phone=info.phone||'';
        const loc=info.location||'';
        const tz=info.timeZone||'';
        const saCities=info.serviceAreaCities||'';
        const svcs=info.services||[];
        const pModel=info.billingModel||'';
        const warmQA=getWarmCallQA(cn.name);

        // Warm Call Sheet button (contains all client info + lead info)
        h+=`<div style="margin:0 0 8px 0">
          <button class="btn" style="width:100%;justify-content:center;gap:6px;font-size:13px;background:#059669;border-color:#059669;color:#fff;font-weight:700"
            onclick="openWarmCallSheet(${jsArg(deal.id)})">
            ${svgIcon('clipboard',14)} ${esc(cn.name)} — Client Info & Warm Call Sheet
          </button>
        </div>`;

        // Client contact quick-access bar
        const cPhone=str(cn.clientPhone).trim();
        const cEmail=str(cn.notifyEmail||'').trim()||str(cn.notifyEmails||'').trim().split(',')[0].trim();
        const cContact=str(cn.contactFirstName).trim();
        if(cPhone||cEmail){
          h+=`<div style="display:flex;gap:6px;flex-wrap:wrap;margin:0 0 10px 0;padding:8px 10px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;font-size:11px;align-items:center">
            <span style="font-weight:700;color:#059669">${esc(cContact||cn.name)}</span>
            ${cPhone?`<button onclick="navigator.clipboard.writeText(${jsArg(cPhone)});this.textContent='Copied!';setTimeout(()=>this.textContent=${jsArg(cPhone)},1200);event.stopPropagation()" style="display:inline-flex;align-items:center;gap:3px;color:#1d4ed8;text-decoration:none;font-weight:600;padding:2px 8px;background:#dbeafe;border:1px solid #93c5fd;border-radius:4px;cursor:pointer;font-size:11px;font-family:inherit">${svgIcon('phone',11,'#1d4ed8')} ${esc(cPhone)}</button>`:''}
            ${cEmail?`<button onclick="navigator.clipboard.writeText(${jsArg(cEmail)});this.textContent='Copied!';setTimeout(()=>this.textContent=${jsArg(cEmail)},1200);event.stopPropagation()" style="display:inline-flex;align-items:center;gap:3px;color:#6b7280;text-decoration:none;padding:2px 8px;background:#f3f4f6;border:1px solid #d1d5db;border-radius:4px;cursor:pointer;font-size:11px;font-family:inherit">${svgIcon('mail',11,'#6b7280')} ${esc(cEmail)}</button>`:''}
          </div>`;
        }
      }
      p.clientContact=h; h='';

      // Pass-Off Mode — single button replaces Forward/Send/Tracker
      if(isOn('enablePassoff')){
        h+=`<div style="margin:0 0 8px 0">
          <button class="btn btn-primary" style="width:100%;justify-content:center;gap:6px;font-size:13px;background:#7c3aed;border-color:#7c3aed"
            onclick="openPassOffPreview(${jsArg(deal.id)},atob('${btoa(unescape(encodeURIComponent(matchedClient.name)))}'))">
            ${svgIcon('send',14)} Pass Off to ${esc(matchedClient.name)}
          </button>
        </div>`;
      }

      // Forward Lead Email button
      if(isOn('enableForward') && !isOn('enablePassoff')){
        const forwarded=deal.forwardedAt && str(deal.forwardedAt).trim()!=='';
        const fwdLabel=forwarded
          ? '<span style="color:#059669">Forwarded to '+esc(matchedClient.name)+' — '+new Date(deal.forwardedAt).toLocaleDateString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+'</span>'
          : svgIcon('mail',14)+' Forward Lead to '+esc(matchedClient.name);
        h+=`<div style="margin:0 0 8px 0">
          <button class="btn forward-btn ${forwarded?'sent':'ready'}"
            onclick="forwardDealToClient('${deal.id}')">
            ${fwdLabel}
          </button>
        </div>`;
      }

      p.actionsTop=h; h='';
      p.bookingBox=true;   // one of the two booking boxes below always renders for a matched client

      // Book Meeting via Calendly — inline with editable prefill
      if(isOn('enableCalendly') && matchedClient.calendlyUrl){
        const instrTemplate = state.savedSettings?.instructions_template || DEFAULT_INSTRUCTIONS_TEMPLATE;
        const prefillText = applyTemplate(instrTemplate, deal, matchedClient.name, str(matchedClient.contactFirstName));
        h+=`<div style="margin:0 0 8px 0">
          <button class="btn btn-primary" style="width:100%;justify-content:center;gap:6px;font-size:13px;background:#818cf8;border-color:#818cf8"
            onclick="toggleCalendlyBooking(${jsArg(deal.id)},${jsArg(matchedClient.calendlyUrl)})">
            ${svgIcon('calendar',14)} Book Meeting on ${esc(matchedClient.name)}'s Calendar
          </button>
          ${isColdCallCard(deal)?`<button class="btn" style="width:100%;justify-content:center;font-size:12px;font-weight:600;margin-top:6px;background:#f5f3ff;color:#7c3aed;border:1px solid #c4b5fd${deal.bookedFor==='AYC'?';opacity:.6;pointer-events:none':''}"
            onclick="markAtYourConvenience(${jsArg(deal.id)})">${deal.bookedFor==='AYC'?'✓ At Your Convenience':'At Your Convenience (no meeting time)'}</button>`:''}
        </div>
        <div id="calendly-booking-section" style="display:${window.isCalendlyBookingOpen&&window.isCalendlyBookingOpen(deal.id)?'block':'none'};margin:0 0 12px 0;padding:12px;background:#f5f3ff;border:1px solid #c4b5fd;border-radius:8px">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
            <div style="font-size:11px;font-weight:700;color:#5b21b6">Review & Edit Info Sent to Calendly</div>
            ${(()=>{const ci=lookupClientInfo(matchedClient.name);const tz=ci&&ci.timeZone?ci.timeZone:'';return tz?'<div style="font-size:11px;font-weight:700;color:#fff;background:#7c3aed;padding:2px 8px;border-radius:10px;letter-spacing:.3px">'+esc(matchedClient.name)+' Time: '+esc(tz)+'</div>':'';})()}
          </div>
          <div style="margin-bottom:6px">
            <label style="font-size:11px;color:#6b7280;font-weight:600">Guest Name</label>
            <input type="text" id="cal-prefill-name" value="${escAttr(deal.calName||(deal.contact||deal.company||''))}"
              oninput="savePrefillField(${jsArg(deal.id)},'calName',this.value)"
              style="width:100%;box-sizing:border-box;padding:5px 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-family:var(--font);margin-top:2px">
          </div>
          <div style="margin-bottom:6px">
            <label style="font-size:11px;color:#6b7280;font-weight:600">Guest Email</label>
            <input type="text" id="cal-prefill-email" value="${escAttr(deal.calEmail||(deal.email||''))}"
              oninput="savePrefillField(${jsArg(deal.id)},'calEmail',this.value)"
              style="width:100%;box-sizing:border-box;padding:5px 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-family:var(--font);margin-top:2px">
          </div>
          <div style="margin-bottom:8px">
            <label style="font-size:11px;color:#6b7280;font-weight:600">Additional Info / Instructions</label>
            <textarea id="cal-prefill-notes" rows="5" data-keep-focus="1"
              oninput="savePrefillField(${jsArg(deal.id)},'calNotes',this.value)"
              style="width:100%;box-sizing:border-box;padding:5px 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-family:var(--font);margin-top:2px;resize:vertical">${esc(deal.calNotes||prefillText)}</textarea>
          </div>
          <button class="btn btn-primary" style="width:100%;justify-content:center;font-size:13px;background:#818cf8;border-color:#818cf8"
            onclick="openCalendlyEmbed(${jsArg(deal.id)},${jsArg(matchedClient.calendlyUrl)},atob('${btoa(unescape(encodeURIComponent(matchedClient.name)))}'),document.getElementById('cal-prefill-name')?.value||'',document.getElementById('cal-prefill-email')?.value||'',document.getElementById('cal-prefill-notes')?.value||'')">
            Open Calendar & Book
          </button>
        </div>`;
      }

      // Custom availability booking for clients without Calendly — every such client gets it;
      // availability_rules (only GM so far) adds the hours summary and window checks
      if(!(isOn('enableCalendly') && matchedClient.calendlyUrl)){
        const rules=matchedClient.availabilityRules&&matchedClient.availabilityRules.windows?matchedClient.availabilityRules:{windows:[]};
        const fmt12=t=>{const [h,m]=t.split(':');const hr=parseInt(h);return (hr>12?hr-12:hr||12)+':'+m+(hr>=12?' PM':' AM')};
        const summaryHtml=availabilitySummary(rules).map(line=>`<div style="font-size:12px;color:#166534">${esc(line)}</div>`).join('');
        // Slots-only clients pick from a dropdown instead of typing a time
        const slotTimes=rules.windows.length&&rules.windows.every(w=>w.slots)?[...new Set(rules.windows.flatMap(w=>w.slots))].sort():null;
        const alreadyBooked=deal.bookedDate&&(deal.bookedTime||deal.bookedFor==='AYC');
        const bookedLabel=deal.bookedFor==='AYC'?'At Your Convenience':`${fmtDate(deal.bookedDate)} at ${fmtTime12(deal.bookedTime)}`;
        h+=`<div style="margin:0 0 12px 0;padding:12px;background:#f0fdf4;border:1px solid #86efac;border-radius:8px">
          <div style="font-size:11px;font-weight:700;color:#166534;margin-bottom:6px">${svgIcon('calendar',12)} Book Meeting — ${esc(matchedClient.name)}'s Availability</div>
          <div style="margin-bottom:10px;padding:6px 10px;background:#dcfce7;border-radius:6px">${summaryHtml||`<div style="font-size:12px;color:#166534">No set hours on file — confirm the time works for ${esc(matchedClient.name)}${(()=>{const ci=lookupClientInfo(matchedClient.name);return ci&&ci.timeZone?' ('+esc(ci.timeZone)+')':'';})()}</div>`}</div>
          ${alreadyBooked?`<div style="font-size:12px;color:#059669;font-weight:600;margin-bottom:8px">Currently booked: ${bookedLabel}</div>`:''}
          <div style="display:flex;gap:8px;margin-bottom:8px">
            <input type="date" id="avail-book-date" value="${escAttr(deal.bookedDate||'')}" min="${rules.minNoticeDays ? (()=>{const _d=new Date();_d.setDate(_d.getDate()+rules.minNoticeDays);return _d.toISOString().slice(0,10)})() : getToday()}"
              style="flex:1;padding:6px 10px;border:1px solid #86efac;border-radius:6px;font-size:13px;font-family:var(--font);background:#fff;color:var(--text)">
            ${slotTimes?`<select id="avail-book-time"
              style="flex:1;padding:6px 10px;border:1px solid #86efac;border-radius:6px;font-size:13px;font-family:var(--font);background:#fff;color:var(--text)">
              <option value="">Pick a time</option>
              ${slotTimes.map(t=>`<option value="${esc(t)}"${str(deal.bookedTime).slice(0,5)===t?' selected':''}>${fmt12(t)}</option>`).join('')}
            </select>`:`<input type="time" id="avail-book-time" value="${escAttr(deal.bookedTime||'')}"
              style="flex:1;padding:6px 10px;border:1px solid #86efac;border-radius:6px;font-size:13px;font-family:var(--font);background:#fff;color:var(--text)">`}
          </div>
          <div id="avail-book-error" style="display:none;color:#dc2626;font-size:11px;margin-bottom:6px"></div>
          <button class="btn btn-primary" style="width:100%;justify-content:center;font-size:13px;background:#059669;border-color:#059669;margin-bottom:6px"
            onclick="bookAvailabilitySlot(${jsArg(deal.id)})">
            ${alreadyBooked?'Update Booking':'Book This Time'}
          </button>
          <button class="btn" style="width:100%;justify-content:center;font-size:12px;font-weight:600;background:#f5f3ff;color:#7c3aed;border:1px solid #c4b5fd"
            onclick="bookAvailabilitySlot(${jsArg(deal.id)}, true)" title="Book this date with no specific time — time left to their convenience">
            ${deal.bookedFor==='AYC'?'✓ Booked — Time of Their Convenience':'Time of Their Convenience'}
          </button>
        </div>`;
      }

      // Client's Upcoming Meetings — show all future bookings for this client
      h+=renderUpcomingMeetings(deal, matchedClient.name);

      // Editable instructions for non-Calendly clients (auto-saves to calNotes)
      if(!isOn('enableCalendly') || !matchedClient.calendlyUrl){
        const instrTpl = state.savedSettings?.instructions_template || DEFAULT_INSTRUCTIONS_TEMPLATE;
        const instrText = applyTemplate(instrTpl, deal, matchedClient.name, str(matchedClient.contactFirstName));
        h+=`<div style="margin:0 0 10px 0;padding:10px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px">
          <label style="font-size:11px;font-weight:700;color:#0369a1;display:block;margin-bottom:4px">Send Instructions</label>
          <textarea rows="5" id="send-instructions-notes" data-keep-focus="1"
            oninput="savePrefillField(${jsArg(deal.id)},'calNotes',this.value)"
            style="width:100%;box-sizing:border-box;padding:5px 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-family:var(--font);resize:vertical">${esc(deal.calNotes||instrText)}</textarea>
        </div>`;
      }

      // Send Lead Info to Client button
      if(isOn('enableCopyInfo') && !isOn('enablePassoff')){
        const forwarded=deal.forwardedAt && str(deal.forwardedAt).trim()!=='';
        h+=`<div style="margin:0 0 8px 0">
          <button class="btn ${forwarded?'btn-ghost':'btn-primary'}" style="width:100%;justify-content:center;gap:6px;font-size:13px;${forwarded?'':'background:#2563eb;border-color:#2563eb'}"
            onclick="openSendToClientPreview(${jsArg(deal.id)},atob('${btoa(unescape(encodeURIComponent(matchedClient.name)))}'))" ${forwarded?'':''}>
            ${forwarded?'<span style="color:#059669">Sent to '+esc(matchedClient.name)+' — Send Again?</span>':svgIcon('send',14)+' Send Lead Info to '+esc(matchedClient.name)}
          </button>
        </div>
`;

      }

      // Text Client about the booked meeting (js/booking-sms.js owns all of it)
      h+=renderBookingSmsButton(deal, matchedClient);

      // Cold-call leads: start the email thread with the lead, client CC'd (js/cold-call-email.js)
      h+=renderColdCallEmailButton(deal, matchedClient);

      // Push to Client Sheet button
      const hasSheet = !!str(matchedClient.clientSheetId).trim();
      {
        const sheetPushed = deal.pushedToClientSheet;
        if (hasSheet) {
          h+=`<div style="margin:0 0 8px 0">
            <button id="push-client-sheet-btn" class="btn ${sheetPushed?'btn-ghost':'btn-primary'}" style="width:100%;justify-content:center;gap:6px;font-size:13px"
              onclick="pushToClientSheet('${deal.id}')" title="Push lead to ${esc(matchedClient.name)}'s Lead Tracker sheet">
              ${sheetPushed?'<span style="color:#059669">'+svgIcon('check',14)+' Pushed to Client Sheet</span> <span style="font-size:11px;color:#6b7280">(re-push)</span>':svgIcon('upload',14)+' Push to Client Sheet'}
            </button>
          </div>`;
        }
      }

      // Push to GHL button (only for clients with GHL configured)
      const ghlConfigured = matchedClient.ghlConfigured || (str(matchedClient.ghlLocationId).trim() && matchedClient.ghlKeyOnFile);
      {
        if (ghlConfigured) {
          const ghlPushed = deal.pushedToGhl;
          h+=`<div style="margin:0 0 8px 0">
            <button id="push-ghl-btn" class="btn ${ghlPushed?'btn-ghost':'btn-primary'}" style="width:100%;justify-content:center;gap:6px;font-size:13px"
              onclick="pushToGhl('${deal.id}')" title="Push to ${esc(matchedClient.name)}'s GoHighLevel">
              ${ghlPushed?'<span style="color:#059669">\u2713 Pushed to GHL</span> <span style="font-size:11px;color:#6b7280">(re-push)</span>':svgIcon('upload',14)+' Push to GHL'}
            </button>
          </div>`;
        }
      }

      // Push to Lead Tracker button. Shown in Pass-Off Mode too when Lead Tracker is on
      // (e.g. Deeter: pass-off for delivery, plus a manual push to log the meeting) — 2026-11-17.
      // Always the LAST push button: it takes the lead out of the pipeline, so the client sheet
      // and GHL pushes have to come first (reps clicked it first when it sat on top) — 2026-12-01.
      if(isOn('enableTracker')){
        const pushed=deal.pushedToTracker;
        const pushFirst=[hasSheet?'the client sheet':'',ghlConfigured?'GHL':''].filter(Boolean).join(' and ');
        h+=`<div style="margin:0 0 8px 0">
          ${pushFirst&&!pushed?`<div id="push-order-note" style="font-size:10px;color:#000;margin-bottom:4px;text-align:center">Push to ${pushFirst} first. Lead Tracker is the last step, it removes the lead from the pipeline.</div>`:''}
          <button id="push-tracker-btn" class="btn ${pushed?'btn-ghost':'btn-primary'}" style="width:100%;justify-content:center;gap:6px;font-size:13px"
            onclick="${pushed?'':'pushToLeadTracker(\''+deal.id+'\')'}" ${pushed?'disabled':''}>
            ${pushed?'<span style="color:#059669">Pushed to Lead Tracker</span>':svgIcon('upload',14)+' Push to Lead Tracker'}
          </button>
        </div>`;
      }

      // Show warning if no actions are enabled
      const hasPolygon = !!findPolygonForClient(matchedClient.name);
      if(!isOn('enableForward') && !isOn('enableCalendly') && !isOn('enableCopyInfo') && !isOn('enableTracker') && !hasPolygon){
        h+=`<div style="margin:0 0 12px 0;padding:8px 12px;background:#fef3c7;border:1px solid #fde68a;border-radius:var(--radius);font-size:11px;color:#92400e">
          ⚠️ No actions enabled for ${esc(matchedClient.name)}. Configure in Settings → Clients.
        </div>`;
      }
    } else if(deal.campaignName){
      h+=`<div style="margin:0 0 12px 0;padding:8px 12px;background:#fef3c7;border:1px solid #fde68a;border-radius:var(--radius);font-size:11px;color:#92400e">
        ⚠️ No client matched for this campaign. Add campaign keywords in Settings → Clients.
      </div>`;
    }
  }

  p.actions=h; h='';   // from the booking box down (or the no-client warning)

  // ACQUISITION PIPELINE — Demo Call + Strategy Call buttons (Calendly popup widgets)
  if(deal.pipeline==='Acquisition'){
    h+=`<div style="margin:0 0 8px 0;display:flex;gap:6px">
      <button class="btn btn-primary"
        style="flex:1;justify-content:center;gap:6px;font-size:12px;display:flex;background:#2563eb;border-color:#2563eb"
        onclick="event.stopPropagation();showDemoCallPicker(${jsArg(deal.id)})">
        ${svgIcon('calendar',14)} Demo Call
      </button>
      <button class="btn btn-primary"
        style="flex:1;justify-content:center;gap:6px;font-size:12px;display:flex;background:#7c3aed;border-color:#7c3aed"
        onclick="event.stopPropagation();showStrategyCallPicker(${jsArg(deal.id)})">
        ${svgIcon('calendar',14)} Strategy Call
      </button>
    </div>`;
    h+=renderDemoHandoffSection(deal); // Demo Scheduled → #demo-handoffs draft (staff, not SDRs)
  }

  // ACQUISITION — Push to Demo Tracker (admin only)
  if(deal.pipeline==='Acquisition' && isStaff()){
    const demoPushed = deal.pushedToDemoTracker;
    h+=`<div style="margin:0 0 8px 0">
      <button id="push-demo-btn" class="btn ${demoPushed?'btn-ghost':'btn-primary'}" style="width:100%;justify-content:center;gap:6px;font-size:13px;display:flex"
        onclick="${demoPushed?'':'pushToDemoTracker(\''+deal.id+'\')'}" ${demoPushed?'disabled':''}>
        ${demoPushed?'<span style="color:#059669">✓ Pushed to Demo Tracker</span>':svgIcon('upload',14)+' Push to Demo Tracker'}
      </button>
    </div>`;
  }

  p.acquisition=h; h='';

  // JustCall Dialer — inline buttons added under phone fields above

  // Location Map — show for ANY deal with an address, regardless of pipeline or matched client
  {
    const saResult = serviceAreaResults[deal.id] || {};
    const _mc = findClientForDeal(deal);
    const polyMatch = _mc ? findPolygonForClient(_mc.name) : null;
    const _addr = str(deal.address || deal.location || '').trim();
    const cachedGeo = _addr ? geocodeCache[_addr] : null;
    // Use serviceAreaResults OR fall back to geocodeCache directly
    const mapLat = saResult.lat || (cachedGeo ? cachedGeo.lat : null);
    const mapLng = saResult.lng || (cachedGeo ? cachedGeo.lng : null);
    const hasGeo = mapLat && mapLng;
    const hasAddr = _addr.length > 0;
    const hasResult = saResult.inArea !== undefined && hasGeo;

    // Status banner (only for client pipeline with polygon)
    if(hasResult && _mc){
      const bannerClass = saResult.inArea ? 'sa-in-banner' : 'sa-out-banner';
      h += `<div class="sa-result-banner ${bannerClass}" id="sa-banner-${esc(deal.id)}">${serviceAreaBannerHtml(_mc.name, saResult.inArea)}</div>`;
    }

    // Always show a map on every deal modal
    {
      const mapId = 'sa-map-' + deal.id;
      h += `<div class="sa-map-container">
        <div id="${mapId}" style="min-height:220px"></div>
        ${(_mc || hasGeo) ? `<button class="sa-enlarge-btn" onclick="event.stopPropagation();openEnlargedMap(${jsArg(deal.id)},${jsArg(_mc ? _mc.name : '')})" title="Enlarge map">
          ⛶ Enlarge
        </button>` : ''}
      </div>`;

      // Auto-geocode if address exists but not yet geocoded
      const needsGeocode = hasAddr && !cachedGeo;
      if(needsGeocode){
        const _did = deal.id;
        setTimeout(() => geocodeAndCheckDeal(_did), 100);
      }

      // Render map — if geocoding is pending, only pass polygon/client (no fake lat/lng)
      // so the map centers on the polygon instead of flashing at US center first
      {
        const renderLat = hasGeo ? mapLat : null;
        const renderLng = hasGeo ? mapLng : null;
        const renderZoom = hasGeo ? undefined : undefined;
        setTimeout(() => renderServiceAreaMap(mapId, deal.id, {
          clientName: _mc ? _mc.name : '',
          polygonKey: polyMatch ? polyMatch.key : undefined,
          lat: renderLat, lng: renderLng,
          inArea: saResult.inArea,
          defaultZoom: renderZoom
        }), 200);
      }
    }
  }

  p.map=h; h='';

  // Lead Timeline
  {
    const events=[];
    if(deal.createdDate) events.push({date:deal.createdDate,label:'Lead created',icon:'📥'});
    if(deal.forwardedAt) events.push({date:deal.forwardedAt,label:'Forwarded to client',icon:'📧'});
    if(deal.bookedDate) events.push({date:deal.bookedDate+'T'+(deal.bookedTime||'00:00'),label:'Meeting scheduled',icon:'📅'});
    if(deal.pushedToTracker) events.push({date:deal.pushedToTracker,label:'Pushed to Lead Tracker',icon:'📤'});
    if(deal.pushedToClientSheet) events.push({date:deal.pushedToClientSheet,label:'Pushed to Client Sheet',icon:'📄'});
    if(deal.pushedToGhl) events.push({date:deal.pushedToGhl,label:'Pushed to GHL',icon:'🔗'});
    if(deal.lastUpdated && deal.lastUpdated !== deal.createdDate) events.push({date:deal.lastUpdated,label:'Last updated',icon:'✏️'});
    events.sort((a,b)=>new Date(a.date)-new Date(b.date));
    if(events.length){
      h+=`<details style="margin:0 0 12px 0;border:1px solid var(--border);border-radius:8px;background:#fafafa">
        <summary style="padding:8px 12px;font-size:12px;font-weight:700;color:var(--text);cursor:pointer;list-style:none;display:flex;align-items:center;gap:6px">
          <span style="font-size:10px">▶</span> ${svgIcon('list',14)} Lead Timeline (${events.length})
        </summary>
        <div style="padding:0 12px 10px;border-left:2px solid #d1d5db;margin-left:22px">
          ${events.map(e=>`<div style="padding:4px 0 4px 10px;font-size:11px;color:#374151;position:relative">
            <span style="position:absolute;left:-7px;top:6px;width:8px;height:8px;background:#d1d5db;border-radius:50%;border:2px solid #fafafa"></span>
            <span>${e.icon} ${esc(e.label)}</span>
            <span style="color:#9ca3af;margin-left:6px">${fmtTimestamp(e.date)}</span>
          </div>`).join('')}
        </div>
      </details>`;
    }
  }

  p.leadTimeline=h; h='';

  h+=`<div id="activities-container"><div class="activities-section">
    <div class="activities-header">
      <h4>Activities</h4>
      <button class="sop-btn ${state.showSop?'active':''}" onclick="state.showSop=!state.showSop;if(!state.showSop)state.sopSeq=null;refreshModal()">${svgIcon('clipboard',14)} Sequences</button>
    </div>`;

  if(state.showSop){
    const isClient = deal.pipeline === 'Client';
    const seq=state.sopSeq||'follow-up';
    const sopDays=(state.sopSeq==='reactivation')?REACTIVATION_DAYS:getSopDays(deal);
    const tabStyle=(id)=>seq===id?'background:#059669;color:#fff;border-color:#059669':'';
    h+=`<div class="sop-grid">
      <div style="display:flex;gap:6px;margin-bottom:10px;width:100%">
        <button class="sop-day-btn" style="flex:1;${tabStyle('follow-up')}" onclick="state.sopSeq='follow-up';refreshModal()">Follow-Up</button>
        ${isClient?'':`<button class="sop-day-btn" style="flex:1;${tabStyle('pre-call')}" onclick="state.sopSeq='pre-call';refreshModal()">Pre-Call Nurture</button>
        <button class="sop-day-btn" style="flex:1;${tabStyle('no-show')}" onclick="state.sopSeq='no-show';refreshModal()">No Show</button>
        <button class="sop-day-btn" style="flex:1;${tabStyle('reactivation')}" onclick="state.sopSeq='reactivation';refreshModal()">Reactivation</button>`}
      </div>
      ${(seq==='follow-up'||(!isClient&&seq==='reactivation'))?`
        <div style="width:100%;margin-bottom:8px;display:flex;align-items:center;gap:8px">
          <label style="font-size:11px;font-weight:600;color:#6b7280">Date:</label>
          <input type="date" id="sop-target-date" value="${TODAY()}" style="padding:4px 8px;border:1px solid #a7f3d0;border-radius:6px;font-size:12px;font-family:inherit">
        </div>
        ${Object.entries(sopDays).map(([day,acts])=>`
        <button class="sop-day-btn" onclick="doAssignSequenceWithDate('${deal.id}','${day}','${seq}')">${day} <span style="font-weight:400;color:#6ee7b7">(${acts.length})</span></button>`).join("")}`:''}
      ${!isClient&&seq==='pre-call'?`
        ${deal.bookedDate&&/^\d{4}-\d{2}-\d{2}$/.test(deal.bookedDate)?`
        <button class="sop-day-btn" style="background:#2563eb;color:#fff;border-color:#2563eb;width:100%" onclick="generateAppointmentSequence(state.deals.find(d=>d.id===${jsArg(deal.id)}));state.showSop=false;refreshModal()">
          ${svgIcon('calendar',12,'#fff')} Generate Pre-Call Sequence
          <span style="font-weight:400;color:#bfdbfe">(${(()=>{const dd=Math.round((new Date(deal.bookedDate+'T00:00:00')-new Date(TODAY()+'T00:00:00'))/(1000*60*60*24));return dd+'d out'})()})</span>
        </button>`:`<div style="font-size:12px;color:#6b7280;padding:8px 0">Set a booked date on this deal first.</div>`}`:''}
      ${!isClient&&seq==='no-show'?`
        <button class="sop-day-btn" style="background:#ef4444;color:#fff;border-color:#ef4444;width:100%" onclick="assignNoShowSequence(state.deals.find(d=>d.id===${jsArg(deal.id)}));state.showSop=false;refreshModal()">
          ${svgIcon('send',12,'#fff')} Start No Show Sequence
          <span style="font-weight:400;color:#fecaca">(3 emails over 5 days)</span>
        </button>`:''}</div>`;
  }

  h+=`<div class="add-act-row">
    <select id="new-act-type">${ACTIVITY_TYPES.map(t=>`<option value="${t}">${ACTIVITY_ICONS[t]||""} ${t}</option>`).join("")}</select>
    <input id="new-act-subject" placeholder="Subject" style="flex:1">
    <input id="new-act-date" type="date" value="${TODAY()}">
    <button class="btn btn-primary" onclick="doAddActivity('${deal.id}')">+ Add</button>
  </div>`;

  // Pending
  for(const a of pending){
    const dd=(a.dueDate||'').slice(0,10);
    const today=getToday();
    const nowDate=new Date();
    let overdue=dd&&dd<today;
    const dueToday=dd===today;
    // Time-based overdue: if due today and has a scheduledTime, mark overdue if past that time
    let timeOverdue=false;
    if(dueToday && a.scheduledTime){
      const [h24,m24]=(a.scheduledTime||'').split(':').map(Number);
      if(!isNaN(h24) && (nowDate.getHours()>h24 || (nowDate.getHours()===h24 && nowDate.getMinutes()>=m24))){
        timeOverdue=true;
        overdue=true;
      }
    }
    const cls=overdue?'overdue':dueToday?'today':'future';
    const timeLabel=a.scheduledTime?fmtTime12(a.scheduledTime):'';
    const createdStr=a.createdDate?'<span style="font-size:9px;color:#b0b0b0;margin-left:4px" title="Created '+fmtTimestamp(a.createdDate)+'">'+fmtTimestamp(a.createdDate)+'</span>':'';
    h+=`<div class="act-item ${cls} ${actTypeClass(a.type)}">
      <input type="checkbox" onchange="toggleActivity('${a.id}')">
      <span style="font-size:13px">${ACTIVITY_ICONS[a.type]||"✓"}</span>
      <span class="act-subject">${esc(a.subject||a.type)}${timeLabel?'<span style="font-size:10px;color:'+(timeOverdue?'#ef4444':overdue?'#ef4444':'#6b7280')+';margin-left:4px;font-weight:600">by '+timeLabel+'</span>':''}</span>
      ${a.dayLabel?`<span class="act-day-label">${esc(a.dayLabel)}</span>`:''}
      ${a.dueDate?`<input type="date" class="act-date" value="${dd}" title="Change the due date" style="font-size:10px;color:${overdue?'#ef4444':dueToday?'#059669':'#9ca3af'};background:none;border:none;cursor:pointer;padding:0;width:90px" onclick="this.showPicker&&this.showPicker()" onchange="updateActivityDate('${a.id}',this.value)">`:''}
      ${a.dueDate&&hasCompanyGoogle()?`<button onclick="pushActivityToGoogleTask('${a.id}')" title="Remind me — adds this to my Google Tasks" style="background:none;border:none;cursor:pointer;padding:0 4px;color:#6b7280;display:inline-flex;align-items:center">${svgIcon('bell',12)}</button>`:''}
      <button class="act-delete" onclick="deleteActivity('${a.id}')">×</button>
    </div>
    ${createdStr?'<div style="padding-left:28px;margin-top:-4px;margin-bottom:4px">'+createdStr+'</div>':''}`;
  }

  // Completed
  if(completed.length){
    h+=`<details style="margin-top:8px"><summary class="completed-toggle">Completed (${completed.length})</summary>`;
    for(const a of completed){
      const completedStr=a.completedAt?'<span style="font-size:9px;color:#22c55e;margin-left:6px">✓ '+fmtTimestamp(a.completedAt)+'</span>':'';
      h+=`<div class="completed-item ${actTypeClass(a.type)}">
        <input type="checkbox" checked onchange="toggleActivity('${a.id}')">
        <span style="font-size:13px">${ACTIVITY_ICONS[a.type]||"✓"}</span>
        <span class="act-subject">${esc(a.subject||a.type)}${completedStr}</span>
      </div>`;
    }
    h+=`</details>`;
  }

  if(!pending.length&&!completed.length) h+=`<div class="no-activities">No activities yet</div>`;

  h+=`</div></div>`;
  p.activities=h;

  h=`</div>`;   // closes .modal-body
  h+=`
    <div class="modal-footer">
      <div style="display:flex;gap:8px;align-items:center">
        ${isStaff()&&!deal._archived?`<button class="btn btn-danger" onclick="showArchiveReasonPicker('${deal.id}')">Archive</button>`:''}
        <button class="btn" style="background:#eff6ff;color:#2563eb;border:1px solid #bfdbfe;font-size:12px" onclick="markDealUnread('${deal.id}')" title="Mark as unread so the blue highlight comes back">${svgIcon('mail',12,'#2563eb')} Mark Unread</button>
      </div>
      <div style="display:flex;gap:8px">
        <button class="btn" style="background:#f9fafb;color:#6b7280;border:1px solid #e5e7eb" onclick="closeDealModal()">Close</button>
        <button class="btn btn-primary" onclick="doSaveDeal('${deal.id}')">Save</button>
      </div>
    </div></div></div>`;
  p.footer=h;
  return isColdCallCard(deal) ? coldCallCardLayout(p) : standardCardLayout(p);
}

// Cold-call card, cold-call lead: campaign_name is the JustCall Sales Dialer list the lead was dialed from.
// Plain text: the campaign id is on cold_calls, but JustCall's address for a campaign is not known to the
// CRM (the API returns id + name only), so there is nothing to link to yet.
function renderJustCallSource(deal){
  if(!deal.campaignName) return '';
  return `<div class="sl-info">
      <div class="sl-info-title">JustCall Source</div>
      <div>Campaign: ${esc(deal.campaignName)}</div>
      ${deal.leadCategory?`<div>Category: ${esc(deal.leadCategory)}</div>`:''}
    </div>`;
}

// Every card except the cold-call one. Order unchanged since before the sections were named.
function standardCardLayout(p){
  return p.head+p.valueField+p.clientRef+p.contacts+p.pipelineStage+p.owners+p.linkedin+p.notes+p.timeline+p.passoff+p.callHistory+p.meeting+p.sourceTop+p.sourceBox+p.source
    +p.clientContact+p.actionsTop+p.actions+p.acquisition+p.map+p.leadTimeline+p.activities+p.footer;
}

// A card opened from the Cold Calling tab (Aidan, 2026-12-02). Against the standard card:
//   - no Properties / Call sheet buttons and no Client Info & Warm Call Sheet + contact chips:
//     that is client reference, it lives in the client panel behind the column header
//   - Activities sits right under the Timeline
//   - the pass-off box sits right above the booking box
//   - no bottom "Lead Timeline": its entries are in the Timeline at the top (deal-timeline.js)
//   - no "Meeting Date & Time" row: the booking box sets the meeting. Kept only when the card has no
//     booking box (no client matched), or there would be no way to set a time at all
//     The row also held the At Your Convenience button, so a Calendly client's cold-call card had no way to
//     mark one and the client sheet push refused the lead (Aidan, 2026-12-16): the Calendly box carries it now
//   - a cold-call lead (lead_source 'cold_call') shows its JustCall campaign, not a Smartlead box
//   - no Deal Value field (the stored value is untouched); LinkedIn is a labelled field in that grid slot
//   - Pipeline and Stage are the last thing in the card body
//   - Notes sits right below Gmail history, just above the pass-off (Lars, 2026-12-03), not under the owner fields
function coldCallCardLayout(p){
  return p.head+p.linkedinField+p.contacts+p.owners+p.timeline+`<div style="margin-bottom:16px">`+p.activities+`</div>`+p.callHistory+(p.bookingBox?'':p.meeting)
    +p.sourceTop+(p.coldCallLead?p.justCallSource:p.sourceBox)+p.source+p.notes
    +p.actionsTop+p.passoff+p.actions+p.acquisition+p.map+`<div class="form-grid">`+p.pipelineStage+`</div>`+p.footer;
}

export function renderNewDealModal(stages){
  const defVal=state.pipeline==="acquisition"?1057:0;
  const fields = ["company:Company","contact:Contact Name","email:Email","phone:Phone","website:Website"];
  return`<div class="modal-overlay" onmousedown="this._mdownTarget=event.target" onclick="if(event.target===this&&this._mdownTarget===this){state.showNew=false;render()}">
    <div class="modal" style="width:440px" onclick="event.stopPropagation()">
      <div class="modal-header"><h3>New Deal</h3><button class="modal-close" onclick="state.showNew=false;render()">×</button></div>
      <div class="modal-body">
        <div class="form-grid">
          ${fields.map(f=>{
            const[k,label]=f.split(":");
            return`<div class="form-group"><label>${label}</label><input id="new-${k}"></div>`;
          }).join("")}
          ${isAdmin()?`<div class="form-group"><label>Deal Value ($)</label><input id="new-value" type="number" value="${defVal}"></div>`:''}
          ${isSdr()?`<select id="new-leadSource" style="display:none"><option value="cold_call" selected>Cold call</option></select>`
            // An SDR can only hold cold-call cards (RLS): any other channel failed the insert and left a ghost card.
          :state.pipeline!=="client"?`<div class="form-group form-span2">
            <label>Channel — where did this lead come from? *</label>
            <select id="new-leadSource">
              <option value="">Pick one</option>
              <option value="smartlead">Email (cold email reply)</option>
              <option value="aimfox">LinkedIn</option>
              <option value="sms">SMS</option>
              <option value="cold_call">Cold call</option>
              <option value="aeo">AEO/GEO (AI search / website)</option>
              <option value="referral">Referral</option>
              <option value="reactivation">Reactivation (former client)</option>
              <option value="other">Other / inbound</option>
            </select>
            <div style="font-size:10px;color:#9ca3af;margin-top:3px">The sales pipeline counts a hand-made card under this channel once you work it. Without one it is invisible to the funnel.</div>
          </div>`:''}
          <div class="form-group form-span2">
            <label>Stage</label>
            <select id="new-stage">${stages.map(s=>`<option value="${esc(s.id)}">${esc(s.label)}</option>`).join("")}</select>
          </div>
        </div>
      </div>
      <div class="modal-footer" style="justify-content:flex-end">
        <button class="btn" style="background:#f9fafb;color:#6b7280;border:1px solid #e5e7eb" onclick="state.showNew=false;render()">Cancel</button>
        <button class="btn btn-primary" onclick="doCreateDeal()">Create Deal</button>
      </div>
    </div></div>`;
}

export function renderAddClientModal(){
  const fS=`width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid #e5e7eb;border-radius:6px;font-size:12px;font-family:var(--font);outline:none;margin-top:3px`;
  const lS=`font-size:10px;font-weight:600;color:#6b7280;text-transform:uppercase;letter-spacing:.5px;display:block;margin-top:10px`;
  return`<div class="modal-overlay" onmousedown="this._mdownTarget=event.target" onclick="if(event.target===this&&this._mdownTarget===this){state.showAddClient=false;render()}">
    <div class="modal" style="width:420px;max-height:90vh;overflow-y:auto" onclick="event.stopPropagation()">
      <div style="padding:20px">
        <h3 style="margin:0 0 4px;font-size:16px;font-weight:800">Add Client</h3>
        <p style="font-size:11px;color:#9ca3af;margin:0 0 16px">All fields except name can be updated later in Settings → Clients.</p>

        <label style="${lS}">Client Name *</label>
        <input id="new-client-name" placeholder="e.g. Lightning Lawn Care" style="${fS}"
          onkeydown="if(event.key==='Enter'){doAddClient()}">

        <label style="${lS}">Campaign Keywords</label>
        <input id="new-client-keywords" placeholder="keyword1, keyword2 (matches Smartlead campaign name)" style="${fS}">

        <label style="${lS}">Contact First Name</label>
        <input id="new-client-firstname" placeholder="e.g. Joel" style="${fS};width:160px">

        <label style="${lS}">Notification Email(s)</label>
        <input id="new-client-email" placeholder="owner@company.com, manager@company.com" style="${fS}">

        <label style="${lS}">Calendly URL</label>
        <input id="new-client-calendly" placeholder="https://calendly.com/..." style="${fS}">

        <label style="${lS}">Service Area Map URL</label>
        <input id="new-client-mapurl" placeholder="https://workiz.com/... or any map link" style="${fS}">
        <p style="font-size:10px;color:#9ca3af;margin:3px 0 0">Lead addresses will be pre-filled in the search when you click Check Service Area.</p>

        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
          <button class="btn" style="background:#f9fafb;color:#6b7280;border:1px solid #e5e7eb" onclick="state.showAddClient=false;render()">Cancel</button>
          <button class="btn btn-primary" onclick="doAddClient()">Add Client</button>
        </div>
      </div>
    </div></div>`;
}

window.renderDealModal = renderDealModal;
window.renderNewDealModal = renderNewDealModal;
window.renderAddClientModal = renderAddClientModal;
// Expose globals needed by inline onclick handlers in render HTML
// Deferred to avoid circular import TDZ errors
setTimeout(() => {
  window.state = state;
  window.render = render;
  window.refreshModal = refreshModal;
  window.generateAppointmentSequence = generateAppointmentSequence;
  window.assignNoShowSequence = assignNoShowSequence;
}, 0);

// Additional functions called from inline HTML
export function confirmScheduleAndCopy(){
  const dealId=window._schedDealId;
  const deal=state.deals.find(d=>d.id===dealId);
  if(!deal) return;
  const dateVal=document.getElementById('sched-date')?.value||'';
  const timeVal=document.getElementById('sched-time')?.value||'';
  const before={bookedDate:deal.bookedDate,bookedTime:deal.bookedTime};
  deal.bookedDate=dateVal;
  deal.bookedTime=timeVal;
  const dateEl=document.getElementById('deal-bookedDate');
  const timeEl=document.getElementById('deal-bookedTime');
  if(dateEl) dateEl.value=dateVal;
  if(timeEl) timeEl.value=timeVal;
  pendingWrites.value++;
  sbUpdateDeal(dealId, camelToSnake({bookedDate:dateVal,bookedTime:timeVal})).catch(restoreDealOnFail(dealId, before)).finally(()=>{pendingWrites.value--;});
  if(window.fillPassoffAppointment) window.fillPassoffAppointment(dealId, deal);
  const client=findClientForDeal(deal);
  if(client && dateVal){
    import('./calendly.js?v=20270101205556').then(mod=>{
      const apptAddr=(deal.address||deal.location||'').trim();
      mod.saveAppointment(client.name, deal.company||deal.contact||'Unknown', dateVal, timeVal, '', apptAddr, deal.id); // deal_id: rebook replaces, archive clears (round 2, T)
    });
  }
  document.getElementById('schedule-prompt-overlay')?.remove();
  if(window._schedOnDone) window._schedOnDone();
}

export function skipScheduleAndCopy(){
  document.getElementById('schedule-prompt-overlay')?.remove();
  if(window._schedOnDone) window._schedOnDone();
}

window.confirmScheduleAndCopy = confirmScheduleAndCopy;
window.skipScheduleAndCopy = skipScheduleAndCopy;

// ─── Auto Follow-Up (SmartLead Subsequence) ───
async function startAutoFollowUp(dealId){
  const deal = state.deals.find(d => d.id === dealId);
  if(!deal){ console.error('[Subseq] Deal not found:', dealId); return; }
  if(!deal.email){ alert('Cannot start auto follow-up — deal has no email address.'); return; }
  if(!deal.slLeadId || !deal.slCampaignId){ alert('Cannot start auto follow-up — missing SmartLead campaign data.'); return; }
  if(!confirm('Start automated email follow-up sequence for this lead?\n\nSmartLead will send follow-up emails automatically until they reply.')) return;

  const btn = document.querySelector('.sl-subseq-btn');
  if(btn){ btn.innerHTML = '<span style="display:inline-flex;align-items:center;gap:6px"><svg width="14" height="14" viewBox="0 0 24 24" style="animation:spin 1s linear infinite"><style>@keyframes spin{to{transform:rotate(360deg)}}</style><circle cx="12" cy="12" r="10" stroke="#fff" stroke-width="3" fill="none" stroke-dasharray="31.4 31.4" stroke-linecap="round"/></svg> Starting\u2026</span>'; btn.disabled = true; }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  try {
    console.log('[Subseq] Calling edge function...', { leadId:deal.slLeadId, campaignId:deal.slCampaignId, email:deal.email });
    const url = `${SUPABASE_URL}/functions/v1/smartlead-subsequence`;
    const resp = await authedFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${SUPABASE_ANON_KEY}` },
      body: JSON.stringify({ action:'start-subsequence', leadId:deal.slLeadId, campaignId:deal.slCampaignId, dealId:deal.id, email:deal.email }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const result = await resp.json();
    console.log('[Subseq] Response:', resp.status, result);

    if(resp.ok && result.status === 'ok'){
      deal.leadCategory = 'HT Subsequence FU';
      deal.autoFollowupStartedAt = new Date().toISOString();
      refreshModal(true);
      if(result.alreadyActive) console.log('[Subseq] Lead was already in subsequence — marked active');
    } else {
      throw new Error(result.error || `SmartLead returned ${resp.status}`);
    }
  } catch(e){
    clearTimeout(timeout);
    const msg = e.name === 'AbortError' ? 'Request timed out (25s). The lead lookup may be slow — try again.' : e.message;
    console.error('[Subseq] Error:', e);
    alert('Failed to start auto follow-up: ' + msg);
    if(btn){ btn.innerHTML = '\u26A0 Retry Follow-Up'; btn.disabled = false; }
  }
}
window.startAutoFollowUp = startAutoFollowUp;


window.bookAvailabilitySlot = function(dealId, ayc) {
  const dateEl = document.getElementById('avail-book-date');
  const timeEl = document.getElementById('avail-book-time');
  const errEl = document.getElementById('avail-book-error');
  if (!dateEl || !timeEl) return;
  const dateVal = dateEl.value;
  const timeVal = timeEl.value;
  if (!dateVal || (!ayc && !timeVal)) {
    errEl.textContent = ayc ? 'Select a date.' : 'Select both a date and time.';
    errEl.style.display = '';
    return;
  }
  const deal = state.deals.find(d => String(d.id) === String(dealId));
  if (!deal) return;
  const client = findClientForDeal(deal);
  if (!client) return;
  const hasRules = !!(client.availabilityRules && client.availabilityRules.windows && client.availabilityRules.windows.length);
  const d = new Date(dateVal + 'T00:00:00');
  if (hasRules && client.availabilityRules.minNoticeDays) {
    const minDate = new Date(); minDate.setDate(minDate.getDate() + client.availabilityRules.minNoticeDays); minDate.setHours(0,0,0,0);
    if (d < minDate) { errEl.textContent = 'Booking requires at least ' + client.availabilityRules.minNoticeDays + ' day(s) notice.'; errEl.style.display = ''; return; }
  }
  const dayNames = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
  const dayName = dayNames[d.getDay()];
  const windows = hasRules ? client.availabilityRules.windows.filter(w => w.day === dayName) : [];
  if (hasRules && windows.length === 0) {
    const availDays = [...new Set(client.availabilityRules.windows.map(w => w.day))];
    const dayLabel = {monday:'Mon',tuesday:'Tue',wednesday:'Wed',thursday:'Thu',friday:'Fri',saturday:'Sat',sunday:'Sun'};
    errEl.textContent = 'No availability on ' + (dayLabel[dayName]||dayName) + '. Available: ' + availDays.map(d=>dayLabel[d]||d).join(', ');
    errEl.style.display = '';
    return;
  }
  if (hasRules && !ayc) {
    const inWindow = windows.some(w => w.slots ? w.slots.includes(timeVal.slice(0,5)) : (timeVal >= w.start && timeVal < w.end));
    if (!inWindow) {
      const fmt12 = t => { const [h,m]=t.split(':'); const hr=parseInt(h); return (hr>12?hr-12:hr||12)+':'+m+(hr>=12?' PM':' AM'); };
      const slots = windows.map(w => w.slots ? w.slots.map(fmt12).join(', ') : fmt12(w.start) + ' – ' + fmt12(w.end)).join(' or ');
      errEl.textContent = 'Time is outside availability. Valid times: ' + slots;
      errEl.style.display = '';
      return;
    }
  }
  errEl.style.display = 'none';
  // Mirror the booking into appointments (client column + Upcoming Appointments read these);
  // on a rebook, drop this lead's row for the old slot first
  const leadName = deal.company || deal.contact || 'Unknown';
  if (deal.bookedDate) {
    const old = (state.appointments || []).find(a => a.clientName === client.name && a.leadName === leadName
      && a.apptDate === deal.bookedDate && (a.apptTime || '') === (deal.bookedTime || ''));
    if (old) window.removeAppointment(old.id);
  }
  window.saveAppointment(client.name, leadName, dateVal, ayc ? '' : timeVal, ayc ? 'Booked in CRM — time of their convenience' : 'Booked in CRM', (deal.location || deal.address || '').trim(), deal.id);
  const before = { bookedDate: deal.bookedDate, bookedTime: deal.bookedTime, bookedFor: deal.bookedFor };
  deal.bookedDate = dateVal;
  deal.bookedTime = ayc ? '' : timeVal;
  const upd = { bookedDate: dateVal, bookedTime: deal.bookedTime };
  if (ayc) { deal.bookedFor = 'AYC'; upd.bookedFor = 'AYC'; }
  else if (deal.bookedFor === 'AYC') { deal.bookedFor = ''; upd.bookedFor = ''; }
  pendingWrites.value++;
  sbUpdateDeal(deal.id, camelToSnake(upd))
    .catch(restoreDealOnFail(deal.id, before))
    .finally(() => { pendingWrites.value--; });
  if (state.selectedDeal && String(state.selectedDeal.id) === String(dealId)) {
    state.selectedDeal = deal;
    refreshModal();
  }
  if (window.fillPassoffAppointment) window.fillPassoffAppointment(deal.id, deal);
  render();
};

window.pushToClientSheet = async function(dealId) {
  const btn = document.getElementById('push-client-sheet-btn');
  if (!btn || btn.disabled) return;

  const deal = state.deals.find(d => String(d.id) === String(dealId));
  // push-to-client-sheet now writes once per deal and answers alreadyPushed on a repeat; a confirmed
  // "Push again" has to say force:true or nothing is written (Tim, 2026-11-12).
  let force = false;
  if (deal && deal.pushedToClientSheet) {
    if (!confirm('This deal was already pushed to the client sheet. Push again?')) return;
    force = true;
  }

  const origText = btn.innerHTML;
  btn.innerHTML = '<span style="width:14px;height:14px;border:2px solid #ccc;border-top-color:#333;border-radius:50%;animation:spin .6s linear infinite;display:inline-block"></span> Pushing...';
  btn.disabled = true;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    const result = await invokeEdgeFunction('push-to-client-sheet', force ? { dealId, force: true } : { dealId }, ctrl.signal);
    clearTimeout(timer);
    if (!result || result.error || result.ok === false) throw new Error((result && result.error) || 'No response from server');
    if (result.alreadyPushed) {
      btn.innerHTML = origText; btn.disabled = false;
      const { showToast: t0 } = await import('./api.js?v=20270101205556');
      t0('Already on ' + (result.client || 'the client') + "'s sheet, nothing added", 'info');
      return;
    }

    if (deal) {
      deal.pushedToClientSheet = new Date().toISOString();
      if (state.selectedDeal && String(state.selectedDeal.id) === String(dealId)) {
        state.selectedDeal = deal;
      }
    }
    btn.innerHTML = svgIcon('check',14)+' Pushed to Client Sheet';
    btn.className = 'btn btn-ghost';
    btn.style.cssText = 'width:100%;justify-content:center;gap:6px;font-size:13px';
    const { showToast: toast } = await import('./api.js?v=20270101205556');
    toast('Pushed to ' + (result.client || 'client') + "'s sheet", 'success');
    // The row is on the sheet but something after it failed (e.g. the pass_offs record): say so (T's NEEDS, 2026-11-13).
    if (result.warning) toast('Pushed, but: ' + result.warning, 'error');
    setTimeout(() => refreshModal(true), 800);
  } catch (e) {
    const msg = e.name === 'AbortError' ? 'Request timed out' : (e.message || 'Unknown error');
    btn.innerHTML = origText;
    btn.disabled = false;
    const { showToast: toast2 } = await import('./api.js?v=20270101205556');
    toast2('Push failed: ' + msg, 'error');
    alert('Client sheet push failed: ' + msg);
  }
};

window.pushToGhl = async function(dealId) {
  const btn = document.getElementById('push-ghl-btn');
  if (!btn || btn.disabled) return;

  const deal = state.deals.find(d => String(d.id) === String(dealId));
  if (deal && deal.pushedToGhl) {
    if (!confirm('This deal was already pushed to GHL. Push again? (The contact, opportunity and appointment will be updated, not duplicated)')) return;
  }

  const origText = btn.innerHTML;
  btn.innerHTML = '<span style="width:14px;height:14px;border:2px solid #ccc;border-top-color:#333;border-radius:50%;animation:spin .6s linear infinite;display:inline-block"></span> Pushing...';
  btn.disabled = true;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    await invokeEdgeFunction('push-to-ghl', { dealId }, ctrl.signal);
    clearTimeout(timer);
    const d = state.deals.find(dd => String(dd.id) === String(dealId));
    if (d) {
      d.pushedToGhl = new Date().toISOString();
      pendingDealFields[dealId] = { ...pendingDealFields[dealId], pushedToGhl: d.pushedToGhl };
      // Only needed while a read started before the server's stamp can still land.
      setTimeout(() => { delete pendingDealFields[dealId]?.pushedToGhl; }, 2 * 60000);
    }
    if (state.selectedDeal && String(state.selectedDeal.id) === String(dealId)) {
      state.selectedDeal = d;
    }
    btn.innerHTML = '<span style="color:#059669">✓ Pushed to GHL</span>';
    btn.disabled = true;
    const { showToast: toast } = await import('./api.js?v=20270101205556');
    const client = findClientForDeal(d) || {};
    toast('Pushed to ' + (client.name || 'GHL'), 'success');
    setTimeout(() => refreshModal(true), 800);
  } catch (e) {
    const msg = e.name === 'AbortError' ? 'Request timed out — the push may have still succeeded. Refresh to check.' : (e.message || 'Unknown error');
    alert('GHL push failed: ' + msg);
    btn.innerHTML = origText;
    btn.disabled = false;
  }
};
