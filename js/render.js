// ═══════════════════════════════════════════════════════════
// RENDER — Main render loop, refreshModal, list view
// ═══════════════════════════════════════════════════════════

import { state, COLD_CALL_SUBTABS, savedScrollLeft, setSavedScrollLeft } from './app.js?v=20270101200000';
import { ACQUISITION_STAGES, NURTURE_STAGES, ACTIVITY_ICONS, DEAL_VERTICALS, detectCountry } from './config.js?v=20270101200000';
import { esc, escAttr, svgIcon, getToday, fmtDate, fmtTime12, str, stripHtml, jsArg } from './utils.js?v=20270101200000';
import { isAdmin, isStaff, isStaffNonSdr, isEmployee, isSdr, currentUser, renderUserMenu, getOwnerForDeal, getOwnerNameForDeal, loadAssignableUsers } from './auth.js?v=20270101200000';
import { initialSync as syncFromSheet } from './api.js?v=20270101200000';
import { getStages, getPipelineDeals, getVisiblePipelinesWithArchive, globalSearch, clearSearch, getActivityBadge } from './search.js?v=20270101200000';
import { openDeal, openNewDeal, showDeleteZone, hideDeleteZone, doLostDrop, doWonDrop, renderDealModal, renderNewDealModal, renderAddClientModal, toggleBadgeDropdown } from './deal-modal.js?v=20270101200000';
import { renderOverdueBanner, renderBookedMeetingsBanner, leadAgeBadge } from './activities.js?v=20270101200000';
import { upcomingClientAppointments } from './deal-appointment.js?v=20270101200000';
import { renderDashboard } from './dashboard.js?v=20270101200000';
import { loadFunnel, renderFunnel } from './funnel.js?v=20270101200000';
import { journeyCell, loadArchive, renderArchiveTab, toggleViewMode, updateArchiveStatus, restoreFromArchive } from './archive.js?v=20270101200000';
import { archivePage, archiveMoreHtml } from './archive-page.js?v=20270101200000';
import { journeyFor, LEFT_AT_OPTIONS, WHY_OPTIONS } from './archive-journey.js?v=20270101200000';
import { toggleBulkMode, bulkMoveStage, bulkSelectAll, bulkArchive, bulkAddActivity, toggleBulkSelect } from './deals.js?v=20270101200000';
import { openSettings } from './settings.js?v=20270101200000';
import { serviceAreaResults } from './maps.js?v=20270101200000';
import { lookupClientInfo, isRetainerClient, deriveTimezone } from './client-info.js?v=20270101200000';
import { openClientInfoPanel } from './client-panel.js?v=20270101200000';
import { openCalendlyEmbed, removeAppointment, addManualAppointment } from './calendly.js?v=20270101200000';
import { stoppedPassoffBadge } from './passoff-core.js?v=20270101200000';
import { capturePreserve, restorePreserve } from './render-preserve.js?v=20270101200000';
import { doDragOver, doDragLeave, clearAllDragOver, doDrop } from './deals.js?v=20270101200000';
import { loadDiscoOutcomes, renderDiscoOutcomeBanner } from './disco-outcome.js?v=20270101200000';
import { renderDueTodayBanner, renderNurtureDropdown, renderNurtureTab, renderNurtureEntryModal, renderReactivateModal, renderSnoozeModal, loadNurtureData, clearNurtureDraft } from './rerun.js?v=20270101200000';
import { renderDemoTracker } from './demo-tracker.js?v=20270101200000';
import { renderColdCallingHeader, renderColdCallingView, coldCallColumnMeta, coldCallCardTag, openActs, withRedrawLookups } from './cold-calling-tab.js?v=20270101200000';
import { renderRenewals } from './renewals.js?v=20270101200000';
import { renderRenewalPipeline, renderRenewalsSubTabs } from './renewal-pipeline.js?v=20270101200000';
import { renderHiring, hiringSyncing } from './hiring.js?v=20270101200000';
import { hiringNavBubbleHtml } from './hiring-unread.js?v=20270101200000';
import { callingTabHtml } from './calling-nav.js?v=20270101200000';

const CFO_HUB_URL = 'https://theheadlinetheory.github.io/tht-payroll-site/#cfo';
import { multiFilterDropdown } from './html-helpers.js?v=20270101200000';
import { isAimfoxDeal } from './aimfox.js?v=20270101200000';
import { ACQUISITION_CHANNELS, channelCardBadge } from './acquisition-channel.js?v=20270101200000';

// ─── Multi-select filter toggle (used by multiFilterDropdown options) ───
function toggleMultiFilter(key,value){
  const picked=state[key];
  state[key]=picked.includes(value)?picked.filter(v=>v!==value):[...picked,value];
  render();
}
window.toggleMultiFilter = toggleMultiFilter;

// ─── renderListView ───
function renderListView(deals,stages){
  if(state.myDealsFilter && state.pipeline==='acquisition') deals = deals.filter(d => getOwnerNameForDeal(d) === currentUser.name);
  if(state.countryFilter && state.countryFilter.length) deals = deals.filter(d => state.countryFilter.includes(detectCountry(d).code));
  let h=`<div style="padding:16px 20px">
    <div style="overflow-x:auto;border:1px solid var(--border);border-radius:8px;background:var(--card)">
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead><tr style="background:#f9fafb;border-bottom:2px solid var(--border)">
          <th style="padding:8px 10px;text-align:left;font-weight:600;white-space:nowrap">Company</th>
          <th style="padding:8px 10px;text-align:left;font-weight:600;white-space:nowrap">Contact</th>
          <th style="padding:8px 10px;text-align:left;font-weight:600;white-space:nowrap">Email</th>
          <th style="padding:8px 10px;text-align:left;font-weight:600;white-space:nowrap">Phone</th>
          <th style="padding:8px 10px;text-align:left;font-weight:600;white-space:nowrap">Stage</th>
          <th style="padding:8px 10px;text-align:left;font-weight:600;white-space:nowrap">Location</th>
          <th style="padding:8px 10px;text-align:left;font-weight:600;white-space:nowrap">Activities</th>
          <th style="padding:8px 10px;text-align:left;font-weight:600;white-space:nowrap">Created</th>
          ${state.pipeline==='acquisition'?'<th style="padding:8px 10px;text-align:left;font-weight:600;white-space:nowrap">Owner</th>':''}
        </tr></thead><tbody>`;
  if(!deals.length){
    h+=`<tr><td colspan="${state.pipeline==='acquisition'?9:8}" style="padding:20px;text-align:center;color:var(--text-muted)">No deals</td></tr>`;
  }
  for(const d of deals){
    const badge=getActivityBadge(d.id);
    const stg=stages.find(s=>s.id===d.stage);
    const stgColor=stg?stg.color:'#6b7280';
    const created=d.createdDate?new Date(d.createdDate).toLocaleDateString('en-US',{month:'short',day:'numeric'}):'';
    h+=`<tr style="border-bottom:1px solid var(--border);cursor:pointer" onclick="openDeal(${jsArg(d.id)})">
      <td style="padding:8px 10px;font-weight:500">${esc(d.company||d.email||'')}</td>
      <td style="padding:8px 10px">${esc(d.contact||'')}</td>
      <td style="padding:8px 10px;color:var(--text-muted)">${esc(d.email||'')}</td>
      <td style="padding:8px 10px">${esc(d.phone||'')}</td>
      <td style="padding:8px 10px"><span style="padding:2px 8px;border-radius:4px;font-size:11px;font-weight:600;background:${stgColor}18;color:${stgColor}">${esc(d.stage||'')}</span></td>
      <td style="padding:8px 10px;color:var(--text-muted)">${esc(d.location||'')}</td>
      <td style="padding:8px 10px">${badge?`<span style="display:inline-flex;align-items:center;gap:3px"><span style="width:7px;height:7px;border-radius:50%;background:${badge.color};display:inline-block"></span><span style="color:${badge.color};font-weight:600;font-size:11px">${badge.count} ${badge.label}</span></span>`:''}</td>
      <td style="padding:8px 10px;color:var(--text-muted);white-space:nowrap">${created}</td>
      ${state.pipeline==='acquisition'?`<td style="padding:8px 10px">${(()=>{ const ow=getOwnerForDeal(d); return ow?`<span class="owner-tag" style="background:${ow.bg};color:${ow.fg}">${esc(ow.label)}</span>`:''; })()}</td>`:''}
    </tr>`;
  }
  h+=`</tbody></table></div></div>`;
  return h;
}

// One formatter: toLocaleDateString builds a new one per call, too slow for a search over the whole archive.
const ARCHIVE_DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: '2-digit' });

// ─── refreshModal ───
// The add-activity row (#new-act-type/-subject/-date) lives inside #activities-container, so every
// refresh — a realtime event, a transcript landing — rebuilt it and wiped a half-typed subject
// (Tim, 2026-11-12). Carry the LIVE row node across the swap instead of re-creating it: what was
// typed, the caret and focus all survive, and doAddActivity's own clear still hits the live field.
function keepAddActivityRow(root, swap){
  const live = root.querySelector('.add-act-row');
  const active = document.activeElement;
  const hadFocus = live && active && live.contains(active) ? active : null;
  let caret = null;
  if(hadFocus){ try { caret = [hadFocus.selectionStart, hadFocus.selectionEnd]; } catch(e){} }
  swap();
  if(!live) return;
  const fresh = root.querySelector('.add-act-row');
  if(!fresh) return;
  // A different deal's card (its + Add button targets another id) gets its own fresh row.
  const target = el => { const b = el.querySelector('button'); return b ? b.getAttribute('onclick') : ''; };
  if(target(live) !== target(fresh)) return;
  fresh.replaceWith(live);
  if(hadFocus){
    try { hadFocus.focus({ preventScroll: true }); } catch(e){}
    if(caret && caret[0] != null){ try { hadFocus.setSelectionRange(caret[0], caret[1]); } catch(e){} }
  }
}

export function refreshModal(forceFullRebuild){
  if(!state.selectedDeal) return;
  const deal=state.selectedDeal;

  // Try targeted update first — only replace the activities container
  const actContainer=document.getElementById('activities-container');
  if(actContainer && !forceFullRebuild){
    // Build just the activities HTML by rendering full modal and extracting it
    const fresh=renderDealModal(deal);
    const tmp=document.createElement('div');
    tmp.innerHTML=fresh;
    const newAct=tmp.querySelector('#activities-container');
    if(newAct) keepAddActivityRow(actContainer, ()=>{ actContainer.innerHTML=newAct.innerHTML; });

    // Also update upcoming meetings if present
    const meetContainer=document.getElementById('upcoming-meetings-container');
    const newMeet=tmp.querySelector('#upcoming-meetings-container');
    if(meetContainer && newMeet) meetContainer.innerHTML=newMeet.innerHTML;

    // And the reply preview — email_body arrives after the first render
    const replyContainer=document.getElementById('reply-preview-container');
    const newReply=tmp.querySelector('#reply-preview-container');
    if(replyContainer && newReply) replyContainer.innerHTML=newReply.innerHTML;
    return;
  }

  // Fallback: full modal rebuild (e.g. first open)
  const overlay=document.querySelector('.modal-overlay');
  if(overlay){
    const modal=overlay.querySelector('.modal');
    const savedScroll=modal?modal.scrollTop:0;
    const fresh=renderDealModal(deal);
    const tmp=document.createElement('div');
    tmp.innerHTML=fresh;
    const newOverlay=tmp.firstElementChild;
    // Same keep-what-they're-typing guard as render(): a transcript landing or a draft finishing
    // rebuilds the card while a caller is mid-sentence in the Calendly notes or the pass-off.
    const preserved=capturePreserve(document);
    if(newOverlay) keepAddActivityRow(overlay, ()=>{ overlay.innerHTML=newOverlay.innerHTML; });
    restorePreserve(document, preserved);
    const newModal=overlay.querySelector('.modal');
    if(newModal){
      newModal.scrollTop=savedScroll;
      // Restore scroll multiple times to counteract Leaflet map init reflows
      requestAnimationFrame(()=>{ newModal.scrollTop=savedScroll; });
      setTimeout(()=>{ newModal.scrollTop=savedScroll; }, 80);
      setTimeout(()=>{ newModal.scrollTop=savedScroll; }, 200);
      setTimeout(()=>{ newModal.scrollTop=savedScroll; }, 500);
      setTimeout(()=>{ newModal.scrollTop=savedScroll; }, 1000);
    }
  } else {
    render();
  }
}

function pipelineTabsHtml(){
  return getVisiblePipelinesWithArchive().map(p=>`<button class="topbar-tab ${state.pipeline===p.id?'active':''}" data-pipe="${p.id}" onclick="switchPipeline('${p.id}')">${p.label}${p.id==='hiring'?hiringNavBubbleHtml():''}${p.id==='cold_calling'?callingTabHtml():''}</button>`).join('');
}

// ─── render ───
// A full-page re-render destroys every form field in #app. Snapshot what the
// user is editing before the swap and put it back straight after, in the SAME
// synchronous task so no keystroke can land in the gap and be dropped.
export function render(){
  const preserved = capturePreserve(document);
  try { withRedrawLookups(renderInternal); }
  finally { restorePreserve(document, preserved); }
}

function renderInternal(){
  // An archived deal opened from the Funnel or the Archive is parked in state.deals only while its card is open
  // (archive.js). Every other path that closes the card leaves it there — drop it here so it can never sit on the
  // board, be dragged, or be found by rerun/nurture code (hardening review, 2026-09-15).
  if(state.deals.some(d=>d._archived)) state.deals=state.deals.filter(d=>!d._archived || d===state.selectedDeal);
  try{
  // Skip re-render if the user is hand-editing a weekly-update email box. A full
  // innerHTML re-render (fired by Supabase realtime on deals/activities/clients/
  // appointments or the 2-min background sync) destroys the focused textarea —
  // dropping the cursor mid-keystroke and resetting the manual drag-resize.
  // Defer it; a later render reconciles on blur.
  const focused = document.activeElement;
  if (focused && (focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA' || focused.tagName === 'SELECT')) {
    if (focused.dataset && (focused.dataset.weeklyEdit === '1' || focused.dataset.monthlyEdit === '1' || focused.dataset.keepFocus === '1')) return;
  }


  const app=document.getElementById("app");
  // Save scroll position before destroying DOM
  const board=document.querySelector('.board');
  if(board) setSavedScrollLeft(board.scrollLeft);

  // ─── Loading Screen ───
  if(!state.synced && !state.loadFailed){
    app.innerHTML=`<div class="loading-screen"><div class="loading-logo"><span>T</span></div><div class="loading-text">Loading your deals...</div><div class="loading-spinner"></div></div>`;
    return;
  }

  // ─── Error Screen ───
  if(state.loadFailed){
    app.innerHTML=`<div class="loading-screen"><div class="loading-logo" style="opacity:0.5"><span>T</span></div><div class="loading-text" style="color:#ef4444">Failed to load CRM</div><div style="font-size:12px;color:#6b7280;max-width:400px;text-align:center;margin-top:8px">${esc(state.loadError||'Unknown error')}</div><button onclick="location.reload()" style="margin-top:16px;padding:8px 20px;background:var(--purple);color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px">Retry</button></div>`;
    return;
  }

  // ─── Dashboard Tab ───
  if(state.pipeline==='dashboard'){
    let html=`
    <div class="topbar">
      <div style="display:flex;align-items:center;">
        <div class="topbar-tabs">
          ${pipelineTabsHtml()}
        </div>
      </div>
      <div class="topbar-right">
        <button class="btn btn-ghost" onclick="syncFromSheet()" style="display:inline-flex;align-items:center;gap:4px">${svgIcon('refresh-cw',12)} Sync</button>
        ${renderUserMenu()}
      </div>
    </div>`;
    html+=renderDashboard();
    app.innerHTML=html;
    return;
  }

  // ─── Funnel Tab ───
  if(state.pipeline==='funnel'){
    loadFunnel(render);
    app.innerHTML=`
    <div class="topbar">
      <div style="display:flex;align-items:center;">
        <div class="topbar-tabs">${pipelineTabsHtml()}</div>
      </div>
      <div class="topbar-right">${renderUserMenu()}</div>
    </div>`+renderFunnel()+(state.selectedDeal?renderDealModal(state.selectedDeal):''); // this screen returns before the modals below — a lead's card (funnelOpenDeal) has to be added here
    return;
  }

  // ─── Hiring Tab ───
  // Hiring (hiring.js): the candidate board, admin-only. The Renewals tab that
  // shared this frame moved to Acquisition → Client Journey (2026-11-18).
  if(state.pipeline==='hiring'){
    if(!isAdmin()){ state.pipeline='dashboard'; location.hash='dashboard'; render(); return; }
    let html=`
    <div class="topbar">
      <div style="display:flex;align-items:center;">
        <div class="topbar-tabs">${pipelineTabsHtml()}</div>
      </div>
      <div class="topbar-right">
        <button class="btn btn-ghost" onclick="hiringSync()" title="Pull new applicants from the application sheet" ${hiringSyncing()?'disabled':''} style="display:inline-flex;align-items:center;gap:4px"><span${hiringSyncing()?' style="animation:spin .7s linear infinite;display:inline-flex"':''}>${svgIcon('refresh-cw',12)}</span> ${hiringSyncing()?'Syncing…':'Sync'}</button>
        ${renderUserMenu()}
      </div>
    </div>`;
    // render() is one big try/catch, so an unguarded throw in here would abort
    // before app.innerHTML is assigned and silently leave the previous screen up.
    try{
      html+=renderHiring();
    }catch(err){
      console.error('Hiring render failed:', err);
      html+=`<div style="padding:32px;text-align:center">
        <div style="font-size:14px;font-weight:700;color:#b91c1c;margin-bottom:6px">The Hiring tab hit an error</div>
        <div style="font-size:12px;color:var(--text-muted);max-width:560px;margin:0 auto">${esc(str(err&&err.message)||'Unknown error')}</div>
      </div>`;
    }
    app.innerHTML=html;
    // Keep the board where it was: re-renders (a drop, a reload) used to snap it back to the left.
    const hiringBoard=document.querySelector('.board');
    if(hiringBoard && savedScrollLeft>0) hiringBoard.scrollLeft=savedScrollLeft;
    return;
  }


  const stages=getStages();
  const deals=getPipelineDeals();
  const totalValue=deals.reduce((s,d)=>s+(Number(d.value)||0),0);
  const totalDeals=deals.length;

  let html=`
  <div class="topbar">
    <div style="display:flex;align-items:center;">
      <div class="topbar-tabs">
        ${pipelineTabsHtml()}
      </div>
    </div>
    <div class="topbar-right">
      ${isStaff()?`<div class="search-wrapper">
        <input type="text" class="search-input" id="search-input" placeholder="Search all deals..." value="${esc(state.searchQuery)}"
          oninput="globalSearch(this.value)" onfocus="if(this.value.length>=1)globalSearch(this.value)">
        ${state.searchQuery?'<span class="search-clear" onclick="clearSearch()">×</span>':''}
        ${state.searchResults!==null?`<div class="search-dropdown">
          ${state.searchResults.length===0?'<div class="search-empty">No deals found</div>':''}
          ${state.searchResults.map(d=>`
            <div class="search-result-item" onmousedown="event.preventDefault();clearSearch();openDeal('${d.id}')">
              <div class="search-result-main">
                <span class="search-result-name">${esc(d.company||d.contact||'Unknown')}</span>
                <span class="search-result-stage">${esc(d.stage||'')}</span>
              </div>
              <div class="search-result-meta">
                ${d.contact&&d.contact!==d.company?`<span>${esc(d.contact)}</span>`:''}
                ${d.email?`<span>${esc(d.email)}</span>`:''}
                ${d.phone?`<span>${esc(d.phone)}</span>`:''}
              </div>
            </div>`).join('')}
        </div>`:''}
      </div>`:''/* end search wrapper */}
      <span class="topbar-stat">${state.loadFailed?'⚠️ Offline (test data)':state.synced?'✓ Connected':'Connecting...'}${state.synced?' · ':' '}${totalDeals} deal${totalDeals!==1?'s':''}${state.syncing?' ↻':''}</span>
      ${isStaff()?`<button class="btn btn-ghost" onclick="syncFromSheet()" style="display:inline-flex;align-items:center;gap:4px"><span${state.syncing?' style="animation:spin .7s linear infinite;display:inline-flex"':''}>${svgIcon('refresh-cw',12)}</span> Sync</button>`:''}
      ${isStaff()?`<button class="btn btn-ghost" onclick="toggleViewMode()" title="Toggle board/list view" style="display:inline-flex;align-items:center;gap:4px">${state.viewMode==='board'?svgIcon('list',12)+' List':svgIcon('grid',12)+' Board'}</button>`:''}
      ${isStaffNonSdr()?`<button class="btn ${state.bulkMode?'btn-primary':'btn-ghost'}" onclick="toggleBulkMode()" title="Bulk select" style="display:inline-flex;align-items:center;gap:4px">${state.bulkMode?svgIcon('check-square',12)+' Bulk Mode':svgIcon('square',12)+' Bulk'}</button>`:''}
      <button class="btn btn-primary" onclick="openNewDeal()">+ Deal</button>
      ${isStaffNonSdr()?`<button class="btn ${state.showEmployeeArchive?'btn-primary':'btn-ghost'}" data-action="toggleEmployeeArchive" title="View archived leads">${svgIcon('archive',12)} Archive</button>`:''}
      ${isStaffNonSdr()?`<button class="btn btn-ghost" onclick="openSettings(${isEmployee()&&!isAdmin()?"'templates'":""})" title="Settings" style="display:inline-flex;align-items:center;gap:4px;padding:6px 10px">${svgIcon('settings',12)}</button>`:''}
      ${renderUserMenu()}
    </div>
  </div>
  ${(() => {
    const overdue = renderOverdueBanner();
    const booked = renderBookedMeetingsBanner();
    const nurture = state.pipeline==='acquisition' ? renderDueTodayBanner() : '';
    // Level 03's manual step: which booked Meet discos actually happened.
    let disco = '';
    if(state.pipeline==='acquisition'){ loadDiscoOutcomes(render); disco = renderDiscoOutcomeBanner(); }
    const parts = [overdue, booked, nurture, disco].filter(Boolean);
    // The nurture list floats below the strip — inside it, overflow-x would clip it.
    const nurtureDropdown = state.pipeline==='acquisition' ? renderNurtureDropdown() : '';
    return (parts.length ? `<div style="padding:6px 16px;background:#fafafa;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:12px;overflow-x:auto;font-size:12px">${parts.join('<span style="color:#d1d5db">|</span>')}</div>` : '') + nurtureDropdown;
  })()}`;

  // ─── Cold Calling tab (cold-calling-tab.js): its own sub-tabs; the Pipeline sub-tab is the board below ───
  if(state.pipeline==='cold_calling'){
    html += renderColdCallingHeader();
    if((state.coldCallSubTab||'queue') !== 'pipeline'){
      html += renderColdCallingView();
      if(state.selectedDeal) html+=renderDealModal(state.selectedDeal); // this screen returns before the modals below
      app.innerHTML = html;
      return;
    }
  }

  // ─── Acquisition Sub-Tabs (Pipeline / Nurture) ───
  if(state.pipeline==='acquisition'){
    if(state.assignableUsers.length === 0 && !state._loadingAssignableUsers){
      state._loadingAssignableUsers = true;
      loadAssignableUsers().then(() => { state._loadingAssignableUsers = false; render(); }).catch(() => { state._loadingAssignableUsers = false; });
    }
    // Client Journey carries retainer amounts (Schedule) — admin-only, like the
    // Renewals tab it replaced. A non-admin on #acquisition/journey lands on Pipeline.
    if(state.acquisitionSubTab === 'journey' && !isAdmin()){ state.acquisitionSubTab = 'pipeline'; location.hash = 'acquisition'; }
    const subTab = state.acquisitionSubTab || 'pipeline';
    const subCs = 'padding:6px 16px;font-size:12px;font-weight:600;font-family:var(--font);cursor:pointer;border:none;border-radius:6px;margin-right:4px';
    html += `<div style="padding:0 20px;margin-bottom:4px;display:flex;align-items:center;justify-content:space-between">
      <div style="display:flex;gap:4px;align-items:center">
        <button onclick="switchAcqSubTab('pipeline')" style="${subCs};background:${subTab==='pipeline'?'var(--purple)':'#f3f4f6'};color:${subTab==='pipeline'?'#fff':'var(--text-muted)'}">Pipeline</button>
        <button onclick="switchAcqSubTab('nurture')" style="${subCs};background:${subTab==='nurture'?'var(--purple)':'#f3f4f6'};color:${subTab==='nurture'?'#fff':'var(--text-muted)'}">Nurture</button>
        ${isStaff()?`<button onclick="switchAcqSubTab('demo_tracker')" style="${subCs};background:${subTab==='demo_tracker'?'var(--purple)':'#f3f4f6'};color:${subTab==='demo_tracker'?'#fff':'var(--text-muted)'}">Demo Tracker</button>`:''}
        ${isAdmin()?`<button onclick="switchAcqSubTab('journey')" style="${subCs};background:${subTab==='journey'?'var(--purple)':'#f3f4f6'};color:${subTab==='journey'?'#fff':'var(--text-muted)'}">Client Journey</button>`:''}
      </div>
      ${subTab==='pipeline'?`<div style="display:flex;gap:6px;align-items:center">
        <button onclick="state.myDealsFilter=!state.myDealsFilter;render()" style="padding:4px 12px;font-size:11px;font-weight:600;font-family:var(--font);cursor:pointer;border:1px solid ${state.myDealsFilter?'var(--purple)':'var(--border)'};border-radius:6px;background:${state.myDealsFilter?'#f3e8ff':'#fff'};color:${state.myDealsFilter?'var(--purple)':'var(--text-muted)'}">
          ${state.myDealsFilter?'★ My Deals':'☆ My Deals'}
        </button>
      </div>`:''}
    </div>`;

    // If nurture sub-tab is selected, render nurture content and return
    if(subTab === 'nurture'){
      if(!state._nurtureLoaded && !state.rerunLoading){
        state._nurtureLoaded = true;
        loadNurtureData();
      }
      html += renderNurtureTab();
      if(state.selectedDeal) html+=renderDealModal(state.selectedDeal); // this screen returns before the modals below — openNurtureDeal's card has to be added here
      app.innerHTML = html;
      return;
    }

    // Client Journey: the journey board (renewal-pipeline.js) or the read-only
    // retainer renewal Schedule. render() is one big try/catch, so guard it here
    // or a throw would silently leave the previous screen up.
    if(subTab === 'journey'){
      try{
        html += renderRenewalsSubTabs() + (state.renewalsSubTab==='schedule' ? renderRenewals() : renderRenewalPipeline());
      }catch(err){
        console.error('Client Journey render failed:', err);
        html += `<div style="padding:32px;text-align:center"><div style="font-size:14px;font-weight:700;color:#b91c1c;margin-bottom:6px">The Client Journey tab hit an error</div>
          <div style="font-size:12px;color:var(--text-muted);max-width:560px;margin:0 auto">${esc(str(err&&err.message)||'Unknown error')}</div></div>`;
      }
      if(state.selectedDeal) html+=renderDealModal(state.selectedDeal); // a journey card opens here — this screen returns before the modals below
      app.innerHTML = html;
      return;
    }

    // If demo tracker sub-tab is selected, render demo tracker and return
    if(subTab === 'demo_tracker'){
      html += renderDemoTracker();
      app.innerHTML = html;
      return;
    }

    // The CFO Hub moved to the payroll site on 2026-10-23 (Lars). Old
    // bookmarks (#acquisition/cfo, /cac, /margins, /overhead) follow it there.
    const legacyView = location.hash.replace('#','').split('/')[1];
    if(['cfo','cac','margins','overhead'].includes(legacyView)){
      location.replace(CFO_HUB_URL + (legacyView==='cfo' ? '' : '/' + legacyView));
      return;
    }
  }

  // ─── Acquisition Owner Filter Dropdown ───
  if(state.pipeline==='acquisition' && isStaff() && state.acquisitionSubTab !== 'nurture'){
    const campaignOwners = [...new Set(Object.values(state.campaignAssignments))].filter(Boolean);
    const userOwners = state.assignableUsers.map(u => u.name).filter(Boolean);
    const owners = [...new Set([...campaignOwners, ...userOwners])].sort();
    if(owners.length > 0){
      html+=`<div style="padding:0 20px;margin-bottom:4px">
        ${multiFilterDropdown(state,'acquisitionFilter','showAcqFilterDropdown','Filter: All','owners',owners)}
      </div>`;
    }
  }

  // ─── Vertical + Channel Filter Dropdowns ───
  if(state.pipeline==='acquisition' && state.acquisitionSubTab==='pipeline'){
    html+=`<div style="padding:0 20px;margin-bottom:4px;display:flex;gap:8px">
      ${multiFilterDropdown(state,'verticalFilter','showVerticalFilterDropdown','Vertical','verticals',DEAL_VERTICALS)}
      ${multiFilterDropdown(state,'channelFilter','showChannelFilterDropdown','Channel','channels',ACQUISITION_CHANNELS)}
    </div>`;
  }

  // ─── Country Filter Dropdown ───
  if((state.pipeline==='acquisition' || state.pipeline==='client_leads') && state.acquisitionSubTab !== 'nurture' && state.clientLeadsSubTab !== 'lead_tracker'){
    const allDeals = getPipelineDeals();
    const countries = [];
    const seen = new Set();
    for(const d of allDeals){
      const c = detectCountry(d);
      if(!seen.has(c.code)){ seen.add(c.code); countries.push(c); }
    }
    if(countries.length > 1){
      const cf = Array.isArray(state.countryFilter) ? state.countryFilter : [];
      const hasCF = cf.length > 0;
      const cfLabel = hasCF ? cf.map(code=>{const m=countries.find(c=>c.code===code);return m?m.flag:code;}).join(' ') : 'All Countries';
      html+=`<div style="padding:0 20px;margin-bottom:4px">
        <div class="acq-filter-wrap">
          <button class="acq-filter-toggle ${hasCF?'has-filter':''}" onclick="event.stopPropagation();state.showCountryFilterDropdown=!state.showCountryFilterDropdown;render()">
            ${cfLabel} ▾
          </button>
          ${state.showCountryFilterDropdown?`<div class="acq-filter-dropdown" onclick="event.stopPropagation()">
            <div class="acq-filter-option ${!hasCF?'selected':''}" onclick="state.countryFilter=[];localStorage.setItem('tht_countryFilter','[]');render()">
              ${!hasCF?'✓':' '} All Countries
            </div>
            ${countries.sort((a,b)=>a.label.localeCompare(b.label)).map(c=>{const sel=cf.includes(c.code);return `<div class="acq-filter-option ${sel?'selected':''}" onclick="const f=Array.isArray(state.countryFilter)?[...state.countryFilter]:[];const i=f.indexOf('${c.code}');if(i>=0)f.splice(i,1);else f.push('${c.code}');state.countryFilter=f;localStorage.setItem('tht_countryFilter',JSON.stringify(f));render()">
              ${sel?'✓':' '} ${c.flag} ${esc(c.label)}
            </div>`;}).join('')}
          </div>`:''}
        </div>
      </div>`;
    }
  }

  // ─── Client Leads Sub-Tabs (Pipeline / Lead Tracker) ───
  if(state.pipeline==='client_leads' && !state.showEmployeeArchive){
    const clSubTab = state.clientLeadsSubTab || 'pipeline';
    const subCs = 'padding:6px 16px;font-size:12px;font-weight:600;font-family:var(--font);cursor:pointer;border:none;border-radius:6px;margin-right:4px';
    html += `<div style="padding:0 20px;margin-bottom:8px;display:flex;align-items:center">
      <div style="display:flex;gap:4px">
        <button onclick="switchClientLeadsTab('pipeline')" style="${subCs};background:${clSubTab==='pipeline'?'var(--purple)':'#f3f4f6'};color:${clSubTab==='pipeline'?'#fff':'var(--text-muted)'}">Pipeline</button>
        ${isAdmin()?`<button onclick="switchClientLeadsTab('checkins')" style="${subCs};background:${clSubTab==='checkins'?'var(--purple)':'#f3f4f6'};color:${clSubTab==='checkins'?'#fff':'var(--text-muted)'}">Check-ins</button>`:''}
        ${isStaff()?`<button onclick="switchClientLeadsTab('lead_tracker')" style="${subCs};background:${clSubTab==='lead_tracker'?'var(--purple)':'#f3f4f6'};color:${clSubTab==='lead_tracker'?'#fff':'var(--text-muted)'}">Lead Tracker</button>`:''}
        ${isAdmin()?`<button onclick="switchClientLeadsTab('weekly_updates')" style="${subCs};background:${clSubTab==='weekly_updates'?'var(--purple)':'#f3f4f6'};color:${clSubTab==='weekly_updates'?'#fff':'var(--text-muted)'}">Weekly Updates</button>`:''}
        ${isStaff()?`<button onclick="switchClientLeadsTab('analysis')" style="${subCs};background:${clSubTab==='analysis'?'var(--purple)':'#f3f4f6'};color:${clSubTab==='analysis'?'#fff':'var(--text-muted)'}">Analysis</button>`:''}
      </div>
    </div>`;

    // Analysis — why clients missed their weekly KPI (lazy: pulls live Smartlead stats)
    if(clSubTab === 'analysis' && isStaff()){
      if(window._analysisModule){
        // Fail INSIDE the tab. render() is one big try/catch, so a throw here
        // used to abort before `app.innerHTML = html` and simply leave the
        // previous screen up — which reads as "the Analysis tab bounced me back
        // to Pipeline", with no error anywhere the user can see.
        let analysisHtml;
        try{
          analysisHtml = window._analysisModule.renderAnalysis();
        }catch(err){
          console.error('Analysis render failed:', err);
          analysisHtml = `<div class="tracker-container"><div style="padding:32px;text-align:center">
            <div style="font-size:14px;font-weight:700;color:#b91c1c;margin-bottom:6px">The Analysis tab hit an error</div>
            <div style="font-size:12px;color:var(--text-muted);max-width:560px;margin:0 auto 14px">${esc(str(err&&err.message)||'Unknown error')}</div>
            <button class="btn btn-primary" style="font-size:12px;padding:7px 16px" onclick="analysisReset()">Clear saved results and start over</button>
          </div></div>`;
        }
        // --tracker-top compensates .tracker-container's fixed height for the
        // top bar + the Client Leads sub-tab row above it.
        html+='<div style="--tracker-top:96px">'+analysisHtml+'</div>';
      } else {
        html+='<div style="text-align:center;padding:40px;color:var(--text-muted)">Loading analysis...</div>';
        if(!window._analysisLoading){
          window._analysisLoading=true;
          import('./analysis.js?v=20270101200000').then(m=>{ window._analysisModule=m; render(); }).catch(()=>{ window._analysisLoading=false; });
        }
      }
      // The grid is long and wide, and every render replaces the DOM wholesale.
      // Without this, toggling dormant rows or opening the copy viewer snaps
      // you back to the top-left of the table.
      const aWrap=document.querySelector('.tracker-table-wrap');
      const aTop=aWrap?aWrap.scrollTop:0;
      const aLeft=aWrap?aWrap.scrollLeft:0;
      app.innerHTML=html;
      const newAWrap=document.querySelector('.tracker-table-wrap');
      if(newAWrap){ newAWrap.scrollTop=aTop; newAWrap.scrollLeft=aLeft; }
      return;
    }

    // Check-ins — the pre-call brief (checkins.js). Admin-only: retainer amounts
    // and three founder inboxes. Returns before the modals below, so a lead's
    // card opened from the brief is added here.
    if(clSubTab === 'checkins' && isAdmin()){
      if(window._checkinsModule){
        try{ html+=window._checkinsModule.renderCheckins(); }
        catch(err){ console.error('Check-ins render failed:', err); html+=`<div style="padding:32px;text-align:center;color:#b91c1c;font-size:13px">The Check-ins tab hit an error: ${esc(str(err&&err.message)||'Unknown error')}</div>`; }
      } else {
        html+='<div style="text-align:center;padding:40px;color:var(--text-muted)">Loading check-ins...</div>';
        if(!window._checkinsLoading){
          window._checkinsLoading=true;
          import('./checkins.js?v=20270101200000').then(m=>{ window._checkinsModule=m; render(); }).catch(()=>{ window._checkinsLoading=false; });
        }
      }
      if(state.selectedDeal) html+=renderDealModal(state.selectedDeal);
      const ciTop=document.getElementById('ci-main')?.scrollTop||0;
      app.innerHTML=html;
      const ciMain=document.getElementById('ci-main');
      if(ciMain) ciMain.scrollTop=ciTop;
      return;
    }

    if(clSubTab === 'weekly_updates' && isAdmin()){
      if(window._weeklyModule){
        html+=window._weeklyModule.renderWeeklyUpdates();
      } else {
        html+='<div style="text-align:center;padding:40px;color:var(--text-muted)">Loading weekly updates...</div>';
        if(!window._weeklyLoading){
          window._weeklyLoading=true;
          import('./weekly-updates.js?v=20270101200000').then(m=>{ window._weeklyModule=m; render(); }).catch(()=>{ window._weeklyLoading=false; });
        }
      }
      app.innerHTML=html;
      return;
    }


    if(clSubTab === 'lead_tracker' && isStaff()){
      // The weekly KPI strip that sat here was removed 2026-11-15 (it repeats the
      // Dashboard's). Without it the sheet takes the default --tracker-top.
      html+=`<div>`;
      // Sub-tabs: PPM Meetings / Trends / Retainer Leads
      html+=`<div style="display:flex;gap:0;border-bottom:1px solid var(--border);padding:0 12px">
        <button class="topbar-tab ${state.trackerView==='entries'?'active':''}" onclick="switchTrackerView('entries')">PPM Meetings</button>
        <button class="topbar-tab ${state.trackerView==='trends'?'active':''}" onclick="switchTrackerView('trends')">Trends</button>
        ${isStaff()?`<button class="topbar-tab ${state.trackerView==='passoffs'?'active':''}" onclick="switchTrackerView('passoffs')">Retainer Leads</button>`:''}
        <button class="topbar-tab ${state.trackerView==='passedoff'?'active':''}" onclick="switchTrackerView('passedoff')">Passed off</button>
      </div>`;

      if(state.trackerView==='trends'){
        if(state.trackerLoaded && window._trendsModule){
          html+=window._trendsModule.renderTrends();
        } else {
          html+='<div style="text-align:center;padding:40px;color:var(--text-muted)">Loading trends...</div>';
          if(!window._trendsLoading){
            window._trendsLoading=true;
            import('./trends.js?v=20270101200000').then(m=>{ window._trendsModule=m; render(); }).catch(()=>{ window._trendsLoading=false; });
          }
          if(!state.trackerLoaded && !window._trackerLoading){
            window._trackerLoading=true;
            import('./lead-tracker.js?v=20270101200000').then(m=>{
              window._trackerModule=m;
              m.loadTrackerEntries().then(()=>render()).catch(()=>render());
            }).catch(()=>{ window._trackerLoading=false; });
          }
        }
      } else if(state.trackerView==='passedoff'){
        if(window._passedOffModule){
          html+=window._passedOffModule.renderPassedOff();
        } else {
          html+='<div style="text-align:center;padding:40px;color:var(--text-muted)">Loading passed-off leads...</div>';
          if(!window._passedOffLoading){
            window._passedOffLoading=true;
            import('./passed-off.js?v=20270101200000').then(m=>{ window._passedOffModule=m; render(); }).catch(()=>{ window._passedOffLoading=false; });
          }
        }
      } else if(state.trackerView==='passoffs'){
        if(state.passOffsLoaded && window._passOffsModule){
          html+=window._passOffsModule.renderPassOffs();
        } else {
          html+='<div style="text-align:center;padding:40px;color:var(--text-muted)">Loading retainer leads...</div>';
          if(!window._passOffsLoading){
            window._passOffsLoading=true;
            import('./pass-offs.js?v=20270101200000').then(m=>{ window._passOffsModule=m; render(); }).catch(()=>{ window._passOffsLoading=false; });
          }
        }
      } else {
        if(state.trackerLoaded && window._trackerModule){
          html+=window._trackerModule.renderLeadTracker();
        } else {
          html+='<div style="text-align:center;padding:40px;color:var(--text-muted)">Loading tracker...</div>';
          if(!window._trackerLoading){
            window._trackerLoading=true;
            import('./lead-tracker.js?v=20270101200000').then(m=>{
              window._trackerModule=m;
              if(!state.trackerLoaded){ m.loadTrackerEntries().then(()=>render()).catch(()=>render()); }
              else render();
            }).catch(()=>{ window._trackerLoading=false; });
            if(!window._invoiceLoading){
              window._invoiceLoading=true;
              import('./invoice.js?v=20270101200000').then(m=>{ window._invoiceModule=m; }).catch(()=>{ window._invoiceLoading=false; });
            }
          }
        }
        if(state.invoiceModal && window._invoiceModule){
          html+=window._invoiceModule.renderInvoiceModal();
        } else if(state.invoiceModal && !window._invoiceLoading){
          window._invoiceLoading=true;
          import('./invoice.js?v=20270101200000').then(m=>{ window._invoiceModule=m; render(); });
        }
      }
      html+=`</div>`; // close the --tracker-top wrapper
      if(state.selectedDeal) html+=renderDealModal(state.selectedDeal); // this screen returns before the modals below — a lead's card (openLeadCard) has to be added here
      const trackerWrap=document.querySelector('.tracker-table-wrap');
      const savedTrackerScrollTop=trackerWrap?trackerWrap.scrollTop:0;
      const savedTrackerScrollLeft=trackerWrap?trackerWrap.scrollLeft:0;
      app.innerHTML=html;
      const newTrackerWrap=document.querySelector('.tracker-table-wrap');
      if(newTrackerWrap){
        newTrackerWrap.scrollTop=savedTrackerScrollTop;
        newTrackerWrap.scrollLeft=savedTrackerScrollLeft;
      }
      if(state.trackerEditingCell){
        setTimeout(()=>{
          const input=document.querySelector('.tracker-cell-input');
          if(input){input.focus();input.select();}
        },0);
      }
      return;
    }
  }

  // ─── Employee/Admin Archive View ───
  if(isStaff() && state.showEmployeeArchive){
    // If archive not loaded yet (edge case), trigger background load (silent to avoid recursive render)
    if(!state.archiveLoaded){ loadArchive(true); }
    // Filter archive by current pipeline tab
    const archivePipeline = state.pipeline === 'acquisition' ? 'acquisition' : 'client';
    let empArchive = state.archiveData.filter(d => (d.pipeline||'').toLowerCase() === archivePipeline);
    // Apply filters
    if(state.archiveFilterClient) empArchive=empArchive.filter(d=>(d.clientName||d.stage||'').trim().toLowerCase()===state.archiveFilterClient.trim().toLowerCase());
    if(state.archiveFilterStatus) empArchive=empArchive.filter(d=>(d.archiveStatus||'')===state.archiveFilterStatus);
    if(state.archiveFilterLeftAt) empArchive=empArchive.filter(d=>journeyFor(d.id).leftAt===state.archiveFilterLeftAt);
    if(state.archiveFilterWhy) empArchive=empArchive.filter(d=>journeyFor(d.id).why===state.archiveFilterWhy);
    if(state.archiveSortDir==='oldest') empArchive.sort((a,b)=>(a.archivedAt||'').localeCompare(b.archivedAt||''));
    else empArchive.sort((a,b)=>(b.archivedAt||'').localeCompare(a.archivedAt||''));
    // Build client list for this pipeline's archive
    const empArchiveClients=[...new Set(state.archiveData.filter(d=>(d.pipeline||'').toLowerCase()===archivePipeline).map(d=>(d.clientName||d.stage||'').trim()).filter(Boolean))].sort();
    html+=`<div style="padding:16px 20px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px;flex-wrap:wrap">
        <button class="btn btn-ghost" data-action="archiveBackToBoard" style="font-size:13px;padding:5px 12px;display:flex;align-items:center;gap:4px">\u2190 Back to Board</button>
        <span style="font-size:14px;font-weight:600">${state.pipeline==='acquisition'?'Archived Acquisition Deals':'Archived Client Leads'}</span>
        <span id="archive-result-count" style="font-size:12px;color:var(--text-muted)"></span>
        <button class="btn btn-ghost" data-action="archiveRefresh" style="font-size:11px;padding:3px 10px;display:inline-flex;align-items:center;gap:4px">${svgIcon('refresh-cw',12)} Refresh</button>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;align-items:center">
        ${archivePipeline==='client'?`<select data-action="archiveFilterClientSelect" style="padding:5px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
          <option value="">All Clients</option>
          ${empArchiveClients.map(c=>`<option value="${esc(c)}" ${state.archiveFilterClient===c?'selected':''}>${esc(c)}</option>`).join('')}
        </select>`:''}
        <select data-action="archiveFilterStatusSelect" style="padding:5px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
          <option value="">All Statuses</option>
          ${archivePipeline==='client'?`
          <option value="Meeting Booked" ${state.archiveFilterStatus==='Meeting Booked'?'selected':''}>Meeting Booked</option>
          <option value="Passed Off" ${state.archiveFilterStatus==='Passed Off'?'selected':''}>Passed Off</option>
          <option value="Bad Lead" ${state.archiveFilterStatus==='Bad Lead'?'selected':''}>Bad Lead</option>
          <option value="Not in Service Area" ${state.archiveFilterStatus==='Not in Service Area'?'selected':''}>Not in Service Area</option>
          <option value="Deleted/Lost" ${state.archiveFilterStatus==='Deleted/Lost'?'selected':''}>Deleted / Lost</option>
          `:`
          <option value="Deleted/Lost" ${state.archiveFilterStatus==='Deleted/Lost'?'selected':''}>Deleted / Lost</option>
          <option value="Closed Won" ${state.archiveFilterStatus==='Closed Won'?'selected':''}>Closed Won</option>
          <option value="Passed Off" ${state.archiveFilterStatus==='Passed Off'?'selected':''}>Passed Off</option>
          <option value="Bad Lead" ${state.archiveFilterStatus==='Bad Lead'?'selected':''}>Bad Lead</option>
          `}
        </select>
        ${archivePipeline==='acquisition'?`<select data-action="archiveFilterLeftAtSelect" style="padding:5px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
          <option value="">Left the funnel at…</option>
          ${LEFT_AT_OPTIONS.map(o=>`<option value="${esc(o)}" ${state.archiveFilterLeftAt===o?'selected':''}>${esc(o)}</option>`).join('')}
        </select>
        <select data-action="archiveFilterWhySelect" style="padding:5px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
          <option value="">Why…</option>
          ${WHY_OPTIONS.map(o=>`<option value="${esc(o)}" ${state.archiveFilterWhy===o?'selected':''}>${esc(o)}</option>`).join('')}
        </select>`:''}
        <select data-action="archiveSortSelect" style="padding:5px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
          <option value="newest" ${state.archiveSortDir==='newest'?'selected':''}>Newest First</option>
          <option value="oldest" ${state.archiveSortDir==='oldest'?'selected':''}>Oldest First</option>
        </select>
        <input type="text" id="archive-search-input" placeholder="Search..." value="${esc(state.archiveSearch||'')}" data-action="archiveSearchInput" style="margin-left:auto;padding:5px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);width:200px;background:var(--card)">
      </div>
      <div style="overflow-x:auto;border:1px solid var(--border);border-radius:8px;background:var(--card)">
        <table style="width:100%;border-collapse:collapse;font-size:12px">
          <thead><tr style="background:#f9fafb;border-bottom:2px solid var(--border)">
            <th style="padding:8px 10px;text-align:left;font-weight:600">Company</th>
            <th style="padding:8px 10px;text-align:left;font-weight:600">Contact</th>
            <th style="padding:8px 10px;text-align:left;font-weight:600">Email</th>
            <th style="padding:8px 10px;text-align:left;font-weight:600">${state.pipeline==='acquisition'?'Stage':'Client'}</th>
            <th style="padding:8px 10px;text-align:left;font-weight:600">Status</th>
            ${archivePipeline==='acquisition'?`<th style="padding:8px 10px;text-align:left;font-weight:600">Left the funnel at</th>`:''}
            <th style="padding:8px 10px;text-align:left;font-weight:600">Archived</th>
            <th style="padding:8px 10px;text-align:left;font-weight:600"></th>
          </tr></thead><tbody id="archive-tbody">`;
    const dateOf=d=>{ const t=d.archivedAt?new Date(d.archivedAt):null; return t&&!isNaN(t)?ARCHIVE_DATE.format(t):''; };
    const shownToo=d=>{ const j=archivePipeline==='acquisition'?journeyFor(d.id):{}; return [dateOf(d),j.leftAt,j.why,j.reason].filter(Boolean).join(' '); };
    const page=archivePage(empArchive, state.archiveSearch, state.archiveShown, shownToo);
    if(!page.total){
      html+=`<tr><td colspan="8" style="padding:20px;text-align:center;color:var(--text-muted)">${state.archiveLoaded?'No archived leads':'Loading...'}</td></tr>`;
    }
    for(const d of page.rows){
      const isWin=d.archiveStatus==='Closed Won'||d.archiveStatus==='Meeting Booked'; // Meeting Booked = PPM client lead (booked-lead-routing.js)
      const stColor=isWin?'#22c55e':d.archiveStatus==='Passed Off'?'#f59e0b':'#ef4444';
      const stBg=isWin?'#f0fdf4':d.archiveStatus==='Passed Off'?'#fffbeb':'#fef2f2';
      const dateStr=dateOf(d);
      html+=`<tr style="border-bottom:1px solid var(--border)">
        <td style="padding:8px 10px;font-weight:500"><span data-action="openArchivedDeal" data-id="${esc(d.id)}" style="color:#1e1b4b;text-decoration:underline dotted;cursor:pointer" title="Open the deal card — timeline, notes, everything — without restoring it">${esc(d.company||d.contact||'?')}</span></td>
        <td style="padding:8px 10px">${esc(d.contact||'')}</td>
        <td style="padding:8px 10px;color:var(--text-muted)">${esc(d.email||'')}</td>
        <td style="padding:8px 10px">${esc(d.clientName||d.stage||'')}</td>
        <td style="padding:8px 10px"><select data-action="updateArchiveStatus" data-id="${esc(d.id)}" style="padding:2px 6px;border-radius:4px;font-size:11px;font-weight:600;background:${stBg};color:${stColor};border:1px solid ${stColor}33;font-family:var(--font);cursor:pointer">
          ${archivePipeline==='client'?`
          <option value="Meeting Booked" ${d.archiveStatus==='Meeting Booked'?'selected':''}>Meeting Booked</option>
          <option value="Passed Off" ${d.archiveStatus==='Passed Off'?'selected':''}>Passed Off</option>
          <option value="Bad Lead" ${d.archiveStatus==='Bad Lead'?'selected':''}>Bad Lead</option>
          <option value="Not in Service Area" ${d.archiveStatus==='Not in Service Area'?'selected':''}>Not in Service Area</option>
          <option value="Deleted/Lost" ${d.archiveStatus==='Deleted/Lost'?'selected':''}>Deleted/Lost</option>
          `:`
          <option value="Deleted/Lost" ${d.archiveStatus==='Deleted/Lost'?'selected':''}>Deleted/Lost</option>
          <option value="Closed Won" ${d.archiveStatus==='Closed Won'?'selected':''}>Closed Won</option>
          <option value="Passed Off" ${d.archiveStatus==='Passed Off'?'selected':''}>Passed Off</option>
          <option value="Bad Lead" ${d.archiveStatus==='Bad Lead'?'selected':''}>Bad Lead</option>
          ${d.archiveStatus&&!['Deleted/Lost','Closed Won','Passed Off','Bad Lead'].includes(d.archiveStatus)?`<option value="${esc(d.archiveStatus)}" selected>${esc(d.archiveStatus)}</option>`:''}
          `}
        </select></td>
        ${archivePipeline==='acquisition'?`<td style="padding:8px 10px">${journeyCell(d.id)}</td>`:''}
        <td style="padding:8px 10px;color:var(--text-muted);white-space:nowrap">${dateStr}</td>
        <td style="padding:8px 10px"><button class="btn btn-ghost" style="font-size:11px;padding:3px 10px;background:#f0fdf4;color:#059669;border:1px solid #a7f3d0" data-action="restoreFromArchive" data-id="${esc(d.id)}">&#8617; Restore</button></td>
      </tr>`;
    }
    html+=`</tbody></table></div>${archiveMoreHtml(page)}</div>`;
    // This screen paints itself and returns before the modals below — so an archived deal's card (openArchivedDeal) has to be added here too.
    if(state.selectedDeal) html+=renderDealModal(state.selectedDeal);
    app.innerHTML=html;
    const countEl=document.getElementById('archive-result-count');
    if(countEl) countEl.textContent=page.total+' result'+(page.total!==1?'s':'');
    return;
  }

  // ─── List View ───
  if(state.viewMode==='list'){
    html+=renderListView(deals,stages);
  } else {
  // ─── Board View ───
  html+=`<div class="board">`;

  for(const stage of stages){
    let sd = deals.filter(d=>d.stage===stage.id);
    if(state.myDealsFilter && state.pipeline==='acquisition') sd = sd.filter(d => getOwnerNameForDeal(d) === currentUser.name);
    if(state.countryFilter && state.countryFilter.length) sd = sd.filter(d => state.countryFilter.includes(detectCountry(d).code));
    const sv=sd.reduce((s,d)=>s+(Number(d.value)||0),0);
    const stageKey=btoa(unescape(encodeURIComponent(stage.id)));

    html+=`<div class="column" data-stage-key="${stageKey}"
      ondragover="event.preventDefault();event.dataTransfer.dropEffect='move';doDragOver(this)"
      ondragleave="doDragLeave(event,this)"
      ondrop="doDrop('${stageKey}')">
      <div class="col-header" style="border-top-color:${stage.color}${(state.pipeline==='client_leads'||state.pipeline==='cold_calling')&&state.clients.some(c=>c.name===(state.pipeline==='cold_calling'?stage.id:stage.label))?';cursor:pointer':''}" ${(state.pipeline==='client_leads'||state.pipeline==='cold_calling')&&state.clients.some(c=>c.name===(state.pipeline==='cold_calling'?stage.id:stage.label))?`onclick="openClientInfoPanel(atob('${btoa(unescape(encodeURIComponent((state.pipeline==='cold_calling'?stage.id:stage.label))))}'),'${state.pipeline}')"`:''}>
        <div>
          <div class="col-title">${esc(stage.label)}${(()=>{if(state.pipeline!=='client_leads') return '';const ci=lookupClientInfo(stage.label);return ci&&ci.timeZone?` <span style="font-size:10px;font-weight:600;color:#94a3b8;background:#f1f5f9;padding:1px 6px;border-radius:8px;letter-spacing:.3px;vertical-align:middle">${esc(ci.timeZone)}</span>`:''})()}</div>
          <div class="col-meta">${sd.length} lead${sd.length!==1?'s':''}${state.pipeline==='cold_calling'?coldCallColumnMeta(stage.id):''}${(()=>{if(state.pipeline!=='client_leads') return '';const _cl=state.clients.find(c=>c.name===stage.label);if(!_cl) return '';const contactFull=[str(_cl.contactFirstName).trim(),str(_cl.contactLastName).trim()].filter(Boolean).join(' ');const st=str(_cl.clientStanding).toLowerCase()||'neutral';const standingMap={happy:{color:'#22c55e',bg:'#f0fdf4',label:'Happy',rule:'Pass all tiers'},neutral:{color:'#eab308',bg:'#fefce8',label:'Neutral',rule:'A & B freely, limit C\'s'},unhappy:{color:'#ef4444',bg:'#fef2f2',label:'Unhappy',rule:'A & B only, hold C\'s'}};const s=standingMap[st];const _cph=str(_cl.clientPhone).trim();return (contactFull?` · <span style="font-size:10px;color:#64748b">${esc(contactFull)}</span>`:'')+(_cph?` <a href="tel:${esc(_cph.replace(/[^+0-9]/g,''))}" onclick="event.stopPropagation()" style="font-size:9px;color:#1d4ed8;background:#dbeafe;padding:1px 6px;border-radius:8px;text-decoration:none;font-weight:600;vertical-align:middle">${esc(_cph)}</a>`:'')+(s?` <span title="${s.rule}" style="font-size:9px;font-weight:700;color:${s.color};background:${s.bg};padding:1px 6px;border-radius:8px;letter-spacing:.3px;vertical-align:middle;cursor:help;border:1px solid ${s.color}33">${s.label}</span>`:'');})()}</div>
        </div>
        ${isStaff()&&state.pipeline==='client_leads'?`<div style="display:flex;gap:6px;align-items:center">
          ${(()=>{const cl=state.clients.find(c=>c.name===stage.label);return cl&&cl.calendlyUrl?'<button title="Open Calendly for '+esc(stage.label)+'" style="background:none;border:none;color:#818cf8;font-size:14px;cursor:pointer" onclick="event.stopPropagation();openCalendlyEmbed(null,atob(\''+btoa(unescape(encodeURIComponent(cl.calendlyUrl||'')))+'\'),atob(\''+btoa(unescape(encodeURIComponent(stage.label)))+'\'))">'+svgIcon('calendar',14,'#818cf8')+'</button>':'';})()}
        </div>`:''}
      </div>
      ${(()=>{
        // Show upcoming appointments for client columns
        if(state.pipeline!=='client_leads') return '';
        const isClientCol=state.clients.some(c=>c.name===stage.label);
        if(!isClientCol) return '';
        const cn=stage.label;
        const todayStr=getToday();
        // Includes cards booked by date field only (cold-call reps) — see upcomingClientAppointments.
        const appts=upcomingClientAppointments(state.appointments, state.deals, cn, todayStr, state.trackerEntries);
        let ah='<div class="col-appts" style="padding:6px 8px;margin:0 0 2px 0">';
        if(appts.length){
          ah+=appts.map(a=>{
            const isToday=a.apptDate===todayStr;
            // Safe date/time formatting — never show "Invalid Date"
            let dateStr='', timeStr='';
            try {
              const time=a.apptTime&&/^\d{2}:\d{2}$/.test(a.apptTime)?a.apptTime:'12:00';
              const dt=new Date(a.apptDate+'T'+time);
              if(isNaN(dt.getTime())) throw 0;
              dateStr=isToday?'Today':dt.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'});
              if(a.apptTime&&/^\d{2}:\d{2}$/.test(a.apptTime)) timeStr=dt.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
            } catch(e) {
              dateStr=a.apptDate||'';
              timeStr=a.apptTime||'';
            }
            const addrText=str(a.address||'').trim();
            return '<div style="font-size:11px;margin:2px 0">'
              +'<div style="padding:3px 4px;background:'+(isToday?'#dbeafe':'#f0fdf4')+';border-radius:4px;display:flex;justify-content:space-between;align-items:center;gap:4px;cursor:pointer" onclick="event.stopPropagation();this.nextElementSibling.style.display=this.nextElementSibling.style.display===\'none\'?\'block\':\'none\'">'
              +'<span style="'+(isToday?'font-weight:700;color:#1d4ed8':'color:#166534')+';overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1" title="'+esc(a.leadName||'')+'">'+(isToday?'TODAY ':'')+ esc(a.leadName||'Appt')+'</span>'
              +'<span style="font-weight:600;color:'+(isToday?'#1d4ed8':'#166534')+';white-space:nowrap;font-size:10px">'+dateStr+(timeStr?' '+timeStr:'')+'</span>'
              +(a.fromDeal?'<button onclick="event.stopPropagation();openDeal('+jsArg(a.dealId)+')" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:10px;padding:0 2px" title="Booked on the card — open it to change the date">Open</button>':'<button onclick="event.stopPropagation();removeAppointment(\''+a.id+'\')" style="background:none;border:none;color:#d1d5db;cursor:pointer;font-size:12px;padding:0 2px" title="Remove">&times;</button>')
              +'</div>'
              +'<div style="display:none;padding:4px 6px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:4px;margin-top:2px;font-size:10px;color:#475569">'
              +(addrText?'<div style="margin-bottom:2px">'+esc(addrText)+'</div><a href="https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(addrText)+'" target="_blank" rel="noopener" onclick="event.stopPropagation()" style="color:#2563eb;text-decoration:none;font-weight:600">Open in Maps</a>':'<div style="color:#9ca3af">No address saved</div>')
              +'</div>'
              +'</div>';
          }).join('');
        }
        ah+='<button onclick="event.stopPropagation();addManualAppointment(atob(\''+btoa(unescape(encodeURIComponent(cn)))+'\'))" style="width:100%;font-size:10px;color:#9ca3af;background:none;border:1px dashed #d1d5db;border-radius:4px;padding:3px;cursor:pointer;margin-top:3px;font-family:var(--font)">+ Add Appointment</button>';
        ah+='</div>';
        return ah;
      })()}
      <div class="col-body" ondragover="event.preventDefault();event.dataTransfer.dropEffect='move';doDragOver(this.closest('.column'))" ondrop="doDrop('${stageKey}')">`;

    if(sd.length===0){
      html+=`<div class="col-empty" ondragover="event.preventDefault();event.dataTransfer.dropEffect='move';doDragOver(this.closest('.column'))" ondrop="doDrop('${stageKey}')">No leads yet</div>`;
    } else {
      for(const deal of sd){
        const badge=getActivityBadge(deal.id);
        const isBulkSel=state.bulkMode&&state.bulkSelected.has(deal.id);
        // Cold Calling: the colour says what kind of card it is (booked / follow-up / under contract).
        const ccTag=state.pipeline==='cold_calling'?coldCallCardTag(deal):null;
        html+=`<div class="deal-card${isBulkSel?' bulk-selected':''}${deal.hasNewText?' has-text-reply':''}${deal.hasNewReply?' has-reply':''}" draggable="${state.bulkMode?'false':'true'}"
          ${ccTag?`style="background:${ccTag.bg}"`:''}
          ondragstart="event.dataTransfer.effectAllowed='move';state.dragId='${deal.id}';showDeleteZone()"
          ondragend="clearAllDragOver();hideDeleteZone()"
          ondragover="event.preventDefault();event.dataTransfer.dropEffect='move';doDragOver(this.closest('.column'))"
          ondrop="doDrop('${stageKey}')"
          data-deal-id="${escAttr(deal.id)}"
          onclick="${state.bulkMode?`event.preventDefault();event.stopPropagation();toggleBulkSelect('${deal.id}')`:`openDeal('${deal.id}')`}">
          ${ccTag&&ccTag.banner?`<div class="cc-card-banner">${ccTag.banner}</div>`:''}
          <div class="deal-card-top">
            <div class="deal-company">${state.bulkMode?`<span class="bulk-check">${isBulkSel?'✓':''}</span>`:''}${(()=>{const c=detectCountry(deal);return c.code!=='US'?'<span title="'+c.label+'" style="font-size:12px;margin-right:3px;vertical-align:middle">'+c.flag+'</span>':'';})()}${deal.hasNewText?'<span class="reply-indicator text-reply-indicator" title="New text reply received">'+svgIcon('message-circle',12,'#16a34a')+'</span>':''}${deal.hasNewReply?'<span class="reply-indicator" title="New '+(isAimfoxDeal(deal)?'LinkedIn':'email')+' reply received">'+svgIcon('mail',12,'#3b82f6')+'</span>':''}${state.pipeline==='acquisition'?channelCardBadge(deal):''}${esc(deal.company||deal.contact||deal.email||"New Deal")}${ccTag&&!ccTag.banner?'<span style="display:inline-block;margin-left:6px;font-size:9px;font-weight:700;color:#334155;background:rgba(255,255,255,.75);padding:1px 5px;border-radius:3px;vertical-align:middle;white-space:nowrap">'+ccTag.label+'</span>':''}${isRetainerClient(deal)?'<span style="display:inline-block;margin-left:6px;font-size:9px;font-weight:700;background:#dbeafe;color:#1d4ed8;padding:1px 5px;border-radius:3px;vertical-align:middle;white-space:nowrap;letter-spacing:.3px">RETAINER</span>':''}</div>
            <div class="status-indicator" onclick="event.stopPropagation();toggleBadgeDropdown('${deal.id}')">
              <div class="status-dot" style="background:${badge?badge.color:'#d1d5db'}"></div>
              ${badge?`<span class="status-count" style="color:${badge.color}">${badge.count}</span>`:''}
              ${badge?`<div class="badge-dropdown" id="badge-${deal.id}" style="display:none">
                  <div class="badge-dropdown-title">${badge.label} (${badge.count})</div>
                  ${openActs(deal.id).map(a=>`
                    <div class="badge-item">
                      <span>${ACTIVITY_ICONS[a.type]||"\u2713"}</span>
                      <span style="flex:1;color:#374151">${esc(a.subject||a.type)}</span>
                      <span style="font-size:10px;color:#9ca3af">${fmtDate(a.dueDate)}</span>
                    </div>`).join("")}
                </div>`:''}
            </div>
          </div>
          ${deal.contact?`<div class="deal-detail">${esc(deal.contact)}${deal.jobTitle?' · <span style="color:var(--text-muted)">'+esc(deal.jobTitle)+'</span>':''}</div>`:''}
          ${deal.email?`<div class="deal-detail">${esc(deal.email)}</div>`:''}
          ${deal.bookedDate&&deal.bookedDate.match(/^\d{4}-\d{2}-\d{2}$/)?`<div class="deal-detail" style="color:#2563eb;font-weight:600">${new Date(deal.bookedDate+'T'+(deal.bookedTime||'00:00')).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})}${deal.bookedTime?' @ '+fmtTime12(deal.bookedTime):''}</div>`:''}
          <div class="deal-bottom">
            <span style="display:flex;align-items:center;gap:4px">
              ${(()=>{const sa=serviceAreaResults[deal.id];if(!sa||sa.inArea===undefined)return'';if(sa.inArea===true)return'<span class="sa-badge sa-in" title="In service area">&#10003;</span>';if(sa.inArea===false)return'<span class="sa-badge sa-out" title="Outside service area">&#10007;</span>';return'<span class="sa-badge sa-unknown" title="Service area unknown">?</span>';})()}
              ${stoppedPassoffBadge(state.stoppedPassoffs, deal.id, isAdmin()||(isEmployee()&&!isSdr()))}
              ${leadAgeBadge(deal)}
              ${deal.autoFollowupStartedAt?`<span style="font-size:9px;font-weight:700;color:#6d28d9;background:#f3e8ff;padding:1px 5px;border-radius:3px;letter-spacing:.3px;white-space:nowrap">AUTO F/U</span>`:''}
              ${deal.leadCategory?`<span class="deal-tag">${esc(deal.leadCategory)}</span>`:''}
              ${(()=>{const tz=deriveTimezone((deal.location||'')+' '+(deal.address||'')+' '+(deal.campaignName||''));return tz?`<span style="font-size:9px;font-weight:700;color:#64748b;background:#f1f5f9;padding:1px 5px;border-radius:3px;letter-spacing:.3px">${esc(tz)}</span>`:'';})()}
              ${(()=>{ const ow=getOwnerForDeal(deal); return ow?`<span class="owner-tag" style="background:${ow.bg};color:${ow.fg}">${esc(ow.label)}</span>`:''; })()}
            </span>
          </div>
          ${deal.replySnippet?(deal.leadSource==='sms'
            ?`<div class="deal-reply-snippet sms-reply-snippet" title="${escAttr(deal.replySnippet)}">${esc(deal.replySnippet)}</div>`
            :`<div class="deal-reply-snippet" title="${escAttr(deal.replySnippet)}">${esc(deal.replySnippet.substring(0,80))}${deal.replySnippet.length>80?'…':''}</div>`):''}
        </div>`;
      }
    }
    html+=`</div></div>`;
  }

  html+=`</div>`;

  // Drag-to-archive/won zone
  html+=`<div class="delete-zone" id="delete-zone">
    <div class="delete-zone-half delete-zone-lost"
      ondragover="event.preventDefault();event.dataTransfer.dropEffect='move';this.classList.add('drag-hover')"
      ondragleave="this.classList.remove('drag-hover')"
      ondrop="doLostDrop()">Lost / Delete</div>
    <div class="delete-zone-half delete-zone-won"
      ondragover="event.preventDefault();event.dataTransfer.dropEffect='move';this.classList.add('drag-hover')"
      ondragleave="this.classList.remove('drag-hover')"
      ondrop="doWonDrop()">${state.pipeline==='acquisition'?'Won → Upload to Database':'Won → Push to Tracker'}</div>
  </div>`;
  } // end board view

  // Bulk action bar
  if(state.bulkMode && state.bulkSelected.size>0){
    const allStages=[...ACQUISITION_STAGES,...NURTURE_STAGES,...state.clients.map(c=>({id:c.name,label:c.name}))];
    html+=`<div class="bulk-bar">
      <span>${state.bulkSelected.size} selected</span>
      <select id="bulk-move-stage" style="padding:5px 8px;border-radius:6px;font-size:12px;font-family:var(--font);border:1px solid #4b5563;background:#1f2937;color:#fff">
        <option value="">Move to...</option>
        ${allStages.map(s=>`<option value="${esc(s.id)}">${esc(s.label||s.id)}</option>`).join('')}
      </select>
      <button class="bulk-action" onclick="bulkMoveStage()">Move</button>
      <button class="bulk-action" onclick="bulkAddActivity()" style="background:#2563eb">+ Activity</button>
      <button class="bulk-danger" onclick="bulkArchive()">Archive</button>
      <button class="bulk-cancel" onclick="bulkSelectAll()">Select All</button>
      <button class="bulk-cancel" onclick="toggleBulkMode()">✕ Cancel</button>
    </div>`;
  }

  // Modals
  if(state.selectedDeal) html+=renderDealModal(state.selectedDeal);
  if(state.showNew) html+=renderNewDealModal(stages);
  if(state.showAddClient) html+=renderAddClientModal();
  if(state.onboardingModal && window.renderOnboardingModal) html+=window.renderOnboardingModal();

  // Nurture modals (from banner actions on non-nurture tabs)
  if(state._nurtureEntryDealId){
    html += renderNurtureEntryModal(state._nurtureEntryDealId);
  }
  if(state._showReactivateModal){
    html += renderReactivateModal(state._reactivateNurtureId, state._reactivateDealId);
  }
  if(state._showSnoozeModal){
    html += renderSnoozeModal(state._snoozeNurtureId, state._snoozeDealId);
  }

  app.innerHTML=html;
  // Restore scroll position
  const newBoard=document.querySelector('.board');
  if(newBoard && savedScrollLeft>0) newBoard.scrollLeft=savedScrollLeft;
  app.querySelectorAll('.deal-card[data-deal-id]').forEach(card=>{
    let downTime=0, downX=0, downY=0;
    card.addEventListener('mousedown',function(e){
      downTime=Date.now(); downX=e.clientX; downY=e.clientY;
    });
    card.addEventListener('mouseup',function(e){
      if(state.bulkMode) return; // Bulk mode uses onclick handler instead
      const dt=Date.now()-downTime;
      const dx=Math.abs(e.clientX-downX);
      const dy=Math.abs(e.clientY-downY);
      // Only open if it was a quick tap (< 300ms) with minimal movement (< 5px)
      if(dt<300 && dx<5 && dy<5){
        if(e.target.closest('.status-indicator')||e.target.closest('button'))return;
        openDeal(this.dataset.dealId);
      }
    });
  });
  // Focus and caret are restored by render()'s restorePreserve() wrapper —
  // it keeps the real caret position instead of jamming it to the end.
  }catch(err){console.error('Render error:',err,err.stack);}
}

// ─── Pipeline switching (single source of truth) ───
function switchPipeline(id){
  state.pipeline=id;
  location.hash=id;
  // Clear any stuck nurture modals (and the draft that belonged to them)
  state._nurtureEntryDealId = null;
  state._nurtureEntryFromDemo = false;
  clearNurtureDraft();
  state._showReactivateModal = false;
  state._reactivateNurtureId = null;
  state._reactivateDealId = null;
  state._showSnoozeModal = false;
  state._snoozeNurtureId = null;
  state._snoozeDealId = null;
  // Close deal modal if open
  state.selectedDeal = null;
  // Always reset sub-tabs to default on any pipeline switch
  state.acquisitionSubTab = 'pipeline';
  state.clientLeadsSubTab = 'pipeline';
  state.trackerShown = 0;
  state.renewalsSubTab = 'pipeline';
  state.coldCallSubTab = 'queue';
  state.nurtureSubTab = 'manual';
  state._nurtureLoaded = false;
  render();
}

// ─── Client Leads sub-tab switching ───
// Mirrors the choice into the URL so a reload — including the one a new deploy
// triggers automatically — comes back to the same sub-tab instead of Pipeline.
function switchClientLeadsTab(tab){
  state.clientLeadsSubTab = tab;
  state.trackerShown = 0;
  location.hash = tab === 'pipeline' ? 'client_leads' : 'client_leads/' + tab;
  render();
}
window.switchClientLeadsTab = switchClientLeadsTab;


// ─── Window exposures for inline HTML onclick handlers ───
// state is deferred because app.js re-exports it from state.js,
// and render.js evaluates before app.js finishes (circular import TDZ)
setTimeout(() => { window.state = state; }, 0);
window.render = render;
window.refreshModal = refreshModal;
window.switchPipeline = switchPipeline;
function switchAcqSubTab(tab) {
  state.acquisitionSubTab = tab;
  if (tab === 'journey') state.renewalsSubTab = 'pipeline';
  location.hash = tab === 'pipeline' ? 'acquisition' : 'acquisition/' + tab;
  render();
}
window.switchAcqSubTab = switchAcqSubTab;

// ─── Back / Forward ───
// Every tab switch pushes a hash, so the browser's Back (or a trackpad swipe off
// the left edge of the board) rewrites the URL to the previously visited tab.
// Nothing listened, so the screen stayed put while the URL pointed elsewhere —
// and the next reload (the automatic one a deploy triggers on tab focus) opened
// that other tab instead of the Sales Pipeline (Lars, 2026-10-05). Follow the
// hash so the URL and the screen never disagree.
const ACQ_SUBTABS = ['pipeline','nurture','demo_tracker','journey'];
const CL_SUBTABS = ['pipeline','checkins','lead_tracker','weekly_updates','analysis'];
window.addEventListener('hashchange', () => {
  const [p, sub, ciName] = location.hash.replace('#','').split('/');
  if (p === 'renewals') { location.replace('#acquisition/journey' + (sub === 'schedule' ? '/schedule' : '')); return; } // old bookmark
  if (!getVisiblePipelinesWithArchive().some(x => x.id === p)) return;
  const acqSub = p === 'acquisition' && ACQ_SUBTABS.includes(sub) ? sub : 'pipeline';
  const clSub = p === 'client_leads' && CL_SUBTABS.includes(sub) ? sub : 'pipeline';
  const rnSub = p === 'acquisition' && sub === 'journey' && ciName === 'schedule' ? 'schedule' : 'pipeline';
  const ccSub = p === 'cold_calling' && COLD_CALL_SUBTABS.includes(sub) ? sub : 'queue';
  let ciClient = state.checkinClient;
  if (clSub === 'checkins' && ciName) { try { ciClient = decodeURIComponent(ciName); } catch {} }
  // Our own switch*() calls set state before the hash, so they land here as no-ops.
  if (state.pipeline === p && state.acquisitionSubTab === acqSub && state.clientLeadsSubTab === clSub && state.renewalsSubTab === rnSub && state.coldCallSubTab === ccSub && state.checkinClient === ciClient) return;
  state.checkinClient = ciClient;
  state.pipeline = p;
  state.acquisitionSubTab = acqSub;
  state.clientLeadsSubTab = clSub;
  state.trackerShown = 0;
  state.renewalsSubTab = rnSub;
  state.coldCallSubTab = ccSub;
  state.selectedDeal = null;
  render();
});
window.switchTrackerView = (view) => { state.trackerView = view; state.trackerShown = 0; render(); };
