// ═══════════════════════════════════════════════════════════
// DEALS — CRUD operations, bulk actions, drag-drop
// ═══════════════════════════════════════════════════════════
import { state, store, pendingWrites, pendingDealFields, deletedDealIds } from './app.js?v=20261226224505';
import { render } from './render.js?v=20261226224505';
import { sbCreateDeal, sbUpdateDeal, sbDeleteDeal, sbPurgeDeal, sbArchiveDeal, sbRestoreFromArchive, sbCreateActivity, camelToSnake, invokeEdgeFunction } from './api.js?v=20261226224505';
import { showAcquisitionRemovalPicker, recordWonOnTimeline } from './removal-reason.js?v=20261226224505';
import { uid, getToday, str } from './utils.js?v=20261226224505';
import { requestTrackerRemoval } from './tracker-removal.js?v=20261226224505';

const TODAY = getToday;

export async function createDeal(form){
  const pip=state.pipeline==="acquisition"?"Acquisition":state.pipeline==="nurture"?"Nurture":"Client";
  const deal={...form,id:uid(),pipeline:pip,flag:"",createdDate:TODAY(),lastUpdated:TODAY()};
  store.addDeal(deal);
  await sbCreateDeal(camelToSnake(deal));
}

export async function saveDeal(updated){
  store.updateDeal(updated.id, {...updated, lastUpdated: TODAY()}, {silent: true});
  store.set({selectedDeal: null});
  pendingWrites.value++;
  try { const {id, ...fields} = updated; await sbUpdateDeal(id || updated.id, camelToSnake(fields)); }
  finally { pendingWrites.value--; }
}

export async function deleteDeal(id, archiveStatus, clientName, opts){
  const deal=state.deals.find(d=>d.id===id);
  const status=archiveStatus||'Deleted/Lost';
  // Closing an acquisition deal Won (drag, Won modal) also answers its demo on
  // the Timeline, so the Demo Tracker fills itself (removal-reason.js).
  if(status==='Closed Won' && deal && deal.pipeline==='Acquisition') recordWonOnTimeline(id, opts); // opts.asOf: the date closed (Won modal)
  const cName=clientName||(deal?deal.stage:'');
  const pipeline=deal?deal.pipeline:'';
  // A won client moves on to the Renewal board rather than leaving the CRM. The archive row below still
  // records the win (every won metric reads it); the Renewal card is a new deal (renewal-pipeline.js).
  if(status==='Closed Won' && deal && deal.pipeline==='Acquisition'){
    import('./renewal-pipeline.js?v=20261226224505').then(m=>m.createRenewalCard(deal, clientName||deal.company))
      .catch(e=>console.error('[deleteDeal] renewal card not created:', e));
  }
  deletedDealIds.add(id);
  localStorage.setItem('tht_deletedDeals',JSON.stringify([...deletedDealIds]));
  store.removeDeal(id, {silent: true});
  store.removeActivitiesForDeal(id, {silent: true});
  store.set({selectedDeal: null});
  pendingWrites.value++;
  try { await sbArchiveDeal(id, JSON.stringify({...deal, archiveStatus:status, pipeline, clientName:cName})); await sbDeleteDeal(id); requestTrackerRemoval(invokeEdgeFunction, id, status); } // never for a delivered lead (A1#1, 2026-11-13)
  catch(e){
    // Never cancel a deal with no archive row — it would vanish from the board
    // AND the Archive tab. Put it back; sbCall has already shown the error toast.
    console.error('Archive failed — deal kept on the board:',e);
    deletedDealIds.delete(id);
    localStorage.setItem('tht_deletedDeals',JSON.stringify([...deletedDealIds]));
    if(deal && !state.deals.some(d=>d.id===id)) store.addDeal(deal);
  }
  finally { pendingWrites.value--; }
}

// Erase a test/junk deal everywhere, as if it was never in the CRM. Not an archive:
// nothing is kept, and no metric counts it. Admin only (enforced by purge_deal).
export async function purgeDeal(id){
  deletedDealIds.add(id);
  localStorage.setItem('tht_deletedDeals',JSON.stringify([...deletedDealIds]));
  store.removeDeal(id, {silent: true});
  store.removeActivitiesForDeal(id, {silent: true});
  store.set({selectedDeal: null});
  pendingWrites.value++;
  try { await sbPurgeDeal(id); }
  finally { pendingWrites.value--; }
}

export async function moveDeal(dealId,newStage){
  const d=state.deals.find(x=>x.id===dealId);
  const fromStage=d?d.stage:null;
  if(d){d.stage=newStage;d.lastUpdated=TODAY();}
  // Track pending stage so sync doesn't revert it
  if(!pendingDealFields[String(dealId)]) pendingDealFields[String(dealId)]={};
  pendingDealFields[String(dealId)].stage=newStage;
  render();
  pendingWrites.value++;
  try {
    await sbUpdateDeal(dealId, {stage:newStage});
    // Clear pending after successful save
    const pending=pendingDealFields[String(dealId)];
    if(pending && pending.stage===newStage) delete pending.stage;
    if(pending && Object.keys(pending).length===0) delete pendingDealFields[String(dealId)];
  } finally { pendingWrites.value--; }
  if(d && (newStage==='Discovery Scheduled' || newStage==='Demo Scheduled') && d.bookedDate && /^\d{4}-\d{2}-\d{2}$/.test(d.bookedDate)){
    const { generateAppointmentSequence } = await import('./activities.js?v=20261226224505');
    generateAppointmentSequence(d);
  }
  if(d && newStage==='No Show'){
    const { assignNoShowSequence } = await import('./activities.js?v=20261226224505');
    assignNoShowSequence(d);
    // The stage is overwritten the moment the card moves on; the Timeline is not. Write the no-show as the mark
    // the outcome dropdown would have written, dated at the booked day, so the sales pipeline keeps it after the lead
    // rebooks (Cole McRae, 2026-10-09: no-show on 10-05, rebooked, card moved to Under Review — the no-show vanished
    // and the ledger read the missed slot as the held demo).
    try {
      const { markDemo, markDisco } = await import('./disco-outcome.js?v=20261226224505');
      const asOf = /^\d{4}-\d{2}-\d{2}$/.test(String(d.bookedDate||'')) ? d.bookedDate : undefined;
      const opts = asOf ? { asOf } : undefined;
      if (['Demo Scheduled','Under Review','Waiting for Payment/Contract'].includes(fromStage)) await markDemo(dealId, 'No-Show', opts);
      else if (fromStage==='Discovery Scheduled') await markDisco(dealId, 'No-show', opts);
    } catch (e) { console.warn('[moveDeal] no-show mark not written:', e && e.message || e); }
  }
}

// ═══════════════════════════════════════════════════════════
// BULK SELECT & ACTIONS
// ═══════════════════════════════════════════════════════════
export function toggleBulkMode(){
  state.bulkMode=!state.bulkMode;
  state.bulkSelected=new Set();
  render();
}

export function toggleBulkSelect(id){
  if(state.bulkSelected.has(id)) state.bulkSelected.delete(id);
  else state.bulkSelected.add(id);
  render();
}

export function bulkSelectAll(){
  const pipMap={'acquisition':'Acquisition','client_leads':'Client','nurture':'Nurture'};
  const pip=pipMap[state.pipeline]||null;
  const visible=pip?state.deals.filter(d=>d.pipeline===pip):state.deals;
  if(state.bulkSelected.size===visible.length){ state.bulkSelected=new Set(); }
  else { state.bulkSelected=new Set(visible.map(d=>d.id)); }
  render();
}

export async function bulkMoveStage(){
  const sel=document.getElementById('bulk-move-stage');
  const stage=sel?sel.value:'';
  if(!stage){ alert('Select a stage to move to.'); return; }
  const ids=[...state.bulkSelected];
  if(!confirm('Move '+ids.length+' deal'+(ids.length!==1?'s':'')+' to "'+stage+'"?')) return;
  for(const id of ids){
    const d=state.deals.find(x=>x.id===id);
    if(d){ d.stage=stage; d.lastUpdated=TODAY(); }
  }
  state.bulkSelected=new Set();
  state.bulkMode=false;
  render();
  pendingWrites.value++;
  try{
    for(const id of ids){ await sbUpdateDeal(id, {stage}); }
  }finally{ pendingWrites.value--; }
}

export async function bulkAddActivity(){
  const type=prompt('Activity type (Call, Email, Text, Task, Meeting):','Call');
  if(!type) return;
  const subject=prompt('Subject:',type);
  if(subject===null) return;
  const dueDate=prompt('Due date (YYYY-MM-DD):',TODAY());
  if(!dueDate||!dueDate.match(/^\d{4}-\d{2}-\d{2}$/)) return;
  const ids=[...state.bulkSelected];
  if(!confirm('Add "'+subject+'" activity to '+ids.length+' deal'+(ids.length!==1?'s':'')+'?')) return;
  const { addActivity } = await import('./activities.js?v=20261226224505');
  for(const dealId of ids){
    addActivity(dealId,{type,subject,dueDate,dayLabel:''});
  }
  store.set({bulkSelected: new Set(), bulkMode: false});
}

export async function bulkArchive(){
  const ids=[...state.bulkSelected];
  if(!ids.length) return;
  // All acquisition leads → the sales-pipeline reason list (removal-reason.js).
  const selected = ids.map(id => state.deals.find(d => String(d.id) === String(id))).filter(Boolean);
  if(selected.length && selected.every(d => d.pipeline === 'Acquisition')){
    showAcquisitionRemovalPicker(ids, {
      onPick: (label) => executeBulkArchive(label),
      onNurture: () => window.doBulkMoveToNurture(),
    });
    return;
  }

  const existing = document.getElementById('archive-reason-picker');
  if (existing) existing.remove();
  const div = document.createElement('div');
  div.id = 'archive-reason-picker';
  div.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.5);display:flex;justify-content:center;align-items:center';
  div.onclick = (e) => { if (e.target === div) div.remove(); };

  const count = ids.length;
  const label = count + ' deal' + (count !== 1 ? 's' : '');

  div.innerHTML = `<div style="background:#fff;border-radius:12px;padding:24px;width:340px;box-shadow:0 8px 30px rgba(0,0,0,.2)">
    <h3 style="margin:0 0 16px;font-size:16px">Archive ${label} — why?</h3>
    <div style="display:flex;flex-direction:column;gap:8px">
      <button class="btn" style="width:100%;justify-content:start;padding:10px 14px;background:#fef2f2;color:#dc2626;border:1px solid #fecaca" onclick="document.getElementById('archive-reason-picker').remove();doBulkArchiveWithReason('Closed Lost')">Closed Lost</button>
      <button class="btn" style="width:100%;justify-content:start;padding:10px 14px;background:#fef9c3;color:#a16207;border:1px solid #fde68a" onclick="document.getElementById('archive-reason-picker').remove();doBulkArchiveWithReason('Bad Lead')">Bad Lead</button>
      <button class="btn" style="width:100%;justify-content:start;padding:10px 14px;background:#f0fdf4;color:#059669;border:1px solid #a7f3d0" onclick="document.getElementById('archive-reason-picker').remove();doBulkMoveToNurture()">Move to Nurture</button>
      <button class="btn" style="width:100%;justify-content:start;padding:10px 14px;background:#eff6ff;color:#2563eb;border:1px solid #bfdbfe" onclick="var r=prompt('Enter reason:');if(r){document.getElementById('archive-reason-picker').remove();doBulkArchiveWithReason(r);}">Custom...</button>
    </div>
    <button class="btn btn-ghost" style="width:100%;margin-top:12px;font-size:12px" onclick="document.getElementById('archive-reason-picker').remove()">Cancel</button>
  </div>`;
  document.body.appendChild(div);
}

async function executeBulkArchive(reason){
  const ids=[...state.bulkSelected];
  // Keep each card BEFORE it leaves state.deals: the loop below used to look it up afterwards, found
  // nothing, and archived {"archiveStatus": reason} — a snapshot with no lead in it.
  const cards=new Map(ids.map(id=>[id, state.deals.find(x=>String(x.id)===String(id))]));
  for(const id of ids){
    deletedDealIds.add(String(id));
    store.removeDeal(id, {silent: true});
    store.removeActivitiesForDeal(id, {silent: true});
  }
  localStorage.setItem('tht_deletedDeals',JSON.stringify([...deletedDealIds]));
  store.set({bulkSelected: new Set(), bulkMode: false});
  pendingWrites.value++;
  try{
    for(const id of ids){ const d=cards.get(id); await sbArchiveDeal(id, JSON.stringify({...d, archiveStatus:reason})); await sbDeleteDeal(id); requestTrackerRemoval(invokeEdgeFunction, id, reason); }
  }finally{ pendingWrites.value--; }
}
window.doBulkArchiveWithReason = (reason) => executeBulkArchive(reason);
window.doBulkMoveToNurture = () => {
  state._bulkNurtureIds = [...state.bulkSelected];
  state._nurtureEntryDealId = state._bulkNurtureIds[0];
  state._nurtureEntryBulk = true;
  state.bulkSelected = new Set();
  state.bulkMode = false;
  render();
};

export async function bulkRestoreFromArchive(){
  const ids=[...state.bulkSelected];
  if(!confirm('Restore '+ids.length+' deal'+(ids.length!==1?'s':'')+' from archive?')) return;
  state.bulkSelected=new Set();
  state.bulkMode=false;
  pendingWrites.value++;
  try{
    for(const id of ids){
      await sbRestoreFromArchive(id);
    }
    const { initialSync } = await import('./api.js?v=20261226224505');
    initialSync();
  }finally{ pendingWrites.value--; }
}

// ─── Drag & Drop ───
export function doDragOver(colEl){
  colEl.classList.add('drag-over');
}

export function doDragLeave(evt,colEl){
  if(!colEl.contains(evt.relatedTarget)){
    colEl.classList.remove('drag-over');
  }
}

export function clearAllDragOver(){
  document.querySelectorAll('.drag-over').forEach(el=>el.classList.remove('drag-over'));
}

export function doDrop(stageKey){
  clearAllDragOver();
  if(!state.dragId) return;
  const stage = decodeURIComponent(escape(atob(stageKey)));
  moveDeal(state.dragId, stage);
  state.dragId=null;
}

// Expose to inline HTML handlers
window.toggleBulkMode = toggleBulkMode;
window.toggleBulkSelect = toggleBulkSelect;
window.bulkSelectAll = bulkSelectAll;
window.bulkMoveStage = bulkMoveStage;
window.bulkAddActivity = bulkAddActivity;
window.bulkArchive = bulkArchive;
window.bulkRestoreFromArchive = bulkRestoreFromArchive;
window.doDragOver = doDragOver;
window.doDragLeave = doDragLeave;
window.doDrop = doDrop;
window.clearAllDragOver = clearAllDragOver;
window.moveDeal = moveDeal;
window.deleteDeal = deleteDeal;
