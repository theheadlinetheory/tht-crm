// ═══════════════════════════════════════════════════════════
// API — API layer (Google Sheets calls + Supabase CRUD)
// ═══════════════════════════════════════════════════════════
import { API_URL } from './config.js?v=20261231100400';
import { supabase } from './supabase-client.js?v=20261231100400';
import { callEdgeFunction } from './edge-auth.js?v=20261231100400';
import { applyRealtimeUpdate, createRealtimeQueue } from './realtime-merge.js?v=20261231100400';
import { selectAllPages } from './paging.js?v=20261231100400';
import { requireRows, checked, NotSavedError } from './write-safety.js?v=20261231100400';
import { notSaved } from './not-saved.js?v=20261231100400';
import { reportError } from './error-report.js?v=20261231100400';
import { createBackoff, singleFlight, withTimeout } from './sync-control.js?v=20261231100400';
import { legacyArchiveArgs, requireArchived, requireRestored, bulkArchiveOutcome, archiveWithVersion } from './archive-core.js?v=20261231100400';
import { readStoppedPassoffs } from './passoff-core.js?v=20261231100400';
import { dealsVersion } from './state.js?v=20261231100400';
import { ghlSetUp } from './ghl-config.js?v=20261231100400';
export { supabase };
import { state, store, pendingWrites, failedWriteQueue, pendingDealFields, deletedDealIds, deletedActivityIds, completedActivityIds, deletedClientIds, inFlightActivityIds } from './app.js?v=20261231100400';
import { render, refreshModal } from './render.js?v=20261231100400';

// Cached auth check — populated lazily on first initialSync to avoid circular import
let _cachedIsAdmin = null;

/** @deprecated Use Supabase CRUD helpers (sb*) for data operations. Kept for server-side operations that will become Edge Functions. */
export async function apiGet(action){
  try {
    const r=await fetch(API_URL+"?action="+action, {redirect:"follow"});
    const text=await r.text();
    try { return JSON.parse(text); } catch(e) { console.warn("Parse error:",text.slice(0,200)); return null; }
  }
  catch(e){ console.warn("API GET error:",e); return null; }
}

/** @deprecated Use Supabase CRUD helpers (sb*) for data operations. Kept for server-side operations that will become Edge Functions. */
export async function apiPost(action,data,retries=2){
  for(let attempt=0; attempt<=retries; attempt++){
    try {
      const r=await fetch(API_URL,{method:"POST",redirect:"follow",headers:{"Content-Type":"text/plain"},body:JSON.stringify({action,data})});
      const text=await r.text();
      try {
        const parsed=JSON.parse(text);
        if(parsed && parsed.error) return parsed;
        if(parsed) return parsed;
      } catch(e) {}
      if(attempt<retries){ await new Promise(ok=>setTimeout(ok,800*(attempt+1))); continue; }
      return null;
    } catch(e){
      console.warn("API POST error (attempt "+(attempt+1)+"):",e);
      if(attempt<retries){ await new Promise(ok=>setTimeout(ok,800*(attempt+1))); continue; }
      return null;
    }
  }
}

// ─── Centralized Error Handling ───

function showToast(msg, type = 'error') {
  let el = document.getElementById('api-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'api-toast';
    document.body.appendChild(el);
  }
  const bg = type === 'error' ? '#dc2626' : type === 'success' ? '#059669' : '#d97706';
  el.style.cssText = `position:fixed;bottom:20px;right:20px;background:${bg};color:#fff;padding:10px 16px;border-radius:8px;font-size:13px;font-weight:600;z-index:99999;box-shadow:0 4px 12px rgba(0,0,0,.3);transition:opacity .3s;opacity:1`;
  el.textContent = msg;
  clearTimeout(el._fadeTimer);
  el._fadeTimer = setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 400); }, 5000);
}

export { showToast };
export const showSaveError = (msg) => showToast(msg, 'error');

// quiet: the caller retries further and raises the notice itself after its last try.
async function sbCall(fn, { retries = 1, label = 'Operation', quiet = false } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      console.warn(`${label} failed (attempt ${attempt + 1}):`, e.message);
      if (attempt < retries && !e.notSaved) {
        await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }
      // A failed save stays on screen until dismissed; a failed load is a passing toast.
      if (label.startsWith('Load')) { showToast(`${label} failed: ${e.message}`, 'error'); reportError('load_failed', e, { op: label }); }
      else if (!quiet) notSaved(label, e);
      throw e;
    }
  }
}

export { sbCall };

export async function retryFailedWrites(){
  if(failedWriteQueue.length===0) return;
  const batch=[...failedWriteQueue];
  failedWriteQueue.length=0;
  for(const item of batch){
    try {
      const res=await apiPost(item.action,item.data);
      if(!res||res.error){
        if(Date.now()-item.ts < 300000) failedWriteQueue.push(item);
        else console.error('Dropping failed write after 5min:',item);
      }
    } catch(e){ if(Date.now()-item.ts < 300000) failedWriteQueue.push(item); }
  }
}

export async function syncFromSheet(){
  if(state.selectedDeal) return;
  if(state.showNew) return;
  if(state.showAddClient) return;
  if(pendingWrites.value > 0) return;
  await retryFailedWrites();
  state.syncing=true; render();
  const data=await apiGet("get_all");
  if(data && !data.error){
    if(data.deals && Array.isArray(data.deals)) {
      state.deals=data.deals.filter(d=>!deletedDealIds.has(String(d.id)));
      state.deals.forEach(d=>{
        Object.keys(d).forEach(k=>{
          if(d[k]!=null && typeof d[k]!=='string') d[k]=String(d[k]);
        });
        if(d.phone && (d.phone.includes('#ERROR') || d.phone.includes('ERROR'))) d.phone='';
        if(d.pipeline==='Client Leads') d.pipeline='Client';
        if(d.value==='0') d.value='';
        if(d.bookedDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.bookedDate)) d.bookedDate='';
        const pending=pendingDealFields[String(d.id)];
        if(pending) Object.assign(d, pending);
      });
    }
    if(data.activities && Array.isArray(data.activities)) {
      state.activities=data.activities.filter(a=>!deletedActivityIds.has(String(a.id)));
      state.activities.forEach(a=>{
        Object.keys(a).forEach(k=>{
          if(k==='done'){ a[k]=(a[k]===true||a[k]==='true'||a[k]==='TRUE'); return; }
          if(a[k]!=null && typeof a[k]!=='string') a[k]=String(a[k]);
        });
        if(completedActivityIds.has(String(a.id)) && !a.done){
          a.done=true;
          if(!a.completedAt) a.completedAt=new Date().toISOString();
        }
      });
    }
    if(data.clients && Array.isArray(data.clients) && data.clients.length>0){
      state.clients=data.clients.filter(c => !deletedClientIds.has(String(c.id)));
    }
    if(data.appointments && Array.isArray(data.appointments)){
      const { getToday } = await import('./utils.js?v=20261231100400');
      state.appointments=data.appointments;
      state.appointments.forEach(a=>{
        Object.keys(a).forEach(k=>{ if(a[k]!=null && typeof a[k]!=='string') a[k]=String(a[k]); });
        if(a.apptDate && !/^\d{4}-\d{2}-\d{2}$/.test(a.apptDate)){
          try{
            const isoMatch=a.apptDate.match(/^(\d{4}-\d{2}-\d{2})/);
            if(isoMatch){ a.apptDate=isoMatch[1]; }
            else { const d=new Date(a.apptDate); if(!isNaN(d.getTime())) a.apptDate=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); else a.apptDate=''; }
          }catch(e){ a.apptDate=''; }
        }
        if(a.apptTime && !/^\d{2}:\d{2}$/.test(a.apptTime)){
          const tmMatch=a.apptTime.match(/(\d{2}):(\d{2})/);
          if(tmMatch){ a.apptTime=tmMatch[1]+':'+tmMatch[2]; }
          else { a.apptTime=''; }
        }
      });
      state.appointments=state.appointments.filter(a=>a.apptDate && /^\d{4}-\d{2}-\d{2}$/.test(a.apptDate));
      const todayStr=getToday();
      const past=state.appointments.filter(a=>a.apptDate && a.apptDate<todayStr);
      for(const p of past){
        state.appointments=state.appointments.filter(a=>a.id!==p.id);
        sbDeleteAppointment(p.id, { missingOk: true }).catch(()=>{}); // housekeeping: another tab may have done it
      }
    }
    // Settings now loaded from Supabase in initialSync() — skip Apps Script settings
    // Prune deleted-ID caches
    if(data.deals && deletedDealIds.size){
      const serverDealIds=new Set(data.deals.map(d=>String(d.id)));
      for(const id of deletedDealIds){ if(!serverDealIds.has(id)) deletedDealIds.delete(id); }
      localStorage.setItem('tht_deletedDeals',JSON.stringify([...deletedDealIds]));
    }
    if(data.activities && deletedActivityIds.size){
      const serverActIds=new Set(data.activities.map(a=>String(a.id)));
      for(const id of deletedActivityIds){ if(!serverActIds.has(id)) deletedActivityIds.delete(id); }
      localStorage.setItem('tht_deletedActs',JSON.stringify([...deletedActivityIds]));
    }
    if(data.activities && completedActivityIds.size){
      for(const id of completedActivityIds){
        const serverAct=data.activities.find(a=>String(a.id)===id);
        if(serverAct && (serverAct.done===true||serverAct.done==='true'||serverAct.done==='TRUE')){
          completedActivityIds.delete(id);
        }
        if(!serverAct && deletedActivityIds.has(id)) completedActivityIds.delete(id);
      }
      localStorage.setItem('tht_completedActs',JSON.stringify([...completedActivityIds]));
    }
    if(data.clients && deletedClientIds.size){
      const serverClientIds=new Set(data.clients.map(c=>String(c.id)));
      for(const id of deletedClientIds){ if(!serverClientIds.has(id)) deletedClientIds.delete(id); }
    }
    state.synced=true;
    state.loadFailed=false;
    // Run service area checks in background (all roles — clients need maps too)
    // Re-render after checks complete to show badges/maps
    const { runServiceAreaChecks } = await import('./maps.js?v=20261231100400');
    runServiceAreaChecks().then(() => render()).catch(e => console.warn('Service area checks failed:', e));
    // Pre-load archive
    const { isStaff } = await import('./auth.js?v=20261231100400');
    if(isStaff() && !state.archiveLoaded){
      const { loadArchive } = await import('./archive.js?v=20261231100400');
      loadArchive(true);
    }
  } else {
    if(state.deals.length===0){
      const { getTestData } = await import('./config.js?v=20261231100400');
      const { TEST_DEALS, TEST_ACTIVITIES, TEST_CLIENTS } = getTestData();
      state.deals=[...TEST_DEALS];
      state.activities=[...TEST_ACTIVITIES];
      state.clients=[...TEST_CLIENTS];
      state.loadFailed=true;
    }
  }
  state.syncing=false;
  if(state.selectedDeal){
    const freshDeal=state.deals.find(d=>String(d.id)===String(state.selectedDeal.id));
    if(freshDeal) state.selectedDeal=freshDeal;
    refreshModal();
  } else {
    render();
  }
}

// ─── Reply Polling ───
// Reply detection: edge function checks SmartLead message history for new replies.
// Supabase realtime propagates has_new_reply changes to the frontend.
// openDeal() clears the flag via sbUpdateDeal.
export async function pollReplyStatus(){}
// The check-replies edge function is invoked by pg_cron on the CRM project
// (every 5 min, with a job lock), never from the browser — see app.js.

// ─── Field Normalization (snake_case ↔ camelCase) ───

const FIELD_MAP = {
  sl_lead_id: 'slLeadId',
  sl_campaign_id: 'slCampaignId',
  campaign_name: 'campaignName',
  lead_category: 'leadCategory',
  created_at: 'createdDate',
  updated_at: 'lastUpdated',
  smartlead_url: 'smartleadUrl',
  smartlead_client_id: 'smartleadClientId',
  forwarded_at: 'forwardedAt',
  email_body: 'emailBody',
  mobile_phone: 'mobilePhone',
  phone_line_type: 'phoneLineType',
  mobile_phone_line_type: 'mobilePhoneLineType',
  pushed_to_tracker: 'pushedToTracker',
  pushed_to_client_sheet: 'pushedToClientSheet',
  pushed_to_ghl: 'pushedToGhl',
  ghl_location_id: 'ghlLocationId',
  ghl_api_key: 'ghlApiKey',
  ghl_pipeline_id: 'ghlPipelineId',
  ghl_stage_id: 'ghlStageId',
  client_sheet_id: 'clientSheetId',
  has_inbox_mgmt: 'hasInboxMgmt',
  setup_fee_total: 'setupFeeTotal',
  setup_fee_deposit: 'setupFeeDeposit',
  setup_fee_spread_count: 'setupFeeSpreadCount',
  setup_fee_leads_billed: 'setupFeeLeadsBilled',
  onboarding_doc_url: 'onboardingDocUrl',
  onboarding_parsed_at: 'onboardingParsedAt',
  auto_followup_started_at: 'autoFollowupStartedAt',
  client_stage: 'clientStage',
  booked_date: 'bookedDate',
  booked_time: 'bookedTime',
  cal_name: 'calName',
  cal_email: 'calEmail',
  cal_notes: 'calNotes',
  deal_id: 'dealId',
  due_date: 'dueDate',
  day_label: 'dayLabel',
  scheduled_time: 'scheduledTime',
  completed_at: 'completedAt',
  notify_email: 'notifyEmail',
  notify_phone: 'notifyPhone',
  sms_enabled: 'smsEnabled',
  calendly_url: 'calendlyUrl',
  enable_auto_forward: 'enableAutoForward',
  lead_cost: 'leadCost',
  contact_first_name: 'contactFirstName',
  contact_last_name: 'contactLastName',
  service_area_url: 'serviceAreaUrl',
  service_area_polygons: 'serviceAreaPolygons',
  service_area_variants: 'serviceAreaVariants',
  enable_forward: 'enableForward',
  enable_calendly: 'enableCalendly',
  enable_copy_info: 'enableCopyInfo',
  enable_tracker: 'enableTracker',
  enable_passoff: 'enablePassoff',
  enable_crm_link: 'enableCrmLink',
  checkin_confirm_email: 'checkinConfirmEmail',
  time_zone: 'timeZone',
  deal_name: 'dealName',
  queued_at: 'queuedAt',
  rerun_after: 'rerunAfter',
  sent_at: 'sentAt',
  rerun_days: 'rerunDays',
  original_data: 'originalData',
  archived_at: 'archivedAt',
  archive_status: 'archiveStatus',
  client_name: 'clientName',
  lead_name: 'leadName',
  appt_date: 'apptDate',
  appt_time: 'apptTime',
  owner_override: 'ownerOverride',
  has_new_reply: 'hasNewReply',
  has_new_text: 'hasNewText',
  booked_for: 'bookedFor',
  booked_timezone: 'bookedTimezone',
  prefill_name: 'prefillName',
  prefill_email: 'prefillEmail',
  prefill_notes: 'prefillNotes',
  reply_msg_count: 'replyMsgCount',
  notify_emails: 'notifyEmails',
  client_standing: 'clientStanding',
  ended_on: 'endedOn',
  ended_by: 'endedBy',
  end_reason: 'endReason',
  end_notes: 'endNotes',
  source_stage: 'sourceStage',
  queued_date: 'queuedDate',
  rerun_date: 'rerunDate',
  follow_up_date: 'followUpDate',
  blocked_by_client: 'blockedByClient',
  job_title: 'jobTitle',
  linkedin_url: 'linkedinUrl',
  lead_source: 'leadSource',
  aimfox_lead_id: 'aimfoxLeadId',
  aimfox_url: 'aimfoxUrl',
  ghl_contact_id: 'ghlContactId',
  ghl_conversation_id: 'ghlConversationId',
  passoff_instructions: 'passoffInstructions',
  passoff_lead_message: 'passoffLeadMessage',
  cold_call_client: 'coldCallClient',
  sdr_email: 'sdrEmail',
  cold_calling: 'coldCalling',
  call_transcript: 'callTranscript',
  passoff_sent_at: 'passoffSentAt',
  booking_sms_sent_at: 'bookingSmsSentAt',
  home_base: 'homeBase',
  campaign_keywords: 'campaignKeywords',
  client_notes: 'clientNotes',
  warm_call_notes_text: 'warmCallNotesText',
  managed_properties: 'managedProperties',
  calendar_id: 'calendarId',
  calendar_group: 'calendarGroup', // clients sharing one person's calendar (shared-calendar.js)
  work_start: 'workStart',
  work_end: 'workEnd',
  suggested_updates: 'suggestedUpdates',
  contact2: 'contact2',
  contact3: 'contact3',
  phone2: 'phone2',
  phone3: 'phone3',
  title2: 'title2',
  title3: 'title3',
  deal_id: 'dealId',
  lead_email: 'leadEmail',
  lead_cost: 'leadCost',
  date_added: 'dateAdded',
  date_passed: 'datePassed', // pass_offs — without this the Date column and the date filter see undefined
  paid_status: 'paidStatus',
  date_paid: 'datePaid',
  payment_link: 'paymentLink',
  callback_status: 'callbackStatus',
  invoice_emailed_at: 'invoiceEmailedAt',
  dispute_status: 'disputeStatus',
  dispute_reason: 'disputeReason',
  dispute_at: 'disputeAt',
  sheet_row: 'sheetRow',
  stripe_customer_id: 'stripeCustomerId',
  stripe_invoice_id: 'stripeInvoiceId',
  stripe_invoice_item_id: 'stripeInvoiceItemId',
  payment_terms: 'paymentTerms',
  auto_charge: 'autoCharge',
  invoice_emails: 'invoiceEmails',
  invoice_contact_first_name: 'invoiceContactFirstName',
  weekly_update_emails: 'weeklyUpdateEmails',
  weekly_update_greeting: 'weeklyUpdateGreeting',
  weekly_update_group: 'weeklyUpdateGroup',
  cold_call_email: 'coldCallEmail',
  client_phone: 'clientPhone',
  availability_rules: 'availabilityRules',
  county_pricing: 'countyPricing',
  pushed_to_demo_tracker: 'pushedToDemoTracker',
  call_date: 'callDate',
  call_time: 'callTime',
  call_type: 'callType',
  show_status: 'showStatus',
  date_booked: 'dateBooked',
  booked_by: 'bookedBy',
  services: 'services',
  gmail_thread_id: 'gmailThreadId',
  forward_name: 'forwardName',
  service_area_cities: 'serviceAreaCities',
  other_contacts: 'otherContacts',
  activated_date: 'activatedDate',
  billing_model: 'billingModel',
  monthly_retainer: 'monthlyRetainer',
  retainer_currency: 'retainerCurrency',
  launch_date: 'launchDate',
  agreement_type: 'agreementType',
  prepaid_months: 'prepaidMonths',
  renewal_day: 'renewalDay',
  initial_term_length: 'initialTermLength',
  initial_term_unit: 'initialTermUnit',
  retainer_last_billed: 'retainerLastBilled',
  invoice_id: 'invoiceId',
  invoice_amount: 'invoiceAmount',
  invoice_currency: 'invoiceCurrency',
  invoice_url: 'invoiceUrl',
  invoiced_at: 'invoicedAt',
  invoice_status: 'invoiceStatus',
  invoice_number: 'invoiceNumber',
  invoice_pdf_url: 'invoicePdfUrl',
};

const REVERSE_FIELD_MAP = {};
for (const [snake, camel] of Object.entries(FIELD_MAP)) {
  REVERSE_FIELD_MAP[camel] = snake;
}

const BOOLEAN_FIELDS = new Set(['done', 'hasNewReply', 'hasNewText']);

export function normalizeRow(row) {
  const normalized = {};
  for (const [key, value] of Object.entries(row)) {
    const camelKey = FIELD_MAP[key] || key;
    if (BOOLEAN_FIELDS.has(camelKey)) {
      normalized[camelKey] = (value === true || value === 'true' || value === 'TRUE');
    } else if (value !== null && typeof value === 'object') {
      normalized[camelKey] = value;
    } else {
      normalized[camelKey] = value != null ? String(value) : '';
    }
  }
  return normalized;
}

// aimfox_lead_id has a unique index (where not null): a second '' collides, which is why archive restores failed.
const NULLABLE_COLS = new Set(['completed_at','invoice_emailed_at','dispute_at','scheduled_time','created_at','updated_at','forwarded_at','pushed_to_tracker','pushed_to_client_sheet','pushed_to_ghl','queued_at','rerun_after','sent_at','archived_at','value','lead_cost','lead_email','rerun_days','booked_date','booked_time','appt_time','follow_up_date','blocked_by_client','onboarding_parsed_at','date_paid','paid_status','invoice','payment_link','callback_status','notes','sheet_row','stripe_customer_id','stripe_invoice_id','stripe_invoice_item_id','payment_terms','client_phone','auto_followup_started_at','booking_sms_sent_at','setup_fee_total','setup_fee_deposit','setup_fee_spread_count','setup_fee_leads_billed','monthly_retainer','launch_date','prepaid_months','renewal_day','initial_term_length','initial_term_unit','retainer_last_billed','activated_date','invoice_amount','invoiced_at','aimfox_lead_id','sdr_email']);

export function camelToSnake(obj) {
  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    const snakeKey = REVERSE_FIELD_MAP[key] || key;
    result[snakeKey] = (value === '' && NULLABLE_COLS.has(snakeKey)) ? null : value;
  }
  return result;
}

// ─── Supabase Initial Sync & Realtime ───

// When the last full sync finished, and whether one was skipped because a card was open: closing the card
// runs the skipped one at once instead of up to 2 minutes later (rep "ghosts", Dec 2026).
let _lastSyncAt = 0;
let _syncMissed = false;
export const msSinceLastSync = () => Date.now() - _lastSyncAt;
export function catchUpSync() {
  if (!_syncMissed) return;
  _syncMissed = false;
  initialSync(false);
}
// A read that never answers ends the run after this long (the first load gets longer: it has nothing to show yet).
const SYNC_TIMEOUT_MS = 60000, STARTUP_TIMEOUT_MS = 180000;
// One re-read at a time: callers that arrive during one share the next.
export const initialSync = singleFlight(runSync);
async function runSync(isStartup) {
  // A hidden tab reads nothing; it catches up when it is looked at again (app.js).
  if (!isStartup && typeof document !== 'undefined' && document.hidden) { _syncMissed = true; return; }
  // Sync guards — skip if writes are in-flight or modal is open (except on first load)
  if (!isStartup) {
    if (state.selectedDeal || state.showNew || state.showAddClient || pendingWrites.value > 0) { _syncMissed = true; return; }
  }
  _syncMissed = false;
  const syncStartedAt = Date.now();
  try {
    state.syncing = true;
    if (isStartup || !selfManagedTabActive()) render(); // background sync must not rebuild the weekly tab
    const [deals, activities, clients, appointments, trackerEntries, demoEntries, passOffs, savedSettings, stoppedPassoffs] = await withTimeout(Promise.all([
      sbGetDeals(), sbGetActivities(), sbGetClients({ light: !isStartup }), sbGetAppointments(), sbGetTrackerEntries(), sbGetDemoEntries(), sbGetPassOffs(), sbLoadSettings(), sbGetStoppedPassoffs()
    ]), isStartup ? STARTUP_TIMEOUT_MS : SYNC_TIMEOUT_MS);
    // Guard: if background sync returns drastically fewer deals, keep old data
    if (!isStartup && state.deals.length > 10 && (!deals || deals.length < state.deals.length * 0.5)) {
      console.warn(`[Sync] Deals dropped from ${state.deals.length} to ${deals?.length ?? 0} — keeping old data`);
      state.syncing = false;
      if (isStartup || !selfManagedTabActive()) render();
      return;
    }
    // Apply settings from Supabase if available
    if (savedSettings && Object.keys(savedSettings).length > 0) {
      const { applySettings } = await import('./settings.js?v=20261231100400');
      applySettings(savedSettings);
    }
    state.deals = (deals || []).map(normalizeRow);
    const freshActivities = activities.map(normalizeRow);
    const freshIds = new Set(freshActivities.map(a => String(a.id)));
    const recentCutoff = Date.now() - 60000;
    const preserved = state.activities.filter(a => {
      if (freshIds.has(String(a.id))) return false;
      if (inFlightActivityIds.has(String(a.id))) return true;
      if (a.createdDate && new Date(a.createdDate).getTime() > recentCutoff) return true;
      return false;
    });
    state.activities = [...freshActivities, ...preserved];
    state.clients = keepPolygons(clients.map(normalizeRow), state.clients);
    _lastSyncAt = Date.now();
    // Cache isAdmin for use in synchronous realtime handler
    if (!_cachedIsAdmin) {
      const { isAdmin: _isAdmin } = await import('./auth.js?v=20261231100400');
      _cachedIsAdmin = _isAdmin;
    }
    // Strip sensitive GHL credentials for non-admin users but preserve a flag
    if (!_cachedIsAdmin()) {
      state.clients.forEach(c => {
        c.ghlConfigured = ghlSetUp(c);
        delete c.ghlApiKey; delete c.ghlLocationId;
      });
    }
    state.appointments = (appointments || []).map(normalizeRow);
    state.trackerEntries = (trackerEntries || []).map(normalizeRow);
    state.trackerLoaded = true;
    state.demoEntries = (demoEntries || []).map(normalizeRow);
    state.passOffs = (passOffs || []).map(normalizeRow);
    state.passOffsLoaded = true;
    state.stoppedPassoffs = stoppedPassoffs;

    // Normalize deal fields
    for (const d of state.deals) {
      if (d.phone && (d.phone.includes('#ERROR') || d.phone.includes('ERROR'))) d.phone = '';
      if (d.pipeline === 'Client Leads') d.pipeline = 'Client';
      if (d.value === '0') d.value = '';
      if (d.bookedDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.bookedDate)) d.bookedDate = '';
      const pending = pendingDealFields[String(d.id)];
      if (pending) Object.assign(d, pending);
    }

    // Clean up deletedDealIds for deals that were restored (exist in DB again)
    if (deletedDealIds.size) {
      const fetchedDealIds = new Set(state.deals.map(d => String(d.id)));
      for (const id of deletedDealIds) {
        if (fetchedDealIds.has(id)) deletedDealIds.delete(id);
      }
      localStorage.setItem('tht_deletedDeals', JSON.stringify([...deletedDealIds]));
    }

    // Apply deletion guards
    state.deals = state.deals.filter(d => !deletedDealIds.has(String(d.id)));
    state.activities = state.activities.filter(a => !deletedActivityIds.has(String(a.id)));

    // Apply completed status guards
    for (const a of state.activities) {
      if (completedActivityIds.has(String(a.id)) && !a.done) {
        a.done = true;
        if (!a.completedAt) a.completedAt = new Date().toISOString();
      }
    }

    // Prune activity caches — remove IDs for activities no longer in server data
    const fetchedActIds = new Set(freshActivities.map(a => String(a.id)));
    if (deletedActivityIds.size) {
      for (const id of deletedActivityIds) {
        if (!fetchedActIds.has(id)) deletedActivityIds.delete(id);
      }
      localStorage.setItem('tht_deletedActs', JSON.stringify([...deletedActivityIds]));
    }
    if (completedActivityIds.size) {
      for (const id of completedActivityIds) {
        if (!fetchedActIds.has(id)) completedActivityIds.delete(id);
      }
      localStorage.setItem('tht_completedActs', JSON.stringify([...completedActivityIds]));
    }

    // Replay any pending activities from write-ahead log
    if (isStartup) {
      import('./activities.js?v=20261231100400').then(m => m.replayPendingActivities && m.replayPendingActivities()).catch(() => {});
    }

    // Realtime events received before these reads started are already in this snapshot.
    _rtQueue.markSynced(syncStartedAt);
    dealsVersion.value++;

    state.synced = true;
    state.loadFailed = false;
    state.syncing = false;
    if (isStartup || !selfManagedTabActive()) render();

    // Run service area checks in background, re-render when done
    const { runServiceAreaChecks } = await import('./maps.js?v=20261231100400');
    runServiceAreaChecks().then(() => { if (isStartup || !selfManagedTabActive()) render(); }).catch(e => console.warn('Service area checks failed:', e));
  } catch (e) {
    console.error('Initial sync failed:', e);
    reportError('sync_failed', e, { startup: !!isStartup });
    // Only the startup load may put up "Failed to load CRM". One failed background sync used to
    // replace a working board with that screen for every SDR at once; now it keeps the data it
    // already has and says so (Tim, 2026-11-12).
    if (!isStartup && state.synced && !state.loadFailed) {
      state.syncing = false;
      showToast('Background sync failed — showing the last loaded data. It retries in 2 minutes.', 'warning');
      if (!selfManagedTabActive()) render();
      return;
    }
    state.loadFailed = true;
    state.loadError = e?.message || String(e);
    state.synced = true;
    state.syncing = false;
    render(); // always surface a load failure, even on the weekly tab
  }
}

// ─── Realtime event queue & debounced render ───
let _realtimeRenderTimer = null;  // debounce timer for batching rapid renders

// A pass-off generate/revise/send is running (contract C3, set by passoff.js).
const crmBusy = () => (typeof window !== 'undefined' && window.__crmBusy > 0);

// Which tables' events must wait. Deals and activities wait while a card is open or a pass-off
// request runs: applying them swapped the row object under the open card (Tim, 2026-11-12).
function realtimeGuarded(table) {
  if (table === 'deals') return pendingWrites.value > 0 || !!state.selectedDeal || state.showNew || state.showAddClient || crmBusy();
  if (table === 'activities') return pendingWrites.value > 0 || !!state.selectedDeal || crmBusy();
  if (table === 'clients') return pendingWrites.value > 0;
  return false;
}
const _rtQueue = createRealtimeQueue({ isGuarded: realtimeGuarded, apply: (table, payload) => applyRealtimeEvent(table, payload) });

// Tabs that own their own screen and must NOT be rebuilt by a background
// event. A full innerHTML re-render throws away scroll position and any open
// panel, which reads as the page "glitching" — or, on a long grid, as being
// yanked back to the top every few seconds.
//   - Weekly Updates: a live editing surface (drafts, textareas, manual resize).
//   - Analysis: a wide scrollable grid whose numbers come from an explicit,
//     manual pull. A deal or reply landing elsewhere cannot change anything on
//     it, so re-rendering only costs the user their place.
// Both re-render from their own actions, and leaving/returning renders fresh.
function selfManagedTabActive() {
  return state.pipeline === 'client_leads' &&
    (state.clientLeadsSubTab === 'weekly_updates' ||
     // The Meetings view has no run to disturb, so it re-renders live on tracker changes.
     (state.clientLeadsSubTab === 'analysis' && state.analysisPeriod !== 'meetings'));
}
function debouncedRealtimeRender() {
  if (selfManagedTabActive()) return;        // don't disturb a self-managed tab
  if (_realtimeRenderTimer) return;          // already scheduled
  _realtimeRenderTimer = setTimeout(function tick() {
    // Contract C3: no full re-render of an open card while a save or pass-off request is in
    // flight — it reset the card's buttons mid-request. Try again shortly (Tim, 2026-11-12).
    if (state.selectedDeal && (crmBusy() || pendingWrites.value > 0)) { _realtimeRenderTimer = setTimeout(tick, 500); return; }
    _realtimeRenderTimer = null;
    render();
  }, 150);                                    // batch renders within 150ms window
}

export function flushRealtimeQueue() {
  if (!_rtQueue.length) return;
  // Guarded tables (an open card, a write or pass-off request in flight) stay queued.
  if (_rtQueue.flush() && !selfManagedTabActive()) render(); // state stays fresh; skip the disruptive re-render
}

function onRealtime(table, payload) {
  if (_rtQueue.receive(table, payload, Date.now())) debouncedRealtimeRender();
}

let _resubscribeTimer = null;
const nextReconnectDelay = createBackoff();
function scheduleResubscribe() {
  if (_resubscribeTimer) return;
  _resubscribeTimer = setTimeout(async () => {
    _resubscribeTimer = null;
    console.warn('[Realtime] Reconnecting channels...');
    await subscribeRealtime();
    initialSync(false);
  }, nextReconnectDelay());
}

let _realtimeId = 0;
export async function subscribeRealtime() {
  // Remove only the channels this function opened (they all end in -<rid>, hiring-unread's too).
  // removeAllChannels() also killed auth.js's campaign-assignment and routing-rule listeners,
  // so those never updated live again after the first reconnect (Tim, 2026-11-12).
  const prevSuffix = `-${_realtimeId}`;
  const mine = supabase.getChannels().filter(ch => _realtimeId > 0 && String(ch.topic || '').endsWith(prevSuffix));
  // Count up BEFORE removing the old set. Removing reports CLOSED to the old channels, and while they still
  // counted as current that scheduled another reconnect: after the first one the app reconnected and re-synced
  // every 3 seconds, redrawing the page under open dropdowns (Lars, 2026-12-10).
  const rid = ++_realtimeId;
  await Promise.all(mine.map(ch => supabase.removeChannel(ch)));
  // CLOSED too: the server closes a channel when its token expires (laptop sleep) or a node restarts, and nothing
  // reopened it, so live updates stopped for the rest of the session. Only the current set counts: removing the
  // previous set on resubscribe also reports CLOSED (Dec 2026).
  const onStatus = (status) => {
    if (rid !== _realtimeId) return;
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') scheduleResubscribe();
  };
  const watch = (name, table) => supabase.channel(`${name}-${rid}`)
    .on('postgres_changes', { event: '*', schema: 'public', table }, payload => onRealtime(table, payload))
    .subscribe(onStatus);

  watch('deals-changes', 'deals');
  watch('activities-changes', 'activities');
  watch('clients-changes', 'clients');
  watch('appointments-changes', 'appointments');
  watch('tracker-changes', 'lead_tracker');
  watch('demo-tracker-changes', 'demo_tracker');

  // Hiring tab's unread bubble (admin-only; its own table, no deal/activity counts).
  import('./hiring-unread.js?v=20261231100400').then(m => m.watchHiringUnread(rid, onStatus)).catch(e => console.warn('Hiring unread watch failed:', e));

  watch('pass-offs-changes', 'pass_offs');

  // Cold Calling tab's who's-dialing dot (managers only; polls today's calls, not realtime).
  import('./calling-nav.js?v=20261231100400').then(m => m.watchCallingTab()).catch(e => console.warn('Calling tab watch failed:', e));
}

// Heavy fields to strip from realtime payloads to save memory
const HEAVY_FIELDS = ['email_body', 'call_transcript'];

function applyRealtimeEvent(table, payload) {
  const { eventType } = payload;
  // Strip heavy fields from realtime deal updates to save bandwidth/memory
  if (table === 'deals' && payload.new) {
    for (const f of HEAVY_FIELDS) delete payload.new[f];
  }
  const newRow = payload.new ? normalizeRow(payload.new) : null;
  const oldRow = payload.old ? normalizeRow(payload.old) : null;

  const stateKey = table === 'rerun_queue' ? 'rerunQueue' : table === 'lead_tracker' ? 'trackerEntries' : table === 'demo_tracker' ? 'demoEntries' : table === 'pass_offs' ? 'passOffs' : table;
  const list = state[stateKey];
  if (!list) return;

  // Strip sensitive GHL credentials for non-admin users on client realtime events
  if (table === 'clients' && newRow && _cachedIsAdmin && !_cachedIsAdmin()) {
    newRow.ghlConfigured = ghlSetUp(newRow);
    delete newRow.ghlApiKey;
    delete newRow.ghlLocationId;
  }

  if (table === 'deals') dealsVersion.value++;

  if (eventType === 'INSERT' && newRow) {
    // Skip non-active deals (soft-deleted)
    if (table === 'deals' && newRow.leadStatus && newRow.leadStatus !== 'active') return;
    if (!list.find(item => String(item.id) === String(newRow.id))) {
      list.push(newRow);
      // Realtime leaves out the price/billing columns (not directly selectable since 2026-11-14): fill them in
      // from tracker_visible() so an admin's new row has its lead cost before anyone invoices it.
      if (table === 'lead_tracker') {
        sbGetTrackerEntry(newRow.id)
          .then(full => { if (full) Object.assign(newRow, normalizeRow(full)); })
          .catch(e => console.warn('Tracker row refresh failed:', e));
      }
    }
  } else if (eventType === 'UPDATE' && newRow) {
    // If deal was soft-deleted, remove from state
    if (table === 'deals' && newRow.leadStatus && newRow.leadStatus !== 'active') {
      const idx = list.findIndex(item => String(item.id) === String(newRow.id));
      if (idx >= 0) list.splice(idx, 1);
      return;
    }
    const idx = list.findIndex(item => String(item.id) === String(newRow.id));
    if (idx >= 0) {
      // Merge, never replace: the payload leaves out large columns this UPDATE did not touch.
      // Merge INTO the row we hold, so an open card (state.selectedDeal) and any other holder
      // keep pointing at the live row instead of an orphaned copy (Tim, 2026-11-12).
      // mergeRealtimeUpdate(list[idx], newRow) runs inside applyRealtimeUpdate.
      applyRealtimeUpdate(list[idx], newRow, table === 'deals' ? pendingDealFields[String(newRow.id)] : null);
    } else if (table === 'deals') {
      // A card we don't hold yet just became visible to us. cold-call-sync creates a booked card with no owner and
      // stamps the rep a moment later, so RLS hid the INSERT from the rep and only this UPDATE arrives: it used to
      // be dropped and the card showed up only on the next full sync (Marcell, 2026-12-03).
      list.push(newRow);
    }
  } else if (eventType === 'DELETE' && oldRow) {
    // Another user's delete applies too — this used to accept only deletes we made ourselves,
    // so a deleted activity stayed on everyone else's card until a reload (Tim, 2026-11-12).
    // The one exception: an activity we are still creating is never removed under us.
    if (table === 'activities' && inFlightActivityIds.has(String(oldRow.id))) return;
    const idx = list.findIndex(item => String(item.id) === String(oldRow.id));
    if (idx >= 0) list.splice(idx, 1);
  }
}

// ─── Supabase CRUD Helpers ───

// Deals — exclude heavy fields (email_body, call_transcript) to reduce bandwidth
// These are loaded on-demand when opening a deal modal
const DEALS_LIGHT_COLS = 'id,company,contact,email,phone,value,stage,pipeline,flag,notes,sl_lead_id,sl_campaign_id,campaign_name,lead_category,created_at,updated_at,website,location,smartlead_url,forwarded_at,mobile_phone,pushed_to_tracker,pushed_to_client_sheet,pushed_to_ghl,address,client_stage,booked_date,booked_time,booked_for,booked_timezone,cal_name,cal_email,cal_notes,has_new_reply,has_new_text,owner_override,job_title,linkedin_url,passoff_instructions,passoff_lead_message,cold_call_client,passoff_sent_at,suggested_updates,contact2,contact3,phone2,phone3,title2,title3,email2,email3,email4,reply_snippet,retarget_campaign,retarget_date,retarget_status,retarget_count,auto_followup_started_at,booking_sms_sent_at,vertical,lead_source,aimfox_lead_id,aimfox_url,ghl_contact_id,ghl_conversation_id,sdr_email,phone_line_type,mobile_phone_line_type,pushed_to_demo_tracker,invoice_id,invoice_amount,invoice_currency,invoice_url,invoiced_at,invoice_status,invoice_number,invoice_pdf_url';

// Every column of public.deals, as of 2026-11-12 — what an archive restore may write back.
const DEALS_ALL_COLS = ['id','company','contact','email','phone','value','stage','pipeline','flag','notes','sl_lead_id','sl_campaign_id','campaign_name','lead_category','website','location','smartlead_url','forwarded_at','email_body','mobile_phone','pushed_to_tracker','address','client_stage','booked_date','booked_time','cal_name','cal_email','cal_notes','created_at','updated_at','owner_override','lead_hero_id','has_new_reply','reply_msg_count','email2','email3','email4','booked_for','prefill_name','prefill_email','prefill_notes','booked_timezone','job_title','linkedin_url','passoff_instructions','call_transcript','passoff_sent_at','suggested_updates','contact2','contact3','phone2','phone3','title2','title3','pushed_to_ghl','reply_snippet','lead_status','meeting_status','enriched_at','enrichment_source','pushed_to_demo_tracker','retarget_campaign','retarget_date','retarget_status','retarget_count','ghl_contact_id','ghl_opportunity_id','auto_followup_started_at','has_new_text','vertical','invoice_id','invoice_amount','invoice_currency','invoice_url','invoiced_at','booking_sms_sent_at','invoice_status','invoice_number','invoice_pdf_url','lead_source','aimfox_lead_id','aimfox_url','ghl_conversation_id','pushed_to_client_sheet','cold_call_client','passoff_lead_message','call_points','sdr_email','phone_line_type','mobile_phone_line_type'];

export const sbGetDeals = () => sbCall(async () => {
  // Every list read below goes through selectAllPages (js/paging.js): the backend stops each
  // select at 1000 rows with no error (Tim, 2026-11-12).
  return selectAllPages(() => supabase.from('deals').select(DEALS_LIGHT_COLS).eq('lead_status', 'active').order('id'));
}, { label: 'Load deals' });

// Fetch heavy fields on demand (email_body, call_transcript)
export const sbGetDealHeavyFields = (id) => sbCall(async () => {
  const { data, error } = await supabase.from('deals').select('email_body,call_transcript').eq('id', id).single();
  if (error) throw error;
  return data;
}, { label: 'Load deal body' });

export const sbCreateDeal = (fields) => sbCall(async () => {
  const { data, error } = await supabase.from('deals').insert(fields).select().single();
  if (error) throw error;
  return data;
}, { label: 'Create deal' });

export const sbUpdateDeal = (id, fields) => sbCall(async () => {
  requireRows(await supabase.from('deals').update(fields).eq('id', id).select('id'));
}, { label: 'Update deal' });

// Kept only so an older import still resolves. archiveDealNow / sbArchiveDeal already cancel the deal in the same
// step as the archive row; cancelling here again is a harmless repeat. Do not use it on its own: a cancelled
// deal with no archive row shows on no board and in no archive.
export const sbDeleteDeal = (id) => sbCall(async () => {
  requireRows(await supabase.from('deals').update({ lead_status: 'cancelled' }).eq('id', id).select('id'));
}, { label: 'Cancel deal (soft-delete)' });

// Permanent erase for test/junk deals — DB function purge_deal (admin only):
// the deal, its archive row and its Funnel history, so it counts nowhere.
export const sbPurgeDeal = (id) => sbCall(async () => {
  const { error } = await supabase.rpc('purge_deal', { p_deal_id: id });
  if (error) throw error;
}, { label: 'Delete deal permanently' });

// Activities — paginate to bypass the 1000-row PostgREST default cap
export const sbGetActivities = () => sbCall(async () => {
  return selectAllPages(() => supabase.from('activities').select('*').not('deal_id', 'is', null).order('id'));
}, { label: 'Load activities' });

export const sbCreateActivity = (fields, opts) => sbCall(async () => {
  const { error } = await supabase.from('activities').upsert(fields, { onConflict: 'id' });
  if (error) throw error;
}, { label: 'Create activity', retries: 3, ...opts });

export const sbUpdateActivity = (id, fields, opts) => sbCall(async () => {
  requireRows(await supabase.from('activities').update(fields).eq('id', id).select('id'));
}, { label: 'Update activity', ...opts });

export const sbDeleteActivity = (id, opts) => sbCall(async (attempt) => {
  const { data, error } = await supabase.from('activities').delete().eq('id', id).select('id');
  if (error) throw error;
  // On a retry, nothing to delete means the first try did it and its answer was lost.
  if (!data.length && !attempt) throw new NotSavedError();
}, { label: 'Delete activity', ...opts });

// Interactions (loaded per-deal, not at startup)
export const sbGetInteractions = (dealId) => sbCall(async () => {
  const { data, error } = await supabase.from('interactions').select('*').eq('deal_id', dealId).order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}, { label: 'Load interactions' });

export const sbCreateInteraction = (fields) => sbCall(async () => {
  const { data, error } = await supabase.from('interactions').insert(fields).select().single();
  if (error) throw error;
  return data;
}, { label: 'Create interaction' });

export const sbUpdateInteraction = (id, fields) => sbCall(async () => {
  requireRows(await supabase.from('interactions').update(fields).eq('id', id).select('id'));
}, { label: 'Update interaction' });

export const sbDeleteInteraction = (id) => sbCall(async (attempt) => {
  const { data, error } = await supabase.from('interactions').delete().eq('id', id).select('id');
  if (error) throw error;
  // On a retry, nothing to delete means the first try did it and its answer was lost.
  if (!data.length && !attempt) throw new NotSavedError();
}, { label: 'Delete interaction' });

// Clients
// Service-area polygons are 99% of the clients payload (16 MB of JSON for staff, 5 MB for an SDR, Dec 2026), and
// every tab re-read them every 2 minutes and on every tab switch: the database timed out under it and reps' tabs
// went stale. Background syncs read every other column and keep the polygons loaded at startup (keepPolygons);
// a page load, or the editor that draws one, still gets them.
const HEAVY_CLIENT_COLS = new Set(['service_area_polygons', 'service_area_variants']);
let _clientCols = null; // column list learned from the startup (full) read
let _lastFullClientsAt = 0; // a full read every 30 minutes still picks up a polygon someone else redrew
export function keepPolygons(fresh, prev) {
  if (!_lightClientsRead) return fresh;
  const old = new Map((prev || []).map(c => [String(c.id), c]));
  for (const c of fresh) {
    const o = old.get(String(c.id));
    if (o) { c.serviceAreaPolygons = o.serviceAreaPolygons; c.serviceAreaVariants = o.serviceAreaVariants; }
  }
  return fresh;
}
let _lightClientsRead = false;
let _lightCols = null; // from client_light_columns(); '' = not available (migration not applied)
async function clientsWithCachedMaps() {
  if (_lightCols === null) {
    const { data, error } = await supabase.rpc('client_light_columns');
    _lightCols = (!error && Array.isArray(data) && data.includes('service_area_version')) ? data.join(',') : '';
  }
  if (!_lightCols) return null;
  try {
    const rows = await selectAllPages(() => supabase.rpc('clients_visible').select(_lightCols).order('id'));
    const { attachMaps } = await import('./map-cache.js?v=20261231100400');
    return await attachMaps(rows, async (ids) => {
      const { data, error } = await supabase.rpc('clients_visible')
        .select('id,service_area_version,service_area_polygons,service_area_variants').in('id', ids);
      if (error) throw error;
      return data || [];
    });
  } catch (e) {
    console.warn('Cached-map clients read failed, reading in full:', e);
    _lightCols = null; // a renamed column: ask again next time
    return null;
  }
}
export const sbGetClients = (opts = {}) => sbCall(async () => {
  // Through clients_visible(): SDRs get money/secret columns as NULL, and direct selects of those columns are
  // revoked (audit A2#12, Tim, 2026-11-13; migration 20261113000290). Same rows, paging and order as before.
  _lightClientsRead = false;
  try {
    // Maps from the browser cache once the DB stamps map versions (migration 20261208010000_client_map_version).
    const cached = await clientsWithCachedMaps();
    if (cached) return cached;
    if (opts.light && _clientCols && Date.now() - _lastFullClientsAt < 30 * 60000) {
      try {
        const rows = await selectAllPages(() => supabase.rpc('clients_visible').select(_clientCols).order('id'));
        _lightClientsRead = true;
        return rows;
      } catch (e) {
        console.warn('Light clients read failed, reading in full:', e);
        _clientCols = null; // a renamed/dropped column: relearn from a full read
      }
    }
    const rows = await selectAllPages(() => supabase.rpc('clients_visible').select('*').order('id'));
    if (rows.length) _clientCols = Object.keys(rows[0]).filter(k => !HEAVY_CLIENT_COLS.has(k)).join(',');
    _lastFullClientsAt = Date.now();
    return rows;
  } catch (e) {
    // Until migration 20261113000290 is applied the RPC doesn't exist (PGRST202) — read the table as before.
    if (!/clients_visible|PGRST202|Could not find the function/i.test(String(e && (e.message || e.code) || e))) throw e;
    return selectAllPages(() => supabase.from('clients').select('*').order('id'));
  }
}, { label: 'Load clients' });

export const sbCreateClient = (fields) => sbCall(async () => {
  const { data, error } = await supabase.from('clients').insert(fields).select('id').single(); // callers use only .id; money columns aren't selectable (A2#12)
  if (error) throw error;
  return data;
}, { label: 'Create client' });

export const sbUpdateClient = (id, fields) => sbCall(async () => {
  requireRows(await supabase.from('clients').update(fields).eq('id', id).select('id'));
}, { label: 'Update client' });

export const sbDeleteClient = (id) => sbCall(async (attempt) => {
  const { data, error } = await supabase.from('clients').delete().eq('id', id).select('id');
  if (error) throw error;
  // On a retry, nothing to delete means the first try did it and its answer was lost.
  if (!data.length && !attempt) throw new NotSavedError();
}, { label: 'Delete client' });

export const sbBatchUpdateClients = (updates) => sbCall(async () => {
  const promises = updates.map(({ id, ...fields }) =>
    checked(supabase.from('clients').update(fields).eq('id', id))
  );
  const results = await Promise.all(promises);
  const failed = results.filter(r => r.error);
  if (failed.length) {
    console.error('Client update errors:', failed.map(r => r.error.message));
    throw new Error(`${failed.length} client updates failed`);
  }
}, { label: 'Save client settings' });

// ─── Client Folders ───

export const sbListFolders = (clientId) => sbCall(async () => {
  const { data, error } = await supabase.from('client_folders').select('*').eq('client_id', clientId).order('sort_order');
  if (error) throw error;
  return data;
}, { label: 'Load folders' });

export const sbCreateFolder = (clientId, name, sortOrder = 0) => sbCall(async () => {
  const { data, error } = await supabase.from('client_folders').insert({ client_id: clientId, name, sort_order: sortOrder }).select().single();
  if (error) throw error;
  return data;
}, { label: 'Create folder' });

export const sbUpdateFolder = (folderId, fields) => sbCall(async () => {
  requireRows(await supabase.from('client_folders').update(fields).eq('id', folderId).select('id'));
}, { label: 'Update folder' });

export const sbDeleteFolder = (folderId) => sbCall(async (attempt) => {
  const { data, error } = await supabase.from('client_folders').delete().eq('id', folderId).select('id');
  if (error) throw error;
  if (!data.length && !attempt) throw new NotSavedError();
}, { label: 'Delete folder' });

// ─── Client Documents ───

export const sbListDocuments = (clientId, folderId) => sbCall(async () => {
  let query = supabase.from('client_documents').select('*').eq('client_id', clientId).order('created_at', { ascending: false });
  if (folderId === 'unfiled') query = query.is('folder_id', null);
  else if (folderId) query = query.eq('folder_id', folderId);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}, { label: 'Load documents' });

export const sbCreateDocument = (fields) => sbCall(async () => {
  const { data, error } = await supabase.from('client_documents').insert(fields).select().single();
  if (error) throw error;
  return data;
}, { label: 'Create document record' });

export const sbDeleteDocument = (docId) => sbCall(async (attempt) => {
  const { data, error } = await supabase.from('client_documents').delete().eq('id', docId).select('id');
  if (error) throw error;
  if (!data.length && !attempt) throw new NotSavedError();
}, { label: 'Delete document record' });

export const sbUploadFile = (filePath, file) => sbCall(async () => {
  const { data, error } = await supabase.storage.from('client-documents').upload(filePath, file, {
    cacheControl: '3600',
    upsert: false
  });
  if (error) throw error;
  return data;
}, { label: 'Upload file' });

export const sbDeleteFile = (filePath) => sbCall(async () => {
  const { error } = await supabase.storage.from('client-documents').remove([filePath]);
  if (error) throw error;
}, { label: 'Delete file' });

export const sbGetSignedUrl = (filePath, expiresIn = 60) => sbCall(async () => {
  const { data, error } = await supabase.storage.from('client-documents').createSignedUrl(filePath, expiresIn);
  if (error) throw error;
  return data.signedUrl;
}, { label: 'Get download URL' });

// Appointments
export const sbGetAppointments = () => sbCall(async () => {
  return selectAllPages(() => supabase.from('appointments').select('*').order('id'));
}, { label: 'Load appointments' });

export const sbCreateAppointment = (fields) => sbCall(async () => {
  const { data, error } = await supabase.from('appointments').insert(fields).select().single();
  if (error) throw error;
  return data;
}, { label: 'Create appointment' });

export const sbDeleteAppointment = (id, { missingOk = false } = {}) => sbCall(async (attempt) => {
  const { data, error } = await supabase.from('appointments').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data.length && !attempt && !missingOk) throw new NotSavedError();
}, { label: 'Delete appointment' });

// Rerun Queue
export const sbGetRerunQueue = () => sbCall(async () => {
  return selectAllPages(() => supabase.from('rerun_queue').select('*').order('id'));
}, { label: 'Load rerun queue' });

export const sbAddToRerun = (fields) => sbCall(async () => {
  const { data, error } = await supabase.from('rerun_queue').insert(fields).select().single();
  if (error) throw error;
  return data;
}, { label: 'Add to rerun queue' });

export const sbUpdateRerunStatus = (id, status) => sbCall(async () => {
  requireRows(await supabase.from('rerun_queue').update({ status }).eq('id', id).select('id'));
}, { label: 'Update rerun status' });

export const sbUpdateRerunItem = (id, fields) => sbCall(async () => {
  requireRows(await supabase.from('rerun_queue').update(fields).eq('id', id).select('id'));
}, { label: 'Update rerun item' });

export const sbGetDueNurtureItems = () => sbCall(async () => {
  const today = new Date().toISOString().split('T')[0];
  return selectAllPages(() => supabase.from('rerun_queue').select('*')
    .eq('status', 'active').eq('bucket', 'not_now').lte('follow_up_date', today).order('id'));
}, { label: 'Load due nurture items' });

// ─── Lead Tracker ───
// Through tracker_visible(): SDRs get the price/billing columns as NULL, and direct selects of those columns are
// revoked (Tim, 2026-11-14; migration 20261114000300). Same rows, order and paging as the old select('*').
const noTrackerRpc = (e) => /tracker_visible|PGRST202|Could not find the function/i.test(String(e && (e.message || e.code) || e));
export const sbGetTrackerEntries = () => sbCall(async () => {
  try {
    return await selectAllPages(() => supabase.rpc('tracker_visible').select('*').order('created_at', { ascending: false }).order('id'));
  } catch (e) {
    // Until migration 20261114000300 is applied the RPC doesn't exist — read the table as before.
    if (!noTrackerRpc(e)) throw e;
    return selectAllPages(() => supabase.from('lead_tracker').select('*').order('created_at', { ascending: false }).order('id'));
  }
}, { label: 'Load tracker entries' });

/** One tracker row with the columns this user may see (admins/employees: all of them). */
export async function sbGetTrackerEntry(id) {
  let { data, error } = await supabase.rpc('tracker_visible').select('*').eq('id', id).maybeSingle();
  if (error && noTrackerRpc(error)) ({ data, error } = await supabase.from('lead_tracker').select('*').eq('id', id).maybeSingle());
  if (error) throw error;
  return data;
}

export const sbCreateTrackerEntry = (fields) => sbCall(async () => {
  // The insert can't read the money columns back directly any more; re-read the row through tracker_visible().
  const { data, error } = await supabase.from('lead_tracker').insert(fields).select('id').single();
  if (error) {
    // One row per deal (unique deal_id). The row is already there when an earlier try landed but its answer was
    // lost, or the archive after it failed: every retry hit "duplicate key" in an alert and the card stayed stuck
    // (Dec 2026). Carry on with the row that exists.
    if (error.code === '23505' && fields.deal_id) {
      const { data: have } = await supabase.from('lead_tracker').select('id').eq('deal_id', fields.deal_id).maybeSingle();
      if (have) return (await sbGetTrackerEntry(have.id)) || { ...fields, id: have.id };
    }
    throw error;
  }
  return (await sbGetTrackerEntry(data.id)) || { ...fields, id: data.id };
}, { label: 'Create tracker entry' });

export const sbUpdateTrackerEntry = (id, fields) => sbCall(async () => {
  requireRows(await supabase.from('lead_tracker').update(fields).eq('id', id).select('id'));
}, { label: 'Update tracker entry' });

export const sbDeleteTrackerEntry = (id) => sbCall(async (attempt) => {
  const { data, error } = await supabase.from('lead_tracker').delete().eq('id', id).select('id');
  if (error) throw error;
  // On a retry, nothing to delete means the first try did it and its answer was lost.
  if (!data.length && !attempt) throw new NotSavedError();
}, { label: 'Delete tracker entry' });

// ─── Demo Tracker CRUD ───
export const sbGetDemoEntries = () => sbCall(async () => {
  return selectAllPages(() => supabase.from('demo_tracker').select('*').order('created_at', { ascending: false }).order('id'));
}, { label: 'Load demo entries' });

export const sbCreateDemoEntry = (fields) => sbCall(async () => {
  const { data, error } = await supabase.from('demo_tracker').insert(fields).select().single();
  if (error) throw error;
  return data;
}, { label: 'Create demo entry' });

export const sbUpdateDemoEntry = (id, fields) => sbCall(async () => {
  requireRows(await supabase.from('demo_tracker').update(fields).eq('id', id).select('id'));
}, { label: 'Update demo entry' });

export const sbDeleteDemoEntry = (id) => sbCall(async (attempt) => {
  const { data, error } = await supabase.from('demo_tracker').delete().eq('id', id).select('id');
  if (error) throw error;
  // On a retry, nothing to delete means the first try did it and its answer was lost.
  if (!data.length && !attempt) throw new NotSavedError();
}, { label: 'Delete demo entry' });

// ─── Pass-Offs CRUD ───
// Admin and employee only: the board badge is theirs.
async function sbGetStoppedPassoffs() {
  const { isAdmin, isEmployee, isSdr } = await import('./auth.js?v=20261231100400');
  if (!(isAdmin() || (isEmployee() && !isSdr()))) return new Set();
  return readStoppedPassoffs(supabase, state.stoppedPassoffs);
}

export const sbGetPassOffs = () => sbCall(async () => {
  return selectAllPages(() => supabase.from('pass_offs').select('*').order('date_passed', { ascending: false }).order('id'));
}, { label: 'Load pass-offs' });

export const sbUpdatePassOff = (id, fields) => sbCall(async () => {
  requireRows(await supabase.from('pass_offs').update(fields).eq('id', id).select('id'));
}, { label: 'Update pass-off' });

export const sbDeletePassOff = (id) => sbCall(async (attempt) => {
  const { data, error } = await supabase.from('pass_offs').delete().eq('id', id).select('id');
  if (error) throw error;
  // On a retry, nothing to delete means the first try did it and its answer was lost.
  if (!data.length && !attempt) throw new NotSavedError();
}, { label: 'Delete pass-off' });

// ─── CRM Settings (Supabase key-value) ───
export const sbLoadSettings = () => sbCall(async () => {
  const { data, error } = await supabase.from('crm_settings').select('key, value');
  if (error) throw error;
  const result = {};
  for (const row of (data || [])) {
    try { result[row.key] = JSON.parse(row.value); } catch(e) { result[row.key] = row.value; }
  }
  return result;
}, { label: 'Load CRM settings' });

export const sbSaveSettings = (settings) => sbCall(async () => {
  const rows = Object.entries(settings).map(([key, value]) => ({
    key,
    value: JSON.stringify(value),
    updated_at: new Date().toISOString()
  }));
  requireRows(await supabase.from('crm_settings').upsert(rows, { onConflict: 'key' }).select('key'), rows.length);
}, { label: 'Save CRM settings' });

// Archive
export const sbGetArchive = () => sbCall(async () => {
  return selectAllPages(() => supabase.from('archive_list').select('*').order('id'));
}, { label: 'Load archive' });

// The stored copies of the archived leads about to be restored, to warn about one already delivered.
export const sbGetArchiveSnapshots = (ids) => sbCall(async () => {
  const rows = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabase.from('archive').select('id,original_data').in('id', ids.slice(i, i + 150));
    if (error) throw error;
    rows.push(...(data || []));
  }
  return rows;
}, { label: 'Check delivery dates' });

// The full acquisition card for every client we closed Won. `archive.original_data`
// is the entire deal as JSON (deleteDeal stores it there before deleting the row),
// so this is the only place the second/third contacts, mobile and secondary
// numbers, extra emails, LinkedIn and street address still exist.
export const sbGetWonAcquisitionCards = () => sbCall(async () => {
  return selectAllPages(() => supabase.from('archive').select('id,original_data').eq('archive_status', 'Closed Won').order('id'));
}, { label: 'Load acquisition cards' });

// ─── Archive / restore: one database call each ───
// archive_deal, archive_deals and restore_deal (tht-crm-backend, migration 20261227300010) each run as one
// transaction on the server and never delete a deal: archiving cancels the deal and stores a full copy of the
// row taken there; restoring un-cancels the same row, so the Timeline, notes and activities are still on it.
// A second call (double click, retry, a colleague who got there first) changes nothing and says so.
// Each function below resolves only when the lead IS archived / live, and throws otherwise, after saying why
// in a toast — so no caller can mistake a failure for success.

// The server answered, and the answer is "no": say why, then pass the error on.
function refused(prefix, e) {
  showToast(`${prefix}: ${e.message}`, 'error');
  return e;
}

/** Archive one deal. opts: { clientName, reason, expectedUpdatedAt }. Resolves { ok:true, already, result }. */
export async function archiveDealNow(id, status, opts = {}) {
  const call = (expected) => sbCall(async () => {
    const { data, error } = await supabase.rpc('archive_deal', {
      p_deal_id: String(id), p_status: status || 'Deleted/Lost', p_reason: opts.reason || null,
      p_expected_updated_at: expected, p_client_name: opts.clientName || null,
    });
    if (error) throw error;
    return data;
  }, { label: 'Archive deal' });
  const res = await archiveWithVersion(call, opts.expectedUpdatedAt, () => window.confirm(
    `This card was changed after this tab loaded it (a colleague, an automation, or your own last edit).\n\nOK = archive it as "${status || 'Deleted/Lost'}" anyway.\nCancel = leave it on the board.`));
  try { return requireArchived(res); }
  catch (e) { throw refused('Not archived', e); }
}

/** Archive many deals with one status. Never throws for a per-deal refusal: resolves { ok, archivedIds, failed, message }. */
export async function archiveDealsNow(ids, status, reason) {
  const want = [...new Set((ids || []).map(String))];
  const results = [];
  let whole = null;
  for (let i = 0; i < want.length; i += 200) { // the server takes at most 500 per call
    const chunk = want.slice(i, i + 200);
    try {
      const res = await sbCall(async () => {
        const { data, error } = await supabase.rpc('archive_deals', { p_ids: chunk, p_status: status || 'Deleted/Lost', p_reason: reason || null });
        if (error) throw error;
        return data;
      }, { label: 'Archive deals' });
      if (res && Array.isArray(res.results) && res.results.length) results.push(...res.results);
      else if (res && res.ok === false) whole = res;
    } catch (e) {
      // sbCall has shown the error; these ids simply have no answer and are reported as not archived.
      console.error('[archive] bulk chunk failed:', e && e.message || e);
    }
  }
  return bulkArchiveOutcome(results.length || !whole ? { ok: true, results } : whole, want);
}

// The old two-step archive (insert the browser's copy, then cancel the deal) is gone. The name stays for any
// caller not yet moved: the JSON it passes is read only for the status and client name; the copy that is
// stored is taken on the server.
export async function sbArchiveDeal(id, originalData) {
  const { status, clientName } = legacyArchiveArgs(originalData);
  return archiveDealNow(id, status, { clientName });
}

/**
 * Bring an archived deal back. set (optional): the few fields restore_deal may change in the same step
 * (see restoreClears in archive-core.js). Resolves { ok:true, already, result, note, raw }.
 */
export async function sbRestoreFromArchive(id, set) {
  const res = await sbCall(async () => {
    const { data, error } = await supabase.rpc('restore_deal', { p_deal_id: String(id), p_set: set || null });
    if (error) throw error;
    return data;
  }, { label: 'Restore from archive' });
  try { return { ...requireRestored(res), raw: res }; }
  catch (e) { throw refused('Not restored', e); }
}

// Webhook Log
export const sbGetWebhookLog = () => sbCall(async () => {
  const { data, error } = await supabase.from('webhook_log').select('*').order('timestamp', { ascending: false }).limit(100);
  if (error) throw error;
  return data;
}, { label: 'Load webhook log' });

// ─── Retargeting CRUD ───

export const sbGetRetargetHistory = () => sbCall(async () => {
  return selectAllPages(() => supabase.from('retarget_history').select('*').order('exported_at', { ascending: false }).order('id'));
}, { label: 'Load retarget history' });

export const sbGetRetargetExports = () => sbCall(async () => {
  return selectAllPages(() => supabase.from('retarget_exports').select('*').order('exported_at', { ascending: false }).order('id'));
}, { label: 'Load retarget exports' });

export const sbCreateRetargetHistory = (fields) => sbCall(async () => {
  const { data, error } = await supabase.from('retarget_history').insert(fields).select().single();
  if (error) throw error;
  return data;
}, { label: 'Create retarget history' });

export const sbCreateRetargetExport = (fields) => sbCall(async () => {
  const { data, error } = await supabase.from('retarget_exports').insert(fields).select().single();
  if (error) throw error;
  return data;
}, { label: 'Create retarget export' });

export const sbUpdateRetargetExport = (id, fields) => sbCall(async () => {
  requireRows(await supabase.from('retarget_exports').update(fields).eq('id', id).select('id'));
}, { label: 'Update retarget export' });

export const sbUpdateRetargetHistory = (id, fields) => sbCall(async () => {
  requireRows(await supabase.from('retarget_history').update(fields).eq('id', id).select('id'));
}, { label: 'Update retarget history' });

export const sbBatchUpdateDeals = (ids, fields) => sbCall(async () => {
  requireRows(await supabase.from('deals').update(fields).in('id', ids).select('id'), ids.length);
}, { label: 'Batch update deals' });

// ─── Edge Function Invoker ───

export async function invokeEdgeFunction(fnName, body, signal) {
  // Sends the signed-in user's token, not the public anon key; throws "Signed out — sign in again"
  // with no session (A2#2, Tim, 2026-11-13). Same signature and return shape as before.
  let resp, data;
  try { ({ resp, data } = await callEdgeFunction(fnName, body, { signal })); }
  catch (e) { reportError('edge_failed', e, { fn: fnName }); throw e; }
  if (!resp.ok && !data.ok) {
    // The body rides along on the error, so a caller can read e.g. a 409's sentAt / inProgress (round 2, C).
    const err = new Error(data.error || `Edge Function ${fnName} failed (${resp.status})`);
    err.body = data; err.status = resp.status;
    err.reportAs = `Edge Function failed (HTTP ${resp.status})`; // the server's own wording can name a lead or client
    if (resp.status !== 409) reportError('edge_failed', err, { fn: fnName }); // 409 = "already sent", an answer
    throw err;
  }
  return data;
}

// The Sync button. initialSync(false) quietly returns while a save is in flight, so the button
// used to do nothing at all; now it says why and runs as soon as the save lands (Tim, 2026-11-12).
let _manualSyncWaiting = false;
export function manualSync() {
  if (pendingWrites.value === 0) return initialSync(false);
  if (_manualSyncWaiting) return;
  _manualSyncWaiting = true;
  showToast('Waiting for a save to finish…', 'warning');
  const startedAt = Date.now();
  const tick = () => {
    if (pendingWrites.value === 0) { _manualSyncWaiting = false; initialSync(false); return; }
    if (Date.now() - startedAt > 60000) { _manualSyncWaiting = false; showToast('A save is still running — try Sync again in a moment.', 'warning'); return; }
    setTimeout(tick, 300);
  };
  setTimeout(tick, 300);
}

// Expose to inline HTML handlers — syncFromSheet now delegates to initialSync
window.syncFromSheet = manualSync;
window.initialSync = initialSync;
