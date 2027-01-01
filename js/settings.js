// ═══════════════════════════════════════════════════════════
// SETTINGS — Settings panel, auto-save, apply settings
// ═══════════════════════════════════════════════════════════
import { state, pendingWrites, settingsOpen, setSettingsOpen, settingsTab, setSettingsTab, settingsDraft, setSettingsDraft } from './app.js?v=20270101210635';
import { ACQUISITION_STAGES, NURTURE_STAGES, SOP_DAYS, CLIENT_SOP_DAYS, ACTIVITY_TYPES, ACTIVITY_ICONS, CLIENT_INFO_SHEET_ID, SEQUENCE_TEMPLATES } from './config.js?v=20270101210635';
import { render } from './render.js?v=20270101210635';
import { sbBatchUpdateClients, sbUpdateClient, camelToSnake, supabase, invokeEdgeFunction, showToast, renamedClient } from './api.js?v=20270101210635';
import { renderRoutingRules } from './routing-rules.js?v=20270101210635';
import { renderCcSmsSwitches } from './cc-sms-switches.js?v=20270101210635';
import { esc, jsArg, str, svgIcon } from './utils.js?v=20270101210635';
import { isAdmin, isStaff } from './auth.js?v=20270101210635';
import { lookupClientInfo } from './client-info.js?v=20270101210635';
import { findPolygonForClient } from './maps.js?v=20270101210635';
import { renderDocumentsSection, initDocumentHandlers } from './documents.js?v=20270101210635';
import { DEFAULT_BOOKING_SMS_TEMPLATE } from './booking-sms.js?v=20270101210635';
import { renderRetainerBilling } from './retainer-billing.js?v=20270101210635';
import { renderCalendarShareField } from './calendar-share-setting.js?v=20270101210635';
import { renderGhlKeyField } from './ghl-key-setting.js?v=20270101210635';
import { snapshotRows, diffRows, commitRows, snapshotSettings, diffSettings, commitSettings } from './settings-diff.js?v=20270101210635';
import { renameFieldHtml, renameClientTo, campaignsHtml, moveCampaignTo, releaseName } from './client-rename.js?v=20270101210635';
import { stripeCustomerFieldHtml, saveStripeCustomerId } from './stripe-customer.js?v=20270101210635';
import { renderAutoChargeToggle } from './auto-charge.js?v=20270101210635';
import { showClientEndPicker, clearClientEnd } from './client-end.js?v=20270101210635';
import { setupBadge, setupBanner } from './client-setup-status.js?v=20270101210635';

import { renderCallSheetSettings, renderCallSheetOnboardingFields, callSheetOnboardingUpdates } from './call-sheet.js?v=20270101210635';
import { replaceSetting, replaceText } from './settings-merge.js?v=20270101210635';
import { checked } from './write-safety.js?v=20270101210635';
import { notSaved } from './not-saved.js?v=20270101210635';
import { writeKept } from './kept-data.js?v=20270101210635';
import { renderStaffSettings, loadStaffPanel, redraw, saveStaffEdits, dropStaffEdits } from './staff-settings-panel.js?v=20270101210635';
import { tidyCc } from './staff.js?v=20270101210635';

import { renderUsersSettings, loadUsersIntoPanel } from './settings-users.js?v=20270101210635';
import { renderCampaignAssignSettings, fetchAcquisitionCampaigns } from './settings-campaigns.js?v=20270101210635';
import { renderPipelineConfigSettings, addSettingsStage, addSettingsActivityType, addSopSequence, addSopActivity } from './settings-pipeline.js?v=20270101210635';
import { uploadKml, downloadKml } from './settings-maps.js?v=20270101210635';
export { addSettingsStage, addSettingsActivityType, addSopSequence, addSopActivity, uploadKml, downloadKml };

export function getDefaultSettings(){
  return {
    acquisition_stages: [...ACQUISITION_STAGES],
    nurture_stages: [...NURTURE_STAGES],
    activity_types: ACTIVITY_TYPES.map((t,i)=>({name:typeof t==='string'?t:t.name, icon:(typeof t==='string'?(ACTIVITY_ICONS[t]||'\u2713'):t.icon)||'\u2713', order:i})),
    sop_acquisition: Object.entries(SOP_DAYS).map(([name,acts])=>({name,activities:acts.map(a=>({type:a.type,subject:a.subject}))})),
    sop_client: Object.entries(CLIENT_SOP_DAYS).map(([name,acts])=>({name,activities:acts.map(a=>({type:a.type,subject:a.subject}))})),
  };
}

export function openSettings(defaultTab){
  if(!isStaff()) return;
  if(defaultTab) setSettingsTab(defaultTab);
  else if(isStaff() && !isAdmin()) setSettingsTab('pipeline');
  const draft = getDefaultSettings();
  if(state.savedSettings){
    for(const k of Object.keys(draft)){
      if(state.savedSettings[k]) draft[k] = JSON.parse(JSON.stringify(state.savedSettings[k]));
    }
  }
  if(state.savedSettings?.instructions_template) draft.instructions_template = state.savedSettings.instructions_template;
  if(state.savedSettings?.delivery_template) draft.delivery_template = state.savedSettings.delivery_template;
  if(state.savedSettings?.booking_sms_template) draft.booking_sms_template = state.savedSettings.booking_sms_template;
  if(state.savedSettings?.sequence_templates?.length) draft.sequence_templates = JSON.parse(JSON.stringify(state.savedSettings.sequence_templates));
  else draft.sequence_templates = JSON.parse(JSON.stringify(SEQUENCE_TEMPLATES));
  setSettingsDraft(draft);
  // What was loaded — saves send only the differences (settings-diff.js). (Tim, 2026-11-12)
  _clientSnap = snapshotRows(state.clients.filter(c=>c.id).map(buildClientUpdate));
  _settingsSnap = snapshotSettings(draft);
  _settingsStored = snapshotSettings(Object.fromEntries(Object.keys(draft).map(k=>[k, state.storedSettings?.[k] ?? null])));
  setSettingsOpen(true);
  dropStaffEdits();
  renderSettingsPanel();
  // The Staff tab reads again on every opening, here or on the next click on its tab.
  window._lastSettingsTab = settingsTab;
  if(settingsTab==='staff') loadStaffPanel(redraw);
}

export function closeSettings(){
  setSettingsOpen(false);
  const overlay = document.getElementById('settings-overlay');
  const panel = document.getElementById('settings-panel');
  if(overlay) overlay.classList.remove('open');
  if(panel) panel.classList.remove('open');
  setTimeout(()=>{
    if(overlay) overlay.remove();
    if(panel) panel.remove();
  }, 250);
}

let _autoSaveTimer = null;
let _expandedClientId = null;

window.toggleClientAccordion = function(clientId){
  _expandedClientId = (_expandedClientId === clientId) ? null : clientId;
  const container = document.getElementById('settings-clients-container');
  if(!container) return;
  // Update all cards without full re-render to preserve form state
  container.querySelectorAll('.client-card-accordion').forEach(card => {
    const cid = card.dataset.clientId;
    const body = card.querySelector('.client-body');
    const chevron = card.querySelector('.client-chevron');
    if(cid === _expandedClientId){
      body.style.display = 'block';
      if(chevron) chevron.textContent = '\u25BE';
      if(window.docLoadForClient) window.docLoadForClient(cid);
    } else {
      body.style.display = 'none';
      if(chevron) chevron.textContent = '\u25B8';
    }
  });
};

// Snapshots taken when Settings opens; see saveChangedSettings(). (Tim, 2026-11-12)
let _clientSnap = new Map();
let _settingsSnap = {};
let _settingsStored = {}; // what the database held per key at that moment (null = nothing): a save replaces only that
// A client edited before it was in the snapshot (e.g. it arrived after Settings opened):
// snapshot it as it is right now, before the edit lands.
function ensureClientSnap(c){ if(c && c.id) snapshotRows([buildClientUpdate(c)], _clientSnap, false); }

// Only the client rows / fields and crm_settings keys that changed since load.
// It used to write every column of every client — undoing anyone else's edits
// made since this person opened Settings.
async function saveChangedSettings(){
  for(const c of state.clients) ensureClientSnap(c);
  const clientUpdates = diffRows(state.clients.filter(c=>c.id).map(buildClientUpdate), _clientSnap);
  const settingsChanged = diffSettings(settingsDraft, _settingsSnap);
  const writes = [];
  for(const [key, value] of Object.entries(settingsChanged)) writes.push(saveWholeSetting(key, value));
  if(clientUpdates.length) writes.push(sbBatchUpdateClients(clientUpdates.map(({id, ...f}) => ({id, ...camelToSnake(f)}))).then(()=>commitRows(clientUpdates, _clientSnap)));
  const done = await Promise.all(writes);
  if(done.includes(false)) throw new Error('someone else changed a setting in between'); // said on screen already
}

// A stage list, a call plan or a template is edited as a whole. It is written only while the database still holds what
// this person opened; otherwise theirs is shown and the change has to be made again on top of it.
async function saveWholeSetting(key, value){
  const sent = JSON.parse(JSON.stringify(value));
  let r = await replaceSetting(supabase, key, sent, _settingsStored[key]);
  if(!r.saved && r.value === null) r = await replaceSetting(supabase, key, sent, null); // nothing stored: nobody's change to lose
  _settingsStored[key] = r.value;
  state.storedSettings = { ...(state.storedSettings||{}), [key]: r.value };
  if(r.saved){ commitSettings({[key]: sent}, _settingsSnap); return true; }
  settingsDraft[key] = JSON.parse(JSON.stringify(r.value));
  commitSettings({[key]: r.value}, _settingsSnap);
  applyDraft();
  renderSettingsPanel();
  showToast(`Someone else changed "${key.replace(/_/g,' ')}" while you had Settings open. It now shows theirs: please make your change again.`, 'error');
  return false;
}
// The draft holds only the keys edited here; the other settings in memory stay as they are.
const applyDraft = () => applySettings({ ...(state.savedSettings||{}), ...settingsDraft });

// Extra copy addresses are sent tidied. While the text is wrong the field is left out, so the client's other edits save.
function leadMailCcField(c) {
  const cc = tidyCc(c.leadMailCc);
  return cc.problem ? {} : { leadMailCc: cc.value };
}
const unsentLeadMailCcs = () => state.clients.filter(c => c.id && 'leadMailCc' in c && tidyCc(c.leadMailCc).problem)
  .map(c => `Also copy on lead emails (${c.name})`);

function buildClientUpdate(c) {
  const u = {
    id:c.id,
    notifyEmails:str(c.notifyEmails),
    notifyEmail:str(c.notifyEmails),
    campaignKeywords:str(c.campaignKeywords),
    contactFirstName:str(c.contactFirstName),
    contactLastName:str(c.contactLastName),
    otherContacts:str(c.otherContacts ?? ''), // CC list for the weekly update
    clientPhone:str(c.clientPhone ?? ''),
    calendlyUrl:str(c.calendlyUrl),
    enableForward:str(c.enableForward),
    enableCalendly:str(c.enableCalendly),
    enableAutoForward:str(c.enableAutoForward),
    enableCopyInfo:str(c.enableCopyInfo),
    enableTracker:str(c.enableTracker),
    enablePassoff:str(c.enablePassoff),
    enableCrmLink:str(c.enableCrmLink),
    smsEnabled:str(c.smsEnabled ?? ''),
    checkinConfirmEmail:str(c.checkinConfirmEmail).toUpperCase()!=='FALSE', // default on (checkin-confirm)
    notifyPhone:str(c.notifyPhone ?? ''),
    hasInboxMgmt:str(c.hasInboxMgmt),
    leadCost:str(c.leadCost),
    setupFeeTotal:str(c.setupFeeTotal ?? ''),
    setupFeeDeposit:str(c.setupFeeDeposit ?? ''),
    setupFeeSpreadCount:str(c.setupFeeSpreadCount ?? ''),
    setupFeeLeadsBilled:str(c.setupFeeLeadsBilled ?? ''),
    invoiceEmails:str(c.invoiceEmails ?? ''),
    invoiceContactFirstName:str(c.invoiceContactFirstName ?? '').trim(), // greets invoice emails; blank = Contact First Name
    weeklyUpdateEmails:str(c.weeklyUpdateEmails ?? ''), // TO line of the weekly update
    weeklyUpdateGreeting:str(c.weeklyUpdateGreeting ?? '').trim(), // "Hey ___," on the weekly update; blank = first name / Team rule
    weeklyUpdateGroup:str(c.weeklyUpdateGroup ?? '').trim(), // clients sharing this value get ONE weekly update, stats split per location
    coldCallEmail:str(c.coldCallEmail ?? '').trim(), // inbox the cold-call follow-up to the lead goes from
    paymentTerms:str(c.paymentTerms||'Net 7'),
    autoCharge:str(c.autoCharge).toUpperCase()==='TRUE',
    billingModel:str(c.billingModel||'per_lead'),
    monthlyRetainer:str(c.monthlyRetainer ?? ''),
    retainerCurrency:str(c.retainerCurrency||'usd'),
    launchDate:str(c.launchDate ?? ''),
    agreementType:str(c.agreementType ?? ''), // drives the monthly update's billing wording
    prepaidMonths:str(c.prepaidMonths ?? ''), // months paid up front from launchDate; blank/0 = invoiced monthly
    initialTermLength:str(c.initialTermLength ?? ''), // retainer term signed at onboarding, from launchDate; blank = open-ended
    initialTermUnit:str(c.initialTermUnit ?? ''),
    renewalDay:str(c.renewalDay ?? ''), // month_to_month only: day-of-month they renew, drives the 7/3/1 notices
    clientNotes:str(c.clientNotes ?? ''),
    warmCallNotesText:str(c.warmCallNotesText ?? ''),
    passoffInstructions:str(c.passoffInstructions ?? ''),
    clientStanding:str(c.clientStanding||'neutral'),
    homeBase:str(c.homeBase ?? ''),
    timeZone:str(c.timeZone ?? ''),
    onboardingDocUrl:str(c.onboardingDocUrl ?? ''),
    onboardingParsedAt:c.onboardingParsedAt||null,
    // Only once the column exists (calendar-share-setting.js): an unknown column would fail the whole client save.
    ...('calendarGroup' in c ? { calendarGroup: str(c.calendarGroup).trim() } : {}),
    ...('leadMailCc' in c ? leadMailCcField(c) : {})
  };
  if(c.ghlLocationId) u.ghlLocationId = c.ghlLocationId;
  if(c.ghlPipelineId) u.ghlPipelineId = c.ghlPipelineId;
  if(c.ghlStageId) u.ghlStageId = c.ghlStageId;
  return u;
}

export function debouncedAutoSave(){
  clearTimeout(_autoSaveTimer);
  // Don't auto-save while onboarding modal is open — its fields live in DOM, not state
  if(state.onboardingModal) return;
  const statusEl = document.getElementById('settings-autosave-status');
  if(statusEl) statusEl.textContent = 'Unsaved changes...';
  _autoSaveTimer = setTimeout(async ()=>{
    try{
      applyDraft();
      await saveChangedSettings();
      const s = document.getElementById('settings-autosave-status');
      const unsent = unsentLeadMailCcs();
      if(s) s.textContent = unsent.length ? '\u26A0 Not saved: ' + unsent.join(', ') : '\u2713 Auto-saved';
      setTimeout(()=>{ const s2=document.getElementById('settings-autosave-status'); if(s2 && s2.textContent==='\u2713 Auto-saved') s2.textContent=''; }, 2000);
    }catch(e){
      const s = document.getElementById('settings-autosave-status');
      if(s) s.textContent = '\u26A0 Save failed';
    }
  }, 1500);
}

export function applySettings(s, skipCache){
  if(!s) return;
  state.savedSettings = s;
  if(!skipCache) writeKept('tht_settings',JSON.stringify(s));
  if(s.acquisition_stages){
    ACQUISITION_STAGES.length=0;
    s.acquisition_stages.forEach(st=>ACQUISITION_STAGES.push({id:st.id||st.label,label:st.label,color:st.color}));
  }
  if(s.nurture_stages){
    NURTURE_STAGES.length=0;
    s.nurture_stages.forEach(st=>NURTURE_STAGES.push({id:st.id||st.label,label:st.label,color:st.color}));
  }
  if(s.activity_types){
    ACTIVITY_TYPES.length=0;
    s.activity_types.forEach(t=>{
      ACTIVITY_TYPES.push(t.name);
      ACTIVITY_ICONS[t.name]=t.icon||'\u2713';
    });
  }
  if(s.sop_acquisition && Array.isArray(s.sop_acquisition)){
    const entries = {};
    for(const seq of s.sop_acquisition) entries[seq.name] = seq.activities.map(a=>({type:a.type,subject:a.subject}));
    Object.keys(SOP_DAYS).forEach(k => delete SOP_DAYS[k]);
    Object.assign(SOP_DAYS, entries);
  }
  if(s.sop_client && Array.isArray(s.sop_client)){
    const entries = {};
    for(const seq of s.sop_client) entries[seq.name] = seq.activities.map(a=>({type:a.type,subject:a.subject}));
    Object.keys(CLIENT_SOP_DAYS).forEach(k => delete CLIENT_SOP_DAYS[k]);
    Object.assign(CLIENT_SOP_DAYS, entries);
  }
  if(s.clientCalendlyUrls){
    try{
      const urls=typeof s.clientCalendlyUrls==='string'?JSON.parse(s.clientCalendlyUrls):s.clientCalendlyUrls;
      if(Array.isArray(urls)){
        for(const u of urls){
          const c=state.clients.find(x=>x.name===u.name);
          if(c){ if(u.calendlyUrl) c.calendlyUrl=u.calendlyUrl; if(u.color) c.color=u.color; }
        }
      }
    }catch(e){}
  }
}

// ─── Settings Panel Render ───
export function renderSettingsPanel(){
  const existingPanel = document.getElementById('settings-panel');
  const existingOverlay = document.getElementById('settings-overlay');
  let savedScroll = 0;
  if(existingPanel){
    const body = existingPanel.querySelector('.settings-body');
    if(body) savedScroll = body.scrollTop;
  }
  if(existingOverlay) existingOverlay.remove();
  if(existingPanel) existingPanel.remove();

  const overlay = document.createElement('div');
  overlay.id='settings-overlay';
  overlay.className='settings-overlay';
  overlay.onclick=closeSettings;
  document.body.appendChild(overlay);

  const panel = document.createElement('div');
  panel.id='settings-panel';
  panel.className='settings-panel';
  panel.onclick=e=>e.stopPropagation();

  let h=`<div class="settings-header">
    <h3>${svgIcon('settings',16)} Settings</h3>
    <button class="modal-close" onclick="closeSettings()">\u00D7</button>
  </div>
  <div class="settings-tab-bar">
    ${isStaff()?`<button class="settings-tab ${settingsTab==='pipeline'?'active':''}" onclick="settingsTab='pipeline';refreshSettingsBody()">Pipeline Config</button>
    <button class="settings-tab ${settingsTab==='clients'?'active':''}" onclick="settingsTab='clients';refreshSettingsBody()">Clients</button>`:''}
    ${isAdmin()?`<button class="settings-tab ${settingsTab==='users'?'active':''}" onclick="settingsTab='users';refreshSettingsBody()">Users</button>
    <button class="settings-tab ${settingsTab==='staff'?'active':''}" onclick="settingsTab='staff';refreshSettingsBody()">Staff</button>`:''}
    ${isStaff()?`<button class="settings-tab ${settingsTab==='campaigns'?'active':''}" onclick="settingsTab='campaigns';refreshSettingsBody()">Campaigns</button>
    <button class="settings-tab ${settingsTab==='dialer'?'active':''}" onclick="settingsTab='dialer';refreshSettingsBody()">Dialer</button>`:''}
    ${isStaff()?`<button class="settings-tab ${settingsTab==='ai'?'active':''}" onclick="settingsTab='ai';refreshSettingsBody()">AI</button>`:''}
    <button class="settings-tab ${settingsTab==='templates'?'active':''}" onclick="settingsTab='templates';refreshSettingsBody()">Templates</button>
  </div>
  <div class="settings-body">`;

  if(settingsTab==='pipeline') h+=renderPipelineConfigSettings();
  else if(settingsTab==='clients') h+=renderClientsSettings();
  else if(settingsTab==='users') h+=renderUsersSettings();
  else if(settingsTab==='campaigns'){ h+=renderCampaignAssignSettings(); h+=renderRoutingRules((state.assignableUsers||[]).map(u=>u.name).filter(Boolean)); }
  else if(settingsTab==='dialer'){ h+=renderDialerSettings(); h+=renderCcSmsSwitches(); }
  else if(settingsTab==='ai') h+=renderAISettings();
  else if(settingsTab==='templates') h+=renderTemplatesSettings();
  else if(settingsTab==='staff') h+=renderStaffSettings();

  h+=`</div>
  <div class="settings-footer">
    <button class="btn" style="background:#f9fafb;color:#6b7280;border:1px solid #e5e7eb" onclick="closeSettings()">Cancel</button>
    <button class="btn btn-primary" onclick="saveSettingsToSheet()">Save Settings</button>
    <span id="settings-autosave-status" style="font-size:10px;color:#9ca3af;align-self:center;margin-left:8px"></span>
  </div>`;

  panel.innerHTML=h;
  document.body.appendChild(panel);
  initDocumentHandlers();
  if(savedScroll > 0){
    const body = panel.querySelector('.settings-body');
    if(body) body.scrollTop = savedScroll;
  }
  requestAnimationFrame(()=>{
    overlay.classList.add('open');
    panel.classList.add('open');
  });
  setupSettingsDrag();
}

export function refreshSettingsBody(){
  const panel=document.getElementById('settings-panel');
  if(!panel){ renderSettingsPanel(); return; }
  panel.querySelectorAll('.settings-tab').forEach(btn=>{
    const tab=btn.textContent.trim().toLowerCase();
    const map={'pipeline config':'pipeline','clients':'clients','users':'users','staff':'staff','campaigns':'campaigns','dialer':'dialer','billing':'billing','ai':'ai','templates':'templates'};
    btn.classList.toggle('active', map[tab]===settingsTab);
  });
  const body=panel.querySelector('.settings-body');
  if(!body){ renderSettingsPanel(); return; }
  let h='';
  if(settingsTab==='pipeline') h=renderPipelineConfigSettings();
  else if(settingsTab==='clients') h=renderClientsSettings();
  else if(settingsTab==='users') h=renderUsersSettings();
  else if(settingsTab==='campaigns'){ h=renderCampaignAssignSettings(); h+=renderRoutingRules((state.assignableUsers||[]).map(u=>u.name).filter(Boolean)); }
  else if(settingsTab==='dialer') {
    if (!window._dialerFieldsLoaded) {
      window._dialerFieldsLoaded = true;
      import('./number-health.js?v=20270101210635').then(m => m.loadNumberHealth().then(() => refreshSettingsBody())).catch(() => {});
    }
    h=renderDialerSettings();
    h+=renderCcSmsSwitches();
  }
  else if(settingsTab==='ai') h=renderAISettings();
  else if(settingsTab==='templates') h=renderTemplatesSettings();
  else if(settingsTab==='staff') h=renderStaffSettings();
  // Preserve scroll on in-place refreshes (add/delete/reorder rows, async
  // reloads). Only jump to top when the settings TAB actually changes.
  const _prevScroll = body.scrollTop;
  const _tabChanged = window._lastSettingsTab !== settingsTab;
  window._lastSettingsTab = settingsTab;
  body.innerHTML=h;
  body.scrollTop = _tabChanged ? 0 : _prevScroll;
  setupSettingsDrag();
  if(settingsTab==='users') loadUsersIntoPanel();
  if(settingsTab==='campaigns') fetchAcquisitionCampaigns();
  if(settingsTab==='ai') loadAISettings();
  // Read once when the tab is opened; a redraw after that keeps what was read (and what is being typed).
  if(settingsTab==='staff' && _tabChanged) loadStaffPanel(redraw);
}

window.saveStripeCustomer = async (clientId, btn) => {
  const client = state.clients.find(x => str(x.id) === str(clientId));
  const input = document.getElementById(`stripe-customer-${clientId}`);
  if (!client || !input) return;
  btn.disabled = true;
  try {
    await saveStripeCustomerId({ client, value: input.value, rpc: (fn, args) => supabase.rpc(fn, args), confirm: (q) => window.confirm(q), toast: showToast });
  } finally { btn.disabled = false; }
};

const rpcCall = (fn, args) => supabase.rpc(fn, args);
const clientRow = (id) => state.clients.find(x => str(x.id) === str(id));
// One button at a time; the screen shows the result in every open list.
async function withButton(btn, work){
  btn.disabled = true;
  pendingWrites.value++; // a full sync waits, so it can not bring the old name back half way
  try { if(await work()){ if(settingsOpen) renderSettingsPanel(); render(); } }
  finally { pendingWrites.value--; btn.disabled = false; }
}
window.renameClient = (clientId, btn) => withButton(btn, async () => {
  const client = clientRow(clientId), input = document.getElementById(`client-rename-${clientId}`);
  return !!client && !!input && renameClientTo({ client, value: input.value, rpc: rpcCall, confirm: (q) => window.confirm(q), toast: showToast,
    renamed: (id, name) => renamedClient({ id, name }) });
});
window.releaseFormerName = (clientId, name, btn) => withButton(btn, async () => {
  const client = clientRow(clientId);
  if(!client || !await releaseName({ client, name, rpc: rpcCall, confirm: (q) => window.confirm(q), toast: showToast })) return false;
  client.formerNames = client.formerNames.filter(n => n !== name);
  return true;
});
window.showLinkedCampaigns = async (clientId) => {
  const host = document.getElementById(`client-campaigns-${clientId}`), client = clientRow(clientId);
  if(!host || !client) return;
  const { data, error } = await supabase.from('client_campaigns').select('sl_campaign_id,campaign_name').eq('client_id', client.id).order('campaign_name').limit(1000);
  if(error){ host.textContent = 'Could not load the campaigns: ' + error.message; return; }
  const others = state.clients.filter(c => c !== client && c.status !== 'inactive').sort((a,b) => str(a.name).localeCompare(str(b.name)));
  host.innerHTML = campaignsHtml(data || [], client, others, { esc, jsArg });
};
window.moveCampaign = async (campaignId, fromId, select) => {
  const from = clientRow(fromId), to = clientRow(select.value);
  select.disabled = true;
  try {
    if(from && to && await moveCampaignTo({ campaignId, from, to, rpc: rpcCall, confirm: (q) => window.confirm(q), toast: showToast })){
      from.campaignIds = (from.campaignIds || []).filter(x => x !== campaignId);
      to.campaignIds = [...(to.campaignIds || []), campaignId];
      window.showLinkedCampaigns(fromId);
    }
  } finally { select.disabled = false; select.value = ''; }
};

function renderClientsSettings(){
  let h=`<div style="padding:16px 0">
    <h4 style="font-size:13px;font-weight:700;color:var(--text);margin:0 0 4px">Client Configuration</h4>
    <p style="font-size:11px;color:var(--text-muted);margin:0 0 12px">Set up how each client's leads are handled. Toggle actions on/off and fill in the details.</p>
    <div style="display:flex;gap:8px;margin-bottom:16px">
      <button class="btn btn-ghost" style="font-size:12px;padding:7px 16px;flex:1" onclick="closeSettings();openAddClient()">+ Add Client</button>
    </div>`;

  if(state.clients.length===0){
    h+=`<p style="font-size:12px;color:var(--text-muted);text-align:center;padding:20px">No clients added yet.</p></div>`;
    return h;
  }

  h+=`<div id="settings-clients-container">`;

  const _activeClients = state.clients.filter(c => c.status !== 'inactive');
  const _inactiveClients = state.clients.filter(c => c.status === 'inactive');

  for(const c of _activeClients){
    const isOn=(field)=>str(c[field]).toUpperCase()==='TRUE';
    const isOff=(field)=>str(c[field]).toUpperCase()==='FALSE';
    const toggleCount = ['enableForward','enableCalendly','enableCopyInfo','enableTracker','enableAutoForward','enablePassoff'].filter(f=>isOn(f)).length;
    const isExpanded = _expandedClientId === c.id;
    const standing = str(c.clientStanding).toLowerCase();
    const standingColor = standing==='happy'?'#22c55e':standing==='unhappy'?'#ef4444':'#eab308';
    const standingBg = standing==='happy'?'#f0fdf4':standing==='unhappy'?'#fef2f2':'#fefce8';

    h+=`<div class="client-card-accordion" data-client-id="${esc(c.id)}" style="margin-bottom:8px;background:var(--bg);border:1px solid var(--border);border-radius:10px;overflow:hidden">
      <div class="client-header" onclick="toggleClientAccordion(${jsArg(c.id)})"
        style="display:flex;align-items:center;gap:8px;padding:10px 14px;cursor:pointer;user-select:none;justify-content:space-between">
        <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0">
          <span style="width:10px;height:10px;border-radius:50%;background:${c.color||'#818cf8'};flex-shrink:0"></span>
          <span style="font-size:13px;font-weight:700;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.name)}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
          ${setupBadge(c)}
          <select onclick="event.stopPropagation()" onchange="updateClientField(${jsArg(c.id)},'clientStanding',this.value);debouncedAutoSave()"
            style="padding:3px 6px;border-radius:5px;font-size:10px;font-weight:700;font-family:var(--font);cursor:pointer;border:1px solid ${standingColor};color:${standingColor};background:${standingBg}">
            <option value="happy" ${standing==='happy'?'selected':''}>Happy</option>
            <option value="neutral" ${standing==='neutral'||!standing.trim()?'selected':''}>Neutral</option>
            <option value="unhappy" ${standing==='unhappy'?'selected':''}>Unhappy</option>
          </select>
          <span style="font-size:10px;color:var(--text-muted);white-space:nowrap">${toggleCount} action${toggleCount!==1?'s':''}</span>
          <span class="client-chevron" style="font-size:12px;color:var(--text-muted)">${isExpanded?'\u25BE':'\u25B8'}</span>
        </div>
      </div>
      <div class="client-body" style="display:${isExpanded?'block':'none'};padding:0 14px 14px">

      ${setupBanner(c)}
      ${isAdmin()?renameFieldHtml(c,{esc,jsArg}):''}

      <div style="margin-bottom:10px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Campaign Keywords</label>
        <input type="text" placeholder="keyword1, keyword2 (matches campaign name)" value="${esc(str(c.campaignKeywords))}"
          oninput="updateClientField(${jsArg(c.id)},'campaignKeywords',this.value)"
          style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
      </div>

      <div style="display:flex;gap:8px;margin-bottom:10px">
        <div style="flex:1">
          <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Contact First Name</label>
          <input type="text" placeholder="e.g. Joel" value="${esc(str(c.contactFirstName))}"
            oninput="updateClientField(${jsArg(c.id)},'contactFirstName',this.value)"
            style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
        </div>
        <div style="flex:1">
          <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Contact Last Name</label>
          <input type="text" placeholder="e.g. Smith" value="${esc(str(c.contactLastName))}"
            oninput="updateClientField(${jsArg(c.id)},'contactLastName',this.value)"
            style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px">
        <label style="display:flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-size:12px;background:${isOn('enableForward')?'#eff6ff':'var(--card)'}">
          <input type="checkbox" ${isOn('enableForward')?'checked':''} onchange="toggleClientField(${jsArg(c.id)},'enableForward',this.checked)"> ${svgIcon('mail',12)} Forward Email
        </label>
        <label style="display:flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-size:12px;background:${isOn('enableCalendly')?'#ecfdf5':'var(--card)'}">
          <input type="checkbox" ${isOn('enableCalendly')?'checked':''} onchange="toggleClientField(${jsArg(c.id)},'enableCalendly',this.checked)"> ${svgIcon('calendar',12)} Calendly
        </label>
        <label style="display:flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-size:12px;background:${isOn('enableCopyInfo')?'#f0fdf4':'var(--card)'}">
          <input type="checkbox" ${isOn('enableCopyInfo')?'checked':''} onchange="toggleClientField(${jsArg(c.id)},'enableCopyInfo',this.checked)"> ${svgIcon('clipboard',12)} Copy Info
        </label>
        <label style="display:flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-size:12px;background:${isOn('enableTracker')?'#fefce8':'var(--card)'}">
          <input type="checkbox" ${isOn('enableTracker')?'checked':''} onchange="toggleClientField(${jsArg(c.id)},'enableTracker',this.checked)"> ${svgIcon('upload',12)} Lead Tracker
        </label>
        <label style="display:flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid ${isOn('enableAutoForward')?'#f97316':'var(--border)'};border-radius:6px;cursor:pointer;font-size:12px;background:${isOn('enableAutoForward')?'#fff7ed':'var(--card)'}">
          <input type="checkbox" ${isOn('enableAutoForward')?'checked':''} onchange="toggleClientField(${jsArg(c.id)},'enableAutoForward',this.checked)"> ${svgIcon('mail',12)} Auto-Forward
        </label>
        <label style="display:flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid ${isOn('enablePassoff')?'#7c3aed':'var(--border)'};border-radius:6px;cursor:pointer;font-size:12px;background:${isOn('enablePassoff')?'#f5f3ff':'var(--card)'}">
          <input type="checkbox" ${isOn('enablePassoff')?'checked':''} onchange="toggleClientField(${jsArg(c.id)},'enablePassoff',this.checked)"> ${svgIcon('send',12)} Pass-Off Mode
        </label>
        <label style="display:flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid ${isOn('enableCrmLink')?'#0891b2':'var(--border)'};border-radius:6px;cursor:pointer;font-size:12px;background:${isOn('enableCrmLink')?'#ecfeff':'var(--card)'}">
          <input type="checkbox" ${isOn('enableCrmLink')?'checked':''} onchange="toggleClientField(${jsArg(c.id)},'enableCrmLink',this.checked)"> ${svgIcon('link',12)} CRM Link in Email
        </label>
        <label title="Shows a 'Text Client' button on booked deals. Texts go to the Notify Phone below." style="display:flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid ${isOn('smsEnabled')?'#059669':'var(--border)'};border-radius:6px;cursor:pointer;font-size:12px;background:${isOn('smsEnabled')?'#ecfdf5':'var(--card)'}">
          <input type="checkbox" ${isOn('smsEnabled')?'checked':''} onchange="toggleClientField(${jsArg(c.id)},'smsEnabled',this.checked)"> ${svgIcon('message-circle',12)} Text on Booking
        </label>
        <label title="The business day before each check-in call, email them a 'still good for tomorrow?' with a reschedule link. Turn off for clients who always show." style="display:flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid ${!isOff('checkinConfirmEmail')?'#2563eb':'var(--border)'};border-radius:6px;cursor:pointer;font-size:12px;background:${!isOff('checkinConfirmEmail')?'#eff6ff':'var(--card)'}">
          <input type="checkbox" ${!isOff('checkinConfirmEmail')?'checked':''} onchange="toggleClientField(${jsArg(c.id)},'checkinConfirmEmail',this.checked)"> ${svgIcon('calendar',12)} Check-in confirmation email
        </label>
        <div style="display:flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;background:var(--card)">
          ${svgIcon('clock',12)}
          <select onchange="updateClientField(${jsArg(c.id)},'timeZone',this.value);debouncedAutoSave()"
            style="border:none;background:transparent;font-size:12px;font-family:var(--font);color:var(--text);cursor:pointer;flex:1">
            <option value="" ${!str(c.timeZone).trim()?'selected':''}>No TZ</option>
            <option value="EST" ${str(c.timeZone)==='EST'?'selected':''}>EST</option>
            <option value="CST" ${str(c.timeZone)==='CST'?'selected':''}>CST</option>
            <option value="MST" ${str(c.timeZone)==='MST'?'selected':''}>MST</option>
            <option value="PST" ${str(c.timeZone)==='PST'?'selected':''}>PST</option>
            <option value="AST" ${str(c.timeZone)==='AST'?'selected':''}>AST</option>
            <option value="HST" ${str(c.timeZone)==='HST'?'selected':''}>HST</option>
          </select>
        </div>
      </div>

      <div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Client Email (Lead Delivery)</label>
        <input type="text" placeholder="client@example.com, owner@example.com" value="${esc(str(c.notifyEmails))}"
          oninput="updateClientField(${jsArg(c.id)},'notifyEmails',this.value)"
          style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
        <div style="font-size:9px;color:var(--text-muted);margin-top:2px">Comma-separated. Everyone here is on the lead delivery thread. Same field as "Forward Email" below.</div>
      </div>
      <div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Cold Call Email (Sean inbox)</label>
        <input type="text" placeholder="sean.reynolds@example.co" value="${esc(str(c.coldCallEmail))}"
          oninput="updateClientField(${jsArg(c.id)},'coldCallEmail',this.value)"
          style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
        <div style="font-size:9px;color:var(--text-muted);margin-top:2px">One inbox. Cold-call leads get their follow-up email from it (client CC'd). Sign into it once in Gmail on the caller's browser.</div>
        ${isAdmin() && !str(c.coldCallEmail).trim() ? `<button onclick="orderColdCallInbox(${jsArg(c.id)}, this)" style="margin-top:4px;padding:4px 10px;background:#7c3aed;color:#fff;border:none;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer">Order contact@ .info inbox</button>` : ''}
      </div>
      <div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Invoice Emails</label>
        <input type="text" placeholder="billing@example.com, cfo@example.com" value="${esc(str(c.invoiceEmails))}"
          oninput="updateClientField(${jsArg(c.id)},'invoiceEmails',this.value)"
          style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
        <div style="font-size:9px;color:var(--text-muted);margin-top:2px">Comma-separated. These receive invoice emails (Lars always CC'd).</div>
      </div>
      <div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Invoice Contact First Name</label>
        <input type="text" placeholder="${esc(str(c.contactFirstName) || 'e.g. Sal')}" value="${esc(str(c.invoiceContactFirstName))}"
          oninput="updateClientField(${jsArg(c.id)},'invoiceContactFirstName',this.value)"
          style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
        <div style="font-size:9px;color:var(--text-muted);margin-top:2px">Greets invoice, reminder and late-fee emails. Blank = Contact First Name (pass-offs always use Contact First Name).</div>
      </div>
      <div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Weekly Update Emails</label>
        <input type="text" placeholder="owner@example.com, ops@example.com" value="${esc(str(c.weeklyUpdateEmails))}"
          oninput="updateClientField(${jsArg(c.id)},'weeklyUpdateEmails',this.value)"
          style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
        <div style="font-size:9px;color:var(--text-muted);margin-top:2px">Comma-separated. These receive the weekly update email (aidan@ + Additional Contacts CC'd). Blank = the lead delivery emails above.</div>
      </div>
      <div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Weekly Update Greeting</label>
        <input type="text" placeholder="${esc(str(c.contactFirstName) || 'e.g. Max and Katlyn')}" value="${esc(str(c.weeklyUpdateGreeting))}"
          oninput="updateClientField(${jsArg(c.id)},'weeklyUpdateGreeting',this.value)"
          style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
      </div>
      <div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Weekly Update Group</label>
        <input type="text" placeholder="e.g. Timesavers" value="${esc(str(c.weeklyUpdateGroup))}"
          oninput="updateClientField(${jsArg(c.id)},'weeklyUpdateGroup',this.value)"
          style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
      </div>
      <div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Lead Tracker Sheet</label>
        <div style="display:flex;gap:6px;align-items:center;margin-top:3px">
          ${str(c.clientSheetId) ? `
            <a href="https://docs.google.com/spreadsheets/d/${esc(str(c.clientSheetId))}/edit" target="_blank" style="display:inline-flex;align-items:center;gap:4px;padding:5px 12px;background:#dcfce7;border:1px solid #86efac;border-radius:6px;font-size:11px;font-weight:600;color:#16a34a;text-decoration:none">${svgIcon('external-link',12)} Open Sheet</a>
          ` : `
            <button onclick="createLeadTrackerSheet(${jsArg(c.id)},${jsArg(c.name)},${str(c.hasInboxMgmt).toUpperCase()==='TRUE'})" style="padding:5px 12px;background:#4f46e5;color:#fff;border:none;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer">${svgIcon('upload',12)} Create Lead Tracker</button>
          `}
        </div>
      </div>

      ${(()=>{
        const inputStyle = 'width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px';
        return `<div style="margin-bottom:8px;padding:10px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px">
          <div style="font-size:10px;font-weight:700;color:#16a34a;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Client Contact Info</div>
          <div style="display:flex;gap:6px;margin-bottom:6px">
            <div style="flex:1">
              <label style="font-size:10px;font-weight:600;color:var(--text-muted)">Contact Name</label>
              <input type="text" placeholder="e.g. James" value="${esc(str(c.contactFirstName))}"
                oninput="updateClientField(${jsArg(c.id)},'contactFirstName',this.value)"
                style="${inputStyle}">
            </div>
            <div style="flex:1">
              <label style="font-size:10px;font-weight:600;color:var(--text-muted)">Contact Email</label>
              <input type="text" placeholder="e.g. book@company.com" value="${esc(str(c.notifyEmail))}"
                oninput="updateClientField(${jsArg(c.id)},'notifyEmail',this.value)"
                style="${inputStyle}">
            </div>
          </div>
          <div style="display:flex;gap:6px;margin-bottom:6px">
            <div style="flex:1">
              <label style="font-size:10px;font-weight:600;color:var(--text-muted)">Phone</label>
              <input type="text" placeholder="(555) 123-4567" value="${esc(str(c.clientPhone))}"
                oninput="updateClientField(${jsArg(c.id)},'clientPhone',this.value)"
                style="${inputStyle}">
            </div>
            <div style="flex:1">
              <label style="font-size:10px;font-weight:600;color:var(--text-muted)">Text Alerts Phone
                ${isOn('smsEnabled') && !str(c.notifyPhone).trim() ? '<span style="color:#dc2626;font-weight:700" title="Text on Booking is on but there is no number to text — the button will not appear.">— required</span>' : ''}</label>
              <input type="text" placeholder="(555) 123-4567" value="${esc(str(c.notifyPhone))}"
                oninput="updateClientField(${jsArg(c.id)},'notifyPhone',this.value)"
                title="Where booking texts go when 'Text on Booking' is on."
                style="${inputStyle}">
            </div>
            <div style="flex:1">
              <label style="font-size:10px;font-weight:600;color:var(--text-muted)">Forward Email</label>
              <input type="text" placeholder="Same as contact or different" value="${esc(str(c.notifyEmails))}"
                oninput="updateClientField(${jsArg(c.id)},'notifyEmails',this.value)"
                style="${inputStyle}">
            </div>
          </div>
          ${'leadMailCc' in c ? `<div style="margin-bottom:8px">
            <label style="font-size:10px;font-weight:600;color:var(--text-muted)">Also copy on lead emails<span style="font-weight:400"> · besides our own staff, comma separated. Also used on invoices that have no copy list of their own</span></label>
            <input type="text" value="${esc(str(c.leadMailCc))}" oninput="updateClientField(${jsArg(c.id)},'leadMailCc',this.value)" onchange="tidyLeadMailCc(${jsArg(c.id)},this)" style="${inputStyle}">
            <div id="lead-cc-problem-${esc(c.id)}" style="font-size:11px;color:var(--red)">${esc(tidyCc(c.leadMailCc).problem)}</div>
          </div>` : ''}
          <div>
            <label style="font-size:10px;font-weight:600;color:var(--text-muted)">Weekly Update CCs<span style="font-weight:400"> · edit on the client card</span></label>
            <div style="font-size:12px;color:var(--text);white-space:pre-wrap;padding:6px 10px;background:#f8fafc;border:1px solid var(--border);border-radius:6px;margin-top:3px;min-height:14px">${esc(str(c.otherContacts))||'—'}</div>
          </div>
        </div>`;
      })()}

      ${isAdmin()?`<div style="margin-bottom:8px;padding:10px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px">
        <div style="font-size:10px;font-weight:700;color:#0369a1;text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px">SmartLead Tags</div>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px">${esc(c.name)} Group A / Group B. Safe to press any time — existing tags are reused, never duplicated.</div>
        <button onclick="createClientTags(${jsArg(c.id)}, this)" style="padding:6px 12px;background:#0369a1;color:#fff;border:none;border-radius:6px;font-size:12px;font-weight:600;cursor:pointer">Create SmartLead tags</button>
      </div>`:''}

      ${isAdmin()?(()=>{
        // The client's own Smartlead login. Created automatically when a deal is
        // closed won; this panel is for clients signed before that existed.
        // The password is deliberately NOT shown or stored here — this table is
        // readable with the CRM's public anon key, so anything on the row is
        // effectively public. Slack has it.
        const slId = str(c.smartleadClientId).trim();
        const login = str(c.notifyEmail || c.notifyEmails).split(',')[0].trim();
        return `<div style="margin-bottom:8px;padding:10px;background:#faf5ff;border:1px solid #e9d5ff;border-radius:8px">
          <div style="font-size:10px;font-weight:700;color:#7c3aed;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Smartlead Client Portal</div>
          ${slId ? `<div style="font-size:12px;color:var(--text)">
              <div>Client ID <code>${esc(slId)}</code></div>
              ${login?`<div>Login <code>${esc(login)}</code></div>`:''}
              <div style="color:var(--text-muted)">Password is in Slack — never stored here</div>
            </div>`
            : `<div style="font-size:12px;color:var(--text-muted);margin-bottom:6px">No portal yet — this client can't sign in to read their own leads.</div>
              <button onclick="createClientPortal(${jsArg(c.id)})" style="padding:6px 12px;background:#7c3aed;color:#fff;border:none;border-radius:6px;font-size:12px;font-weight:600;cursor:pointer">Create portal</button>`}
        </div>`;
      })():''}

      ${isAdmin()?`<div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Billing Type</label>
        <select onchange="updateClientField(${jsArg(c.id)},'billingModel',this.value);debouncedAutoSave();renderSettingsPanel()"
          style="width:160px;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
          <option value="per_lead" ${str(c.billingModel||'per_lead')!=='retainer'?'selected':''}>Per-Lead (PPL)</option>
          <option value="retainer" ${str(c.billingModel)==='retainer'?'selected':''}>Retainer</option>
        </select>
      </div>
      ${isAdmin()?stripeCustomerFieldHtml(c,{esc,jsArg}):''}

      ${str(c.billingModel)!=='retainer'?`<div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Lead Cost ($)</label>
        <input type="text" placeholder="e.g. 200" value="${esc(str(c.leadCost))}"
          oninput="updateClientField(${jsArg(c.id)},'leadCost',this.value)"
          style="width:120px;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
      </div>`:''}

      ${str(c.billingModel)!=='retainer'?`<div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Payment Terms</label>
        <select oninput="updateClientField(${jsArg(c.id)},'paymentTerms',this.value)"
          style="width:120px;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
          <option value="Net 7" ${str(c.paymentTerms||'Net 7')==='Net 7'?'selected':''}>Net 7</option>
          <option value="Net 15" ${str(c.paymentTerms||'Net 7')==='Net 15'?'selected':''}>Net 15</option>
          <option value="Net 30" ${str(c.paymentTerms||'Net 7')==='Net 30'?'selected':''}>Net 30</option>
        </select>
      </div>`:''}
      ${isAdmin()?renderAutoChargeToggle(c):''}

      <div style="margin-bottom:8px;padding:10px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px">
        <div style="font-size:10px;font-weight:700;color:#0369a1;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Setup Fee Installments</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <div>
            <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:2px">Total Fee</label>
            <input type="number" step="0.01" placeholder="0" value="${str(c.setupFeeTotal)||''}"
              oninput="updateClientField(${jsArg(c.id)},'setupFeeTotal',this.value)"
              style="width:90px;padding:4px 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-family:var(--font)">
          </div>
          <div>
            <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:2px">Deposit Paid</label>
            <input type="number" step="0.01" placeholder="0" value="${str(c.setupFeeDeposit)||''}"
              oninput="updateClientField(${jsArg(c.id)},'setupFeeDeposit',this.value)"
              style="width:90px;padding:4px 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-family:var(--font)">
          </div>
          <div>
            <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:2px">Spread Over # Leads</label>
            <input type="number" placeholder="0" value="${str(c.setupFeeSpreadCount)||''}"
              oninput="updateClientField(${jsArg(c.id)},'setupFeeSpreadCount',this.value)"
              style="width:70px;padding:4px 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-family:var(--font)">
          </div>
          <div>
            <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:2px">Leads Billed</label>
            <input type="number" placeholder="0" value="${str(c.setupFeeLeadsBilled)||''}"
              oninput="updateClientField(${jsArg(c.id)},'setupFeeLeadsBilled',this.value)"
              style="width:70px;padding:4px 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-family:var(--font)">
          </div>
        </div>
        ${(()=>{
          const total=Number(c.setupFeeTotal)||0;const deposit=Number(c.setupFeeDeposit)||0;const spread=Number(c.setupFeeSpreadCount)||0;const billed=Number(c.setupFeeLeadsBilled)||0;
          if(!total||!spread) return '';
          const remaining=total-deposit;const perLead=Math.round(remaining/spread*100)/100;const leadCost=Number(c.leadCost)||0;
          const left=Math.max(0,spread-billed);
          return '<div style="font-size:11px;color:#0369a1;margin-top:6px">$'+remaining+' remaining / '+spread+' leads = <strong>$'+perLead+'/lead</strong> added to first '+spread+' leads ($'+(leadCost+perLead)+' total). '+left+' installment'+(left!==1?'s':'')+' left.</div>';
        })()}
      </div>`:''}

      ${isOn('enableCalendly')?`<div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Calendly URL</label>
        <input type="text" placeholder="https://calendly.com/..." value="${esc(str(c.calendlyUrl))}"
          oninput="updateClientField(${jsArg(c.id)},'calendlyUrl',this.value)"
          style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
      </div>`:''}

      ${renderCalendarShareField(c)}

      <div style="margin-bottom:8px;padding:10px;background:#fefce8;border:1px solid #fde68a;border-radius:8px">
        <div style="font-size:10px;font-weight:700;color:#92400e;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Onboarding</div>
        <div style="display:flex;gap:6px;align-items:end">
          <div style="flex:1">
            <label style="font-size:10px;font-weight:600;color:var(--text-muted)">Google Doc URL</label>
            <input type="text" id="onboarding-url-${esc(c.id)}" placeholder="https://docs.google.com/document/d/..." value="${esc(str(c.onboardingDocUrl))}"
              oninput="updateClientField(${jsArg(c.id)},'onboardingDocUrl',this.value)"
              style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:11px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
          </div>
          <button onclick="parseOnboardingDoc(${jsArg(c.id)})" style="padding:6px 12px;background:#92400e;color:#fff;border:none;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap;margin-bottom:1px">Parse Doc</button>
        </div>
        ${c.onboardingParsedAt?`<div style="font-size:10px;color:#6b7280;margin-top:4px">Last parsed: ${new Date(c.onboardingParsedAt).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})}</div>`:''}
      </div>

      ${renderCallSheetSettings(c)}

      ${isAdmin()?`<div style="margin-bottom:8px;padding:10px;background:#faf5ff;border:1px solid #e9d5ff;border-radius:8px">
        <div style="font-size:10px;font-weight:700;color:#7c3aed;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">GoHighLevel Integration</div>
        <div style="margin-bottom:6px">
          <label style="font-size:10px;font-weight:600;color:var(--text-muted)">GHL Location ID</label>
          <input type="text" placeholder="e.g. ve9EPM428h8vShlRW1KT" value="${esc(str(c.ghlLocationId))}"
            oninput="updateClientField(${jsArg(c.id)},'ghlLocationId',this.value);debouncedAutoSave()"
            style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
        </div>
        ${renderGhlKeyField(c)}
        <div style="display:flex;gap:6px;margin-bottom:2px">
          <div style="flex:1">
            <label style="font-size:10px;font-weight:600;color:var(--text-muted)">Pipeline ID</label>
            <input type="text" placeholder="e.g. abc123..." value="${esc(str(c.ghlPipelineId))}"
              oninput="updateClientField(${jsArg(c.id)},'ghlPipelineId',this.value);debouncedAutoSave()"
              style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:11px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
          </div>
          <div style="flex:1">
            <label style="font-size:10px;font-weight:600;color:var(--text-muted)">Stage ID</label>
            <input type="text" placeholder="e.g. xyz789..." value="${esc(str(c.ghlStageId))}"
              oninput="updateClientField(${jsArg(c.id)},'ghlStageId',this.value);debouncedAutoSave()"
              style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:11px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
          </div>
        </div>
      </div>`:''}

      ${isAdmin()?renderRetainerBilling(c):''}

      <div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">\uD83D\uDDFA\uFE0F Service Area</label>
        ${(()=>{
          const pm = findPolygonForClient(c.name);
          const hasDb = c.serviceAreaPolygons && (typeof c.serviceAreaPolygons === 'object' ? c.serviceAreaPolygons.geometry : true);
          if(pm){
            const coordCount = JSON.stringify(pm.polygon).length;
            return '<div style="display:flex;align-items:center;gap:6px;margin-top:3px;padding:6px 10px;background:#dcfce7;border:1px solid #86efac;border-radius:6px;font-size:11px;color:#166534;justify-content:space-between"><span style="display:flex;align-items:center;gap:6px"><span class="sa-badge sa-in" style="width:14px;height:14px;font-size:8px">&#10003;</span> Polygon configured ('+(coordCount/1024).toFixed(1)+'KB)'+(hasDb?' \u2014 stored in DB':'')+'</span><span style="display:flex;gap:4px"><button onclick="downloadKml(\''+esc(c.id)+'\')" style="font-size:10px;padding:3px 8px;border:1px solid #86efac;border-radius:4px;background:#fff;color:#166534;cursor:pointer;font-family:var(--font);font-weight:600">Download KML</button><button onclick="uploadKml(\''+esc(c.id)+'\')" style="font-size:10px;padding:3px 8px;border:1px solid #86efac;border-radius:4px;background:#fff;color:#166534;cursor:pointer;font-family:var(--font);font-weight:600">Replace KML</button></span></div>';
          }
          return '<div style="display:flex;align-items:center;gap:6px;margin-top:3px;padding:6px 10px;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;font-size:11px;color:#991b1b;justify-content:space-between"><span>No polygon data \u2014 upload a KML file</span><button onclick="uploadKml(\''+esc(c.id)+'\')" style="font-size:10px;padding:3px 8px;border:1px solid #fecaca;border-radius:4px;background:#fff;color:#991b1b;cursor:pointer;font-family:var(--font);font-weight:600">Upload KML</button></div>';
        })()}
      </div>

      <div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">\uD83D\uDCDD Client Notes</label>
        <textarea placeholder="Services offered, booking preferences, special instructions..." rows="3"
          oninput="updateClientField(${jsArg(c.id)},'clientNotes',this.value)"
          style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px;resize:vertical">${esc(str(c.clientNotes||''))}</textarea>
      </div>

      ${(()=>{
        let wcDefault='';
        if(!str(c.warmCallNotesText).trim()){const ci=lookupClientInfo(c.name);if(ci&&ci.warmCallNotes)wcDefault=ci.warmCallNotes.join('\\n');}
        const wcVal=str(c.warmCallNotesText).trim()||wcDefault;
        return `<div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">${svgIcon('clipboard',10)} SDR / Warm Call Notes<span style="font-weight:400"> · edit on the client card</span></label>
        <div style="font-size:12px;color:var(--text);white-space:pre-wrap;padding:6px 10px;background:#f8fafc;border:1px solid var(--border);border-radius:6px;margin-top:3px;min-height:14px">${esc(wcVal)||'—'}</div>
      </div>`;
      })()}

      ${renderDocumentsSection(c)}

      <!-- Offboarding (2026-09-05). Red and at the very bottom so it is never
           hit by accident; the picker it opens asks for the last day of service
           and why (client-end.js), which is what level 07 runs on. -->
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);display:flex;justify-content:flex-end">
        <button onclick="deactivateClient(${jsArg(c.id)})" title="Offboard this client — asks for the last day of service and the reason"
          style="padding:8px 14px;background:#fef2f2;color:#dc2626;border:1px solid #fecaca;border-radius:7px;font-size:12px;font-weight:700;cursor:pointer">Offboard client</button>
      </div>
      </div>
    </div>`;
  }

  h+=`</div>`;

  if(_inactiveClients.length > 0){
    h+=`<div style="margin-top:16px;border:1px solid var(--border);border-radius:10px;overflow:hidden">
      <div onclick="document.getElementById('past-clients-list').style.display=document.getElementById('past-clients-list').style.display==='none'?'block':'none';this.querySelector('.chevron').textContent=document.getElementById('past-clients-list').style.display==='none'?'\u25B8':'\u25BE'" style="padding:10px 14px;background:#f9fafb;cursor:pointer;display:flex;align-items:center;gap:8px;user-select:none">
        <span class="chevron" style="font-size:12px;color:var(--text-muted)">\u25B8</span>
        <span style="font-size:12px;font-weight:700;color:#6b7280">Past Clients</span>
        <span style="font-size:11px;color:var(--text-muted)">(${_inactiveClients.length})</span>
      </div>
      <div id="past-clients-list" style="display:none">
        ${_inactiveClients.map(c=>`<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 14px;border-top:1px solid var(--border)">
          <span style="font-size:13px;font-weight:500;color:var(--text-muted)">${esc(c.name)}</span>
          <button class="btn btn-ghost" style="font-size:11px;padding:3px 10px;background:#f0fdf4;color:#059669;border:1px solid #a7f3d0" onclick="restoreClient(${jsArg(c.id)})">Restore</button>
        </div>${isAdmin()?`<div style="padding:0 14px">${renameFieldHtml(c,{esc,jsArg})}${stripeCustomerFieldHtml(c,{esc,jsArg})}</div>`:''}`).join('')}
      </div>
    </div>`;
  }

  h+=`<div style="padding:10px 12px;background:rgba(37,99,235,.06);border:1px solid rgba(37,99,235,.15);border-radius:8px;margin-top:12px">
    <p style="font-size:11px;color:var(--text-muted);margin:0"><strong style="color:var(--text)">\uD83D\uDCA1 How it works:</strong> Toggle the actions each client needs. Only enabled actions show up on deal cards. Campaign keywords match against Smartlead campaign names to auto-assign leads to clients.</p>
  </div>`;

  h+=`</div>`;
  return h;
}


function renderDialerSettings(){
  let h = '';
  const mod = window.__numberHealthModule;
  if(mod) h += mod.renderNumberHealthSettings();
  else h += `<div class="settings-section"><h4>${svgIcon('phone',14)} Dialer Numbers</h4><p style="font-size:11px;color:var(--text-muted)">Loading number health data...</p></div>`;
  return h;
}

function setupSettingsDrag(){
  document.querySelectorAll('.settings-list').forEach(list=>{
    const key=list.dataset.key;
    let dragIdx=null;
    list.querySelectorAll('.settings-list-item').forEach(item=>{
      item.addEventListener('dragstart',e=>{
        dragIdx=parseInt(item.dataset.idx);
        item.classList.add('dragging');
        e.dataTransfer.effectAllowed='move';
      });
      item.addEventListener('dragend',()=>{
        item.classList.remove('dragging');
        dragIdx=null;
      });
      item.addEventListener('dragover',e=>{
        e.preventDefault();
        e.dataTransfer.dropEffect='move';
      });
      item.addEventListener('drop',e=>{
        e.preventDefault();
        const dropIdx=parseInt(item.dataset.idx);
        if(dragIdx!==null && dragIdx!==dropIdx && settingsDraft[key]){
          const arr=settingsDraft[key];
          const [moved]=arr.splice(dragIdx,1);
          arr.splice(dropIdx,0,moved);
          renderSettingsPanel();
        }
      });
    });
  });
}

export function captureClientInputs(){
  const panel=document.querySelector('.settings-body');
  if(!panel) return;
  for(const c of state.clients){
    const id=c.id;
    panel.querySelectorAll('input[type="text"]').forEach(inp=>{
      const handler=inp.getAttribute('oninput')||'';
      const match=handler.match(/updateClientField\('([^']+)','([^']+)'/);
      if(match && match[1]===id){
        c[match[2]]=inp.value;
      }
    });
    panel.querySelectorAll('input[type="checkbox"]').forEach(inp=>{
      const handler=inp.getAttribute('onchange')||'';
      const match=handler.match(/toggleClientField\('([^']+)','([^']+)'/);
      if(match && match[1]===id){
        c[match[2]]=inp.checked?'TRUE':'FALSE';
      }
    });
    panel.querySelectorAll('select').forEach(sel=>{
      const handler=sel.getAttribute('onchange')||'';
      const match=handler.match(/updateClientField\('([^']+)','([^']+)'/);
      if(match && match[1]===id){
        c[match[2]]=sel.value;
      }
    });
  }
}

// A client field can be rendered by more than one input — notifyEmails is both
// "Client Email (Lead Delivery)" and "Forward Email", contactFirstName is in the
// top row and in Client Contact Info. Only the input being typed in gets the new
// value; its twin keeps the value it was rendered with. captureClientInputs()
// (which Save runs first) reads every matching input in DOM order and lets the
// last one win, so the stale twin silently overwrote the edit — that's why a
// second address added to the lead delivery field never saved.
function mirrorClientFieldInputs(clientId, field, value){
  const panel=document.querySelector('.settings-body');
  if(!panel) return;
  panel.querySelectorAll('input[type="text"]').forEach(inp=>{
    if(inp===document.activeElement) return;
    const match=(inp.getAttribute('oninput')||'').match(/updateClientField\('([^']+)','([^']+)'/);
    if(match && match[1]===str(clientId) && match[2]===field && inp.value!==value) inp.value=value;
  });
}

export function updateClientField(clientId, field, value){
  const c=state.clients.find(x=>str(x.id)===str(clientId));
  ensureClientSnap(c);
  if(c) c[field]=value;
  mirrorClientFieldInputs(clientId, field, value);
  if(field==='leadMailCc'){
    const note=document.getElementById('lead-cc-problem-'+clientId);
    if(note) note.textContent=tidyCc(value).problem;
  }
}

/** On leaving the field: show the addresses the way they will be saved. */
export function tidyLeadMailCc(clientId, input){
  const cc=tidyCc(input.value);
  if(cc.problem) return;
  input.value=cc.value;
  updateClientField(clientId, 'leadMailCc', cc.value);
  debouncedAutoSave();
}
window.tidyLeadMailCc = tidyLeadMailCc;

export async function createLeadTrackerSheet(clientId, clientName, hasInboxMgmt) {
  const btn = event?.target?.closest('button');
  if (btn) { btn.disabled = true; btn.textContent = 'Creating...'; }
  try {
    const result = await invokeEdgeFunction('client-sheet-setup', {
      action: 'create_sheet',
      clientId,
      clientName,
      hasInboxMgmt,
    });
    if (!result.sheetId) throw new Error(result.error || 'No sheet ID returned');
    if (result.placed === false) {
      showToast(`Sheet created but NOT filed in the Lead Trackers folder: ${result.placementError || 'unknown reason'}`, 'error');
    }
    const c = state.clients.find(x => str(x.id) === str(clientId));
    if (c) c.clientSheetId = result.sheetId;
    await sbUpdateClient(clientId, { client_sheet_id: result.sheetId });
    showToast(`Lead Tracker created for ${clientName}`, 'success');
    const body = document.querySelector('.settings-body');
    if (body) body.innerHTML = renderClientsSettings();
  } catch (e) {
    showToast(`Failed to create sheet: ${e.message}`, 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Create Lead Tracker'; }
  }
}

window.createLeadTrackerSheet = createLeadTrackerSheet;

export function toggleClientField(clientId, field, checked){
  if (field === 'enableAutoForward' && checked) {
    const ok = confirm('WARNING: Turning this on will automatically forward ALL positive replies to this client without review.\n\nAre you sure you want to enable auto-forward?');
    if (!ok) {
      const body=document.querySelector('.settings-body');
      if(body) body.innerHTML=renderClientsSettings();
      return;
    }
  }
  captureClientInputs();
  const c=state.clients.find(x=>str(x.id)===str(clientId));
  ensureClientSnap(c);
  if(c){
    c[field]=checked?'TRUE':'FALSE';
  }
  const body=document.querySelector('.settings-body');
  if(body) body.innerHTML=renderClientsSettings();
  debouncedAutoSave();
}

export function updateClientCalendly(name, url){
  const c=state.clients.find(x=>x.name===name);
  if(c) c.calendlyUrl=url;
}

export async function saveSettingsToSheet(){
  captureClientInputs();
  applyDraft();
  render();
  const btn=document.querySelector('.settings-footer .btn-primary');
  if(btn){ btn.textContent='Saving...'; btn.disabled=true; }
  const oldBanner=document.getElementById('settings-save-banner');
  if(oldBanner) oldBanner.remove();
  try {
    await saveChangedSettings();
    const unsent=[...await saveStaffEdits(), ...unsentLeadMailCcs()];
    if(btn){ btn.textContent='Save Settings'; btn.disabled=false; }
    const banner=document.createElement('div');
    banner.id='settings-save-banner';
    banner.style.cssText='padding:12px 16px;background:#dcfce7;border:2px solid #22c55e;border-radius:8px;margin:0 20px 12px;display:flex;align-items:center;gap:8px;animation:fadeIn .3s';
    banner.innerHTML='<span style="font-size:18px">&#9989;</span><div><div style="font-size:13px;font-weight:700;color:#166534">Settings Saved Successfully</div><div style="font-size:11px;color:#15803d">All changes have been saved and will persist. You can safely close this panel.</div></div>';
    if(unsent.length){
      banner.style.cssText='padding:12px 16px;background:#fef2f2;border:2px solid #ef4444;border-radius:8px;margin:0 20px 12px';
      banner.innerHTML=`<div style="font-size:13px;font-weight:700;color:#991b1b">Not everything was saved</div><div style="font-size:11px;color:#991b1b">Not saved: ${esc(unsent.join(', '))}. Correct it and save again. Other changes were saved.</div>`;
    }
    const settingsBody=document.querySelector('.settings-body');
    if(settingsBody) settingsBody.insertBefore(banner, settingsBody.firstChild);
    if(!unsent.length) setTimeout(()=>{ const b=document.getElementById('settings-save-banner'); if(b) b.style.opacity='0'; setTimeout(()=>{ const b2=document.getElementById('settings-save-banner'); if(b2) b2.remove(); },300); },6000);
  } catch(e){
    if(btn){ btn.textContent='Error \u2014 Retry'; btn.disabled=false; }
  }
}

// Settings sub-functions called from inline HTML
// Expose to inline HTML handlers
// Expose settingsDraft as a live getter so inline handlers always see the current object
Object.defineProperty(window, 'settingsDraft', {
  get(){ return settingsDraft; },
  set(v){ setSettingsDraft(v); },
  configurable: true
});
Object.defineProperty(window, 'settingsTab', {
  get(){ return settingsTab; },
  set(v){ setSettingsTab(v); },
  configurable: true
});
// ── AI Settings ──────────────────────────────────────────
const DEFAULT_PASSOFF_TEMPLATE = `You are writing lead passoff instructions for a lead generation company (The Headline Theory) to send to their client.

Given the lead's information, email conversation, and call transcript (if available), write clear instructions for the client on what to do with this lead. Some leads are set up entirely through email with no phone call — use whatever context is available.

IMPORTANT: Always carefully read email signatures in the thread. Extract the sender's full name, title, phone numbers, and any other contact details from signatures. If the deal card is missing this info or has it wrong, use the signature data instead.

Output format (follow exactly):

Hey [clientFirstName], just scheduled a quote request for [appointment details] with [Business Name]. The address, phone, contact info and instructions are all included below. I've also added you to the email thread. Please check your spam folder if you are not seeing it.

Business: [company name]
Website: [website URL]
Address: [full address]
Email: [lead email]
Contact: [contact name]
Business Phone: [phone]
Mobile Phone: [mobile phone, only if available]
Instructions: [Write 2-4 sentences synthesizing what the lead wants based on the email thread and call transcript. Include: what service they're looking for, any specific details about the property or job, scheduling preferences, and any special notes. Be specific and actionable.]

Good luck!

— The Headline Theory Team`;

const DEFAULT_INSTRUCTIONS_TEMPLATE = `Business: {BUSINESS}
Website: {WEBSITE}
Address: {ADDRESS}
Email: {EMAIL}
Business Phone: {PHONE}
Contact: {CONTACT}
Mobile Phone: {MOBILE_PHONE}
Instructions: `;

const DEFAULT_DELIVERY_TEMPLATE = `Hey {CLIENT_FIRST}, just scheduled a quote request for {MEETING_TIME} with {BUSINESS}. The address, phone, contact info and instructions are all included in that calendar event. I've also added you to the email thread. Please check your spam folder if you are not seeing it.

Business: {BUSINESS}
Website: {WEBSITE}
Address: {ADDRESS}
Email: {EMAIL}
Business Phone: {PHONE}
Contact: {CONTACT}
Mobile Phone: {MOBILE_PHONE}`;

export { DEFAULT_INSTRUCTIONS_TEMPLATE, DEFAULT_DELIVERY_TEMPLATE };

function renderTemplatesSettings(){
  const instrTpl = settingsDraft.instructions_template || DEFAULT_INSTRUCTIONS_TEMPLATE;
  const delivTpl = settingsDraft.delivery_template || DEFAULT_DELIVERY_TEMPLATE;
  const bookingSmsTpl = settingsDraft.booking_sms_template || DEFAULT_BOOKING_SMS_TEMPLATE;
  return `
    <div style="margin-bottom:16px;padding:12px;background:#f0fdf4;border:1px solid #86efac;border-radius:8px;font-size:12px;color:#166534;line-height:1.6">
      <strong>Available placeholders:</strong> {BUSINESS}, {CONTACT}, {EMAIL}, {PHONE}, {MOBILE_PHONE}, {WEBSITE}, {ADDRESS}, {JOB_TITLE}, {CLIENT_NAME}, {CLIENT_FIRST}, {MEETING_TIME}, {NOTES}, {INSTRUCTIONS} (the lead's instructions from the card's Calendly notes)
      <div style="margin-top:4px;color:#15803d;font-size:11px">Placeholders auto-fill with the lead's info when a deal is opened. Empty fields are omitted.</div>
    </div>

    <div style="margin-bottom:20px">
      <label style="font-size:13px;font-weight:700;color:var(--text);display:block;margin-bottom:6px">${svgIcon('calendar',14)} Calendly / Instructions Template</label>
      <div style="font-size:11px;color:var(--text-muted);margin-bottom:8px">Pre-fills the "Additional Info / Instructions" box when booking via Calendly or the instructions area for non-Calendly clients.</div>
      <textarea id="tpl-instructions" rows="10" oninput="settingsDraft.instructions_template=this.value;debouncedAutoSave()"
        style="width:100%;box-sizing:border-box;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:var(--font);line-height:1.5;resize:vertical;color:var(--text);background:var(--card)">${esc(instrTpl)}</textarea>
      <button onclick="settingsDraft.instructions_template='';document.getElementById('tpl-instructions').value='';debouncedAutoSave()" style="margin-top:4px;font-size:11px;color:#6b7280;background:none;border:none;cursor:pointer;text-decoration:underline">Reset to default</button>
    </div>

    <div style="margin-bottom:20px">
      <label style="font-size:13px;font-weight:700;color:var(--text);display:block;margin-bottom:6px">${svgIcon('send',14)} Text Templates (Blooio)</label>
      <div style="font-size:11px;color:var(--text-muted);margin-bottom:8px">Grouped by sequence. Available in the Blooio texting dropdown on acquisition deal cards. Use {FIRST_NAME}, {CITY}, {MEETING_TIME}, etc.</div>
      ${(()=>{
        const seqs = settingsDraft.sequence_templates || [];
        let h = '';
        seqs.forEach((seq, si) => {
          h += `<div style="margin-bottom:16px">
            <div style="font-size:12px;font-weight:700;color:var(--text);padding:6px 0;border-bottom:1px solid var(--border);margin-bottom:8px">${esc(seq.label)}</div>`;
          (seq.templates || []).forEach((t, ti) => {
            h += `<div style="margin-bottom:10px;padding:10px;border:1px solid var(--border);border-radius:8px;background:var(--card)">
              <div style="display:flex;gap:6px;margin-bottom:6px;align-items:center">
                <input value="${esc(t.name||'')}" placeholder="Template name" oninput="settingsDraft.sequence_templates[${si}].templates[${ti}].name=this.value;debouncedAutoSave()"
                  style="flex:1;padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);font-weight:600">
                <button onclick="settingsDraft.sequence_templates[${si}].templates.splice(${ti},1);refreshSettingsBody()" style="background:none;border:none;color:#ef4444;cursor:pointer;font-size:16px;padding:0 4px">&times;</button>
              </div>
              <textarea rows="3" oninput="settingsDraft.sequence_templates[${si}].templates[${ti}].body=this.value;debouncedAutoSave()"
                style="width:100%;box-sizing:border-box;padding:8px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);resize:vertical">${esc(t.body||'')}</textarea>
            </div>`;
          });
          h += `<button onclick="settingsDraft.sequence_templates[${si}].templates.push({name:'',body:''});refreshSettingsBody()"
            style="padding:4px 10px;border:1px dashed var(--border);border-radius:6px;background:none;cursor:pointer;font-size:11px;color:var(--text-muted);font-family:var(--font)">+ Add Template</button>
          </div>`;
        });
        return h;
      })()}
    </div>

    <div style="margin-bottom:20px">
      <label style="font-size:13px;font-weight:700;color:var(--text);display:block;margin-bottom:6px">${svgIcon('send',14)} Lead Delivery Email Template</label>
      <div style="font-size:11px;color:var(--text-muted);margin-bottom:8px">Pre-fills the "Message Preview" when sending lead info to a client via email. Use {MEETING_TIME} for the booked date/time and {INSTRUCTIONS} for the lead's own instructions. Never type lead details into the template: it goes out with every lead.</div>
      <textarea id="tpl-delivery" rows="12" oninput="settingsDraft.delivery_template=this.value;debouncedAutoSave()"
        style="width:100%;box-sizing:border-box;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:var(--font);line-height:1.5;resize:vertical;color:var(--text);background:var(--card)">${esc(delivTpl)}</textarea>
      <button onclick="settingsDraft.delivery_template='';document.getElementById('tpl-delivery').value='';debouncedAutoSave()" style="margin-top:4px;font-size:11px;color:#6b7280;background:none;border:none;cursor:pointer;text-decoration:underline">Reset to default</button>
    </div>

    <div style="margin-bottom:20px">
      <label style="font-size:13px;font-weight:700;color:var(--text);display:block;margin-bottom:6px">${svgIcon('message-circle',14)} Booking Text Template</label>
      <div style="font-size:11px;color:var(--text-muted);margin-bottom:8px">Pre-fills the "Text Client" message on a booked deal, for clients with "Text on Booking" enabled. Lines whose merge fields come back empty are dropped automatically.</div>
      <textarea id="tpl-booking-sms" rows="10" oninput="settingsDraft.booking_sms_template=this.value;debouncedAutoSave()"
        style="width:100%;box-sizing:border-box;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:13px;font-family:var(--font);line-height:1.5;resize:vertical;color:var(--text);background:var(--card)">${esc(bookingSmsTpl)}</textarea>
      <button onclick="settingsDraft.booking_sms_template='';document.getElementById('tpl-booking-sms').value='';debouncedAutoSave()" style="margin-top:4px;font-size:11px;color:#6b7280;background:none;border:none;cursor:pointer;text-decoration:underline">Reset to default</button>
    </div>`;
}

let _aiPassoffTemplate = '';

function renderAISettings(){
  return `
  <div style="padding:12px 0">
    <h3 style="margin:0 0 4px;font-size:14px;font-weight:600;color:var(--text)">Passoff Instructions Template</h3>
    <p style="margin:0 0 12px;font-size:11px;color:#6b7280">This prompt tells the AI how to generate passoff instructions. Use placeholders like [clientFirstName], [Business Name], etc. The AI receives the deal data, email thread, and call transcript automatically.</p>
    <textarea id="ai-passoff-template" style="width:100%;min-height:320px;padding:10px;font-size:12px;font-family:monospace;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);resize:vertical;line-height:1.5"
      oninput="window._aiPassoffDirty=true">${esc(_aiPassoffTemplate || DEFAULT_PASSOFF_TEMPLATE)}</textarea>
    <div style="display:flex;gap:8px;margin-top:10px;align-items:center">
      <button class="btn btn-primary" onclick="saveAIPassoffTemplate()" style="font-size:12px">Save Template</button>
      <button class="btn" style="font-size:12px;background:#f9fafb;color:#6b7280;border:1px solid #e5e7eb" onclick="resetAIPassoffTemplate()">Reset to Default</button>
      <span id="ai-save-status" style="font-size:11px;color:#9ca3af"></span>
    </div>
  </div>`;
}

let _aiTemplateReadAt = null; // when the template shown was last saved: a save replaces only that version
async function loadAISettings(){
  try {
    const { data } = await supabase.from('crm_settings').select('value,updated_at').eq('key','passoff_template').maybeSingle();
    _aiTemplateReadAt = data ? data.updated_at : null;
    if(data && data.value) _aiPassoffTemplate = data.value;
    else _aiPassoffTemplate = DEFAULT_PASSOFF_TEMPLATE;
    const el = document.getElementById('ai-passoff-template');
    if(el) el.value = _aiPassoffTemplate;
  } catch(e){ console.warn('[AI Settings] load failed:', e); }
}

async function saveAIPassoffTemplate(){
  const el = document.getElementById('ai-passoff-template');
  if(!el) return;
  const val = el.value.trim();
  const status = document.getElementById('ai-save-status');
  if(status) status.textContent = 'Saving...';
  try {
    const savedAt = await replaceText(supabase, 'passoff_template', val, _aiTemplateReadAt);
    if(!savedAt) throw new Error('someone else changed it while it was open here. Copy your text, reopen Settings and make the change again');
    _aiTemplateReadAt = savedAt;
    _aiPassoffTemplate = val;
    window._aiPassoffDirty = false;
    if(status) status.textContent = '✓ Saved';
    setTimeout(()=>{ if(status) status.textContent=''; }, 3000);
  } catch(e){
    if(status) status.textContent = 'Error saving';
    console.error('[AI Settings] save failed:', e);
    notSaved('Pass-off template', e);
  }
}

function resetAIPassoffTemplate(){
  const el = document.getElementById('ai-passoff-template');
  if(el) el.value = DEFAULT_PASSOFF_TEMPLATE;
  window._aiPassoffDirty = true;
}

window.saveAIPassoffTemplate = saveAIPassoffTemplate;
window.resetAIPassoffTemplate = resetAIPassoffTemplate;

window.openSettings = openSettings;
window.closeSettings = closeSettings;
window.debouncedAutoSave = debouncedAutoSave;
window.applySettings = applySettings;
window.updateClientField = updateClientField;
window.uploadKml = uploadKml;
window.downloadKml = downloadKml;
window.toggleClientField = toggleClientField;
window.updateClientCalendly = updateClientCalendly;
window.captureClientInputs = captureClientInputs;
window.saveSettingsToSheet = saveSettingsToSheet;
window.renderSettingsPanel = renderSettingsPanel;
window.refreshSettingsBody = refreshSettingsBody;
window.addSettingsStage = addSettingsStage;
window.addSettingsActivityType = addSettingsActivityType;
window.addSopSequence = addSopSequence;
window.addSopActivity = addSopActivity;

// ─── Onboarding Doc Parse + Confirmation Modal ───

async function parseOnboardingDoc(clientId) {
  const urlInput = document.getElementById('onboarding-url-' + clientId);
  if (!urlInput || !urlInput.value.trim()) {
    showToast('Paste a Google Doc URL first', 'error');
    return;
  }
  const docUrl = urlInput.value.trim();
  if (!docUrl.includes('docs.google.com/document/d/')) {
    showToast('Not a valid Google Docs URL', 'error');
    return;
  }

  const btn = urlInput.parentElement.nextElementSibling;
  const origText = btn.textContent;
  btn.textContent = 'Parsing...';
  btn.disabled = true;

  try {
    const resp = await invokeEdgeFunction('parse-onboarding-doc', { clientId, docUrl });
    if (resp.error) throw new Error(resp.error);

    state.onboardingModal = {
      clientId,
      clientName: state.clients.find(c => c.id === clientId)?.name || '',
      parsed: resp.parsed || {},
      confidence: resp.confidence || 'low',
      saving: false,
    };
    render();
  } catch (e) {
    showToast('Parse failed: ' + e.message, 'error');
  } finally {
    btn.textContent = origText;
    btn.disabled = false;
  }
}

function renderOnboardingModal() {
  const m = state.onboardingModal;
  if (!m) return '';

  const p = m.parsed;
  const confColor = m.confidence === 'high' ? '#059669' : m.confidence === 'medium' ? '#d97706' : '#dc2626';
  const confBg = m.confidence === 'high' ? '#f0fdf4' : m.confidence === 'medium' ? '#fffbeb' : '#fef2f2';

  const field = (label, key, value, type = 'text') => {
    const val = esc(str(value || ''));
    const empty = !value;
    const border = empty ? 'border:2px solid #fde68a' : 'border:1px solid var(--border)';
    if (type === 'textarea') {
      return `<div style="margin-bottom:8px">
        <label style="font-size:11px;font-weight:600;color:var(--text-muted)">${label}${empty?' <span style="color:#d97706">(not found)</span>':''}</label>
        <textarea id="ob-${key}" rows="3" style="width:100%;box-sizing:border-box;padding:6px 10px;${border};border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px;resize:vertical">${val}</textarea>
      </div>`;
    }
    return `<div style="margin-bottom:8px">
      <label style="font-size:11px;font-weight:600;color:var(--text-muted)">${label}${empty?' <span style="color:#d97706">(not found)</span>':''}</label>
      <input type="${type}" id="ob-${key}" value="${val}" style="width:100%;box-sizing:border-box;padding:6px 10px;${border};border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
    </div>`;
  };

  return `<div class="modal-overlay" onmousedown="this._mdownTarget=event.target" onclick="if(event.target===this&&this._mdownTarget===this&&!state.onboardingModal.saving){state.onboardingModal=null;render()}">
    <div class="modal" style="width:560px;max-height:90vh;overflow-y:auto" onclick="event.stopPropagation()">
      <div style="padding:20px">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:16px">
          <h3 style="margin:0;font-size:16px;font-weight:800">Onboarding: ${esc(m.clientName)}</h3>
          <span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:4px;background:${confBg};color:${confColor};text-transform:uppercase">${m.confidence} confidence</span>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 12px">
          ${field('Services Offered', 'servicesOffered', p.servicesOffered, 'textarea')}
          ${field('Service Area', 'serviceArea', p.serviceArea, 'textarea')}
          ${field('Pricing Model', 'pricingModel', p.pricingModel)}
          ${field('Cost', 'cost', p.cost)}
          ${field('Payment Period', 'paymentPeriod', p.paymentPeriod)}
          ${field('Calendly URL', 'calendlyUrl', p.calendlyUrl)}
          ${field('Forwarding Email', 'forwardingEmail', p.forwardingEmail)}
          ${field('Forwarding Name', 'forwardingName', p.forwardingName)}
          ${field('Timezone', 'timezone', p.timezone)}
          ${field('Website', 'websiteUrl', p.websiteUrl)}
          ${field('GHL Location ID', 'ghlLocationId', p.ghlLocationId)}
        </div>
        ${field('Passoff Instructions', 'passoffInstructions', p.passoffInstructions, 'textarea')}
        ${field('Warm Call Notes', 'warmCallNotes', p.warmCallNotes, 'textarea')}
        ${renderCallSheetOnboardingFields(p, field)}

        ${state.clients.find(c=>c.id===m.clientId)?.ghlLocationId ?
        `<div style="margin-top:12px;font-size:11px;color:#059669">GHL sub-account configured</div>` :
        `<div style="margin-top:12px;font-size:11px;color:#d97706">GHL sub-account pending — created automatically on Won drop</div>`}
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
          <button class="btn" style="background:#f9fafb;color:#6b7280;border:1px solid #e5e7eb" onclick="state.onboardingModal=null;render()" ${m.saving?'disabled':''}>Cancel</button>
          <button class="btn btn-primary" onclick="saveOnboardingData()" ${m.saving?'disabled':''}>${m.saving?'Saving...':'Save Onboarding Data'}</button>
        </div>
      </div>
    </div>
  </div>`;
}

async function saveOnboardingData() {
  const m = state.onboardingModal;
  if (!m || m.saving) return;
  m.saving = true;
  render();

  try {
    const val = (id) => (document.getElementById('ob-' + id)?.value || '').trim();

    const servicesOffered = val('servicesOffered');
    const serviceArea = val('serviceArea');
    const pricingModel = val('pricingModel');
    const cost = val('cost');
    const paymentPeriod = val('paymentPeriod');
    const calendlyUrl = val('calendlyUrl');
    const forwardingEmail = val('forwardingEmail');
    const forwardingName = val('forwardingName');
    const timezone = val('timezone');
    const websiteUrl = val('websiteUrl');
    const ghlLocationId = val('ghlLocationId');
    const passoffInstructions = val('passoffInstructions');
    const warmCallNotes = val('warmCallNotes');

    // Build client notes from structured fields
    const notesParts = [];
    if (pricingModel || cost || paymentPeriod) {
      notesParts.push('Pricing');
      notesParts.push([cost, pricingModel, paymentPeriod].filter(Boolean).join(' | '));
    }
    if (servicesOffered) {
      notesParts.push('');
      notesParts.push('Services');
      notesParts.push(servicesOffered);
    }
    if (serviceArea) {
      notesParts.push('');
      notesParts.push('Service Area');
      notesParts.push(serviceArea);
    }
    if (websiteUrl) {
      notesParts.push('');
      notesParts.push('Website: ' + websiteUrl);
    }
    const clientNotes = notesParts.join('\n');

    // Build update payload
    const updates = {
      id: m.clientId,
      clientNotes,
      warmCallNotesText: warmCallNotes,
      passoffInstructions,
      timeZone: timezone,
    };
    if (calendlyUrl) {
      updates.calendlyUrl = calendlyUrl;
      updates.enableCalendly = 'TRUE';
    }
    if (forwardingEmail) {
      updates.notifyEmail = forwardingEmail;
      updates.enableForward = 'TRUE';
    }
    if (forwardingName) {
      updates.contactFirstName = forwardingName.split(' ')[0];
    }
    if (ghlLocationId) {
      updates.ghlLocationId = ghlLocationId;
    }
    if (cost) {
      updates.leadCost = cost.replace(/[^0-9.]/g, '');
    }

    // Update local state
    const client = state.clients.find(c => c.id === m.clientId);
    Object.assign(updates, callSheetOnboardingUpdates(val, client, servicesOffered));
    if (client) Object.assign(client, updates);

    // Save to Supabase
    pendingWrites.value++;
    try {
      await sbBatchUpdateClients([{ id: m.clientId, ...camelToSnake(updates) }]);
    } finally {
      pendingWrites.value--;
    }

    // Push enriched data to Client Info Sheet (fire-and-forget)
    if (client) {
      const row = [
        str(client.name),
        str(forwardingName || client.contactFirstName || ''),
        str(forwardingEmail || client.notifyEmail || ''),
        '',
        '',
        timezone,
        serviceArea,
        '',
        calendlyUrl,
        str(forwardingEmail || client.notifyEmail || ''),
      ];
      invokeEdgeFunction('push-lead-tracker', {
        action: 'write-row',
        sheetId: CLIENT_INFO_SHEET_ID,
        sheetName: 'Client Tracker',
        row,
      }).catch(e => console.error('Client Info sheet update failed:', e));
    }

    state.onboardingModal = null;
    showToast('Onboarding data saved for ' + m.clientName, 'success');
    render();
  } catch (e) {
    m.saving = false;
    render();
    showToast('Save failed: ' + e.message, 'error');
  }
}

window.parseOnboardingDoc = parseOnboardingDoc;
window.renderOnboardingModal = renderOnboardingModal;
window.saveOnboardingData = saveOnboardingData;

// Restoring undoes what offboarding did to the CRM record AND rebuilds the
// Smartlead portal, which offboarding deletes outright.
//
// The portal comes back with the same login: crm-smartlead-client uses one
// shared password for every client portal by design, so there is nothing to
// store at offboard time and nothing to look up here.
//
// Campaigns and inboxes are deliberately NOT handled — offboarding leaves those
// to a person (which inboxes return to the reserve pool, and when, is a
// judgement call), so the confirm says so rather than implying a full undo.
window.restoreClient = async function(clientId) {
  const c = state.clients.find(x => str(x.id) === str(clientId));
  if (!c) return;
  if (!confirm(
    `Restore ${c.name} to active clients?\n\n` +
    `This brings back their board column, billing and Smartlead portal (same login as before).\n\n` +
    `Smartlead campaigns and inboxes are not restored — those were paused by hand and need a person.`
  )) return;

  c.status = 'active';
  render();
  const { error } = await checked(supabase.from('clients').update({ status: 'active' }).eq('id', clientId));
  if (error) {
    showToast('Restore failed: ' + error.message, 'error');
    c.status = 'inactive';
    render();
    return;
  }
  clearClientEnd(clientId);
  c.endedOn = null;
  c.endReason = null;

  // The client is already restored by this point. A Smartlead outage must not
  // undo that — report the portal separately and leave the Settings "Create
  // Portal" button as the retry.
  if (str(c.smartleadClientId)) {
    showToast(`${c.name} restored`, 'success');
    return;
  }
  showToast(`${c.name} restored — rebuilding their Smartlead portal…`, 'success');
  try {
    const { createSmartleadPortal } = await import('./smartlead-portal.js?v=20270101210635');
    const r = await createSmartleadPortal(c);
    render();
    // crm-smartlead-client writes the id onto the clients row itself, with a
    // service key — no second write from here. But that write-back is designed
    // never to fail the request, so it reports whether it landed, and a silent
    // miss would leave the portal orphaned from the CRM.
    if (r.storedOnCrm === false) {
      showToast(`${c.name}: portal is back (id ${r.clientId}) but did not save to their row — ${r.storeNote || 'unknown reason'}`, 'error');
    } else {
      showToast(
        r.existed
          ? `${c.name}: portal already existed — relinked it (id ${r.clientId})`
          : `${c.name}: portal rebuilt — login ${r.email}, password in Slack`,
        'success',
      );
    }
  } catch (e) {
    showToast(`${c.name} is restored, but the Smartlead portal failed: ${e?.message || e}. Use Create Portal on their row to retry.`, 'error');
  }
};

// Manual portal creation, for clients signed before the Won modal did it. The
// confirm is deliberate: Smartlead has no delete endpoint, so a portal made by
// mistake — or against the wrong address — is permanent.
window.createClientPortal = async function(clientId) {
  const c = state.clients.find(x => str(x.id) === str(clientId));
  if (!c) return;
  const { portalEmail, createSmartleadPortal } = await import('./smartlead-portal.js?v=20270101210635');
  const email = portalEmail(c);
  if (!email) { showToast('Add a contact email for this client first', 'error'); return; }
  if (!confirm(`Create a Smartlead portal for ${c.name}?\n\nLogin: ${email}\n\nSmartlead has no way to delete a client portal, so this cannot be undone.`)) return;
  try {
    const r = await createSmartleadPortal(c);
    render();
    if (r.existed) showToast(`${c.name} already had a portal — linked it (id ${r.clientId})`, 'success');
    else showToast(`Portal created for ${c.name} — password is on their Settings row and in Slack`, 'success');
  } catch (e) {
    showToast('Portal failed: ' + (e?.message || e), 'error');
  }
};

// Manual tag creation — the Won modal's tags step, for when it failed and the
// modal was closed. Idempotent server-side (matches before it creates).
window.createClientTags = async function(clientId, btn) {
  const c = state.clients.find(x => str(x.id) === str(clientId));
  if (!c) return;
  if (btn) { btn.disabled = true; btn.textContent = 'Working…'; }
  try {
    const r = await invokeEdgeFunction('create-smartlead-tags', { clientName: c.name });
    if (r?.error) throw new Error(r.error);
    showToast(`SmartLead tags ready: ${(r.tags || []).map(t => t.name).join(', ')}`, 'success');
  } catch (e) {
    showToast('SmartLead tags failed: ' + (e?.message || e), 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Create SmartLead tags'; }
  }
};

// The Won modal's cold-calling step, for a client won without the tick or whose
// step failed after the modal closed. Idempotent server-side per client.
window.orderColdCallInbox = async function(clientId, btn) {
  const c = state.clients.find(x => str(x.id) === str(clientId));
  if (!c) return;
  if (!str(c.website).trim()) { showToast('Add the client\'s website first — the new domain forwards there', 'error'); return; }
  if (!confirm(`Buy a contact@ .info cold-calling inbox for ${c.name}?\n\n~$4 domain + $3/month mailbox. It goes live in Zapmail and SmartLead on its own over the next hour or two.`)) return;
  if (btn) { btn.disabled = true; btn.textContent = 'Ordering…'; }
  try {
    const { createColdCallInbox } = await import('./cold-call-inbox.js?v=20270101210635');
    const r = await createColdCallInbox(c);
    render();
    showToast(`${r.existed ? 'Already ordered' : 'Ordered'}: ${r.email} — live in ~1–3h, then warming up`, 'success');
  } catch (e) {
    showToast('Cold-calling inbox failed: ' + (e?.message || e), 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Order contact@ .info inbox'; }
  }
};

window.deactivateClient = async function(clientId) {
  const c = state.clients.find(x => str(x.id) === str(clientId));
  if (!c) return;
  // Level 07 needs the last day of service and why — asked here, the one
  // moment they are known (client-end.js). The picker writes the row.
  showClientEndPicker(clientId, { onDone: () => render() });
};
