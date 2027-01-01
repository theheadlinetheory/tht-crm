// ═══════════════════════════════════════════════════════════
// DEALS — CRUD operations, bulk actions, drag-drop
// ═══════════════════════════════════════════════════════════
import { state, store, pendingWrites, pendingDealFields, deletedDealIds } from './app.js?v=20270101190000';
import { render } from './render.js?v=20270101190000';
import { sbCreateDeal, sbUpdateDeal, sbPurgeDeal, archiveDealNow, archiveDealsNow, sbRestoreFromArchive, sbCreateActivity, camelToSnake, invokeEdgeFunction, showToast } from './api.js?v=20270101190000';
import { restoreClears, archiveCard, knownVersion } from './archive-core.js?v=20270101190000';
import { showAcquisitionRemovalPicker, recordWonOnTimeline } from './removal-reason.js?v=20270101190000';
import { uid, getToday, str } from './utils.js?v=20270101190000';
import { requestTrackerRemoval } from './tracker-removal.js?v=20270101190000';
import { supabase } from './supabase-client.js?v=20270101190000';
import { optimistic, moveCard, createKeyedQueue } from './write-safety.js?v=20270101190000';
import { notSaved } from './not-saved.js?v=20270101190000';
import { clientIdAt, stageNow, storedStages } from './client-identity.js?v=20270101190000';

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

// Archive a deal. ONE server call (archive_deal): the full copy of the row is taken there and the deal is
// cancelled in the same transaction, so it is never "gone from the board but not in the archive", and never
// archived with a stale or partial copy.
// Resolves { ok:true, already } once the deal IS archived (already = someone else, or an earlier try, got there
// first). REJECTS when it was not archived: the card is put back on the board and a toast says why. A caller
// that archives as its last step (pass-off, Won, remove-lead) must not report success unless this resolved.
export async function deleteDeal(id, archiveStatus, clientName, opts){
  const onBoard=state.deals.find(d=>d.id===id);
  const status=archiveStatus||'Deleted/Lost';
  const cName=clientName||(onBoard?onBoard.stage:'');
  // The Won wizard passes the card it opened (opts.deal): on a Retry, or after a colleague archived it first, it has
  // already left the board, and the Won follow-ups still need it.
  const deal=onBoard||opts?.deal;
  const wonAcq=status==='Closed Won' && deal && deal.pipeline==='Acquisition';
  const acts=state.activities.filter(a=>String(a.dealId)===String(id));
  // The card as it is now: the Won mark reads its stage after it has left the board.
  const before=deal?{...deal}:null;
  // checkVersion (a person archiving from a card): ask before archiving over a change this tab has not seen. Not for
  // the automated flows (pass-off, Won wizard, booked routing), which write to the deal themselves just before.
  const expectedUpdatedAt=opts&&opts.checkVersion&&onBoard?knownVersion(onBoard.lastUpdated):null;
  pendingWrites.value++;
  try {
    return await archiveCard({
      takeOffBoard(){
        deletedDealIds.add(id);
        localStorage.setItem('tht_deletedDeals',JSON.stringify([...deletedDealIds]));
        store.removeDeal(id, {silent: true});
        store.removeActivitiesForDeal(id, {silent: true});
        store.set({selectedDeal: null});
      },
      archive: () => archiveDealNow(id, status, {clientName: cName, expectedUpdatedAt}),
      putBack(e){
        // Not archived: the deal is still live on the server. Put the card (and its tasks) back;
        // archiveDealNow has already said why.
        console.error('Archive failed:',e);
        // Already archived as something else: it is not on the board any more, so it does not come back.
        if(e && e.result==='archived_differently'){ render(); return; }
        deletedDealIds.delete(id);
        localStorage.setItem('tht_deletedDeals',JSON.stringify([...deletedDealIds]));
        if(onBoard && !state.deals.some(d=>d.id===id)){
          store.addDeal(onBoard, {silent: true});
          for(const a of acts) if(!state.activities.some(x=>x.id===a.id)) store.addActivity(a, {silent: true});
          render();
        }
      },
      afterArchived(){
        // Only once the archive is real (these used to fire first, and so also ran for an archive that then
        // failed). Closing an acquisition deal Won answers its demo on the Timeline, so the Demo Tracker fills
        // itself (removal-reason.js; opts.asOf: the date closed, from the Won modal) …
        if(wonAcq) recordWonOnTimeline(id, {...(opts||{}), deal: before});
        // … and the won client moves on to the Renewal board. The archive row records the win (every won
        // metric reads it); the Renewal card is a new deal (renewal-pipeline.js). Both skip what already exists.
        if(wonAcq){
          import('./renewal-pipeline.js?v=20270101190000').then(m=>m.createRenewalCard(deal, clientName||deal.company))
            .catch(e=>console.error('[deleteDeal] renewal card not created:', e));
        }
        requestTrackerRemoval(invokeEdgeFunction, id, status); // never for a delivered lead (A1#1, 2026-11-13)
      },
    });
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

const MOVE_TIMEOUT_MS = 15000; // a request that never answers counts as a lost answer
async function moveRow(id, from, to){
  let q = supabase.from('deals').update({ stage: to }).eq('id', id).eq('lead_status', 'active');
  const names = storedStages(id, from); // two when the card still stands under its client's former name
  q = from == null ? q.is('stage', null) : names.length > 1 ? q.in('stage', names) : q.eq('stage', from);
  const { data, error } = await q.select('updated_at').abortSignal(AbortSignal.timeout(MOVE_TIMEOUT_MS));
  if(error) throw error;
  return data && data.length ? data[0].updated_at : null;
}
async function readRow(id){
  const { data, error } = await supabase.from('deals').select('stage,client_id,updated_at,lead_status').eq('id', id).abortSignal(AbortSignal.timeout(MOVE_TIMEOUT_MS)).maybeSingle();
  if(error) throw error;
  return data ? { stage: stageNow(state.clients, data.stage, data.client_id), updatedAt: data.updated_at, live: data.lead_status === 'active' } : null;
}
const clearPendingStage = (id, stage) => {
  const pending = pendingDealFields[String(id)];
  if(pending && pending.stage === stage){ delete pending.stage; delete pending.clientId; }
  if(pending && Object.keys(pending).length === 0) delete pendingDealFields[String(id)];
};
// Show the move at once, save it only if the card is still in the column it was dragged from, and put the card
// back (or where the server has it) when it did not move. Moves of one card are saved one after another, so a second
// drag made while the first is still saving starts from where the first left the card.
// Resolves null when it did not move, else { from, elsewhere } (elsewhere: someone else had already made the move).
const latestMove = new Map();   // card → the newest move asked for; an older one leaves the screen alone
const serverStage = new Map();  // card → where the server has it, kept while moves of it are queued
let moveCount = 0;
const moveQueue = createKeyedQueue(key => { serverStage.delete(key); latestMove.delete(key); });
function saveMove(id, from, to){
  const key = String(id), mine = ++moveCount;
  const card = () => state.deals.find(x => String(x.id) === key);
  const newest = () => latestMove.get(key) === mine;
  let done = null;
  latestMove.set(key, mine);
  // On screen now, whatever is still saving. The column's client comes with it, as in the database: a card's id
  // decides where it stands (client-identity.js), so the old one would pull it back at the next sync.
  const stand = (d, stage, id = clientIdAt(state.clients, d, stage)) => { d.stage = stage; d.clientId = id; };
  const shown = card(), fromId = shown ? shown.clientId ?? null : null;
  if(shown) stand(shown, to);
  // So a sync landing during the save doesn't show the old column.
  const pending = (pendingDealFields[key] ||= {});
  pending.stage = to;
  if(shown) pending.clientId = shown.clientId;
  render();
  return moveQueue(key, () => optimistic({
    apply(){},
    async write(){
      try {
        let start = serverStage.has(key) ? serverStage.get(key) : from;
        if(start === undefined) start = (await readRow(id))?.stage; // the move before could not be confirmed
        if(start === to) done = { from: to, elsewhere: true };
        else {
          const r = await moveCard({ id, from: start, to, update: moveRow, read: readRow });
          done = { from: start, elsewhere: !!r.elsewhere };
          const d = card(); if(d) d.lastUpdated = r.updatedAt;
        }
        serverStage.set(key, to);
        if(newest()){
          clearPendingStage(key, to);
          const d = card(); if(d && d.stage !== to){ stand(d, to); render(); }
        }
      } catch(e) {
        const before = serverStage.has(key) ? serverStage.get(key) : from;
        serverStage.set(key, e.stage !== undefined ? e.stage : e.unconfirmed ? undefined : before);
        throw e;
      }
    },
    rollback(){
      if(!newest()) return;
      clearPendingStage(key, to);
      const d = card();
      const back = serverStage.get(key) ?? from;
      if(d && d.stage === to){ if(back === from) stand(d, from, fromId); else stand(d, back); }
      render();
    },
    onFail(e){
      const d = card();
      notSaved('Move card', e, { deal: key }, 'Move ' + ((d && (d.company || d.contact)) || 'card') + ' to ' + to);
    },
  })).then(() => done);
}

/** The stage list on an open card: the same move as a drag (only from the column shown, put back when refused). */
export async function moveCardStage(id, from, to){
  pendingWrites.value++;
  try { return await saveMove(id, from, to); }
  finally { pendingWrites.value--; }
}

export async function moveDeal(dealId,newStage){
  const d=state.deals.find(x=>x.id===dealId);
  const shownStage=d?d.stage:null;
  if(d && shownStage===newStage) return;
  pendingWrites.value++;
  let moved=null;
  try { moved = await saveMove(dealId, shownStage, newStage); }
  finally { pendingWrites.value--; }
  if(!moved) return;
  const fromStage=moved.from;
  if(d && (newStage==='Discovery Scheduled' || newStage==='Demo Scheduled') && d.bookedDate && /^\d{4}-\d{2}-\d{2}$/.test(d.bookedDate)){
    const { generateAppointmentSequence } = await import('./activities.js?v=20270101190000');
    generateAppointmentSequence({ ...d, stage: newStage }); // skips steps the card already has
  }
  if(d && newStage==='No Show'){
    const { assignNoShowSequence } = await import('./activities.js?v=20270101190000');
    assignNoShowSequence(d); // skips steps the card already has for the same day
    if(moved.elsewhere) return; // whoever made the move wrote the mark
    // The stage is overwritten the moment the card moves on; the Timeline is not. Write the no-show as the mark
    // the outcome dropdown would have written, dated at the booked day, so the sales pipeline keeps it after the lead
    // rebooks (Cole McRae, 2026-10-09: no-show on 10-05, rebooked, card moved to Under Review — the no-show vanished
    // and the ledger read the missed slot as the held demo).
    try {
      const { markDemo, markDisco } = await import('./disco-outcome.js?v=20270101190000');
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
  const from=new Map(ids.map(id=>[id, state.deals.find(x=>x.id===id)?.stage]));
  state.bulkSelected=new Set();
  state.bulkMode=false;
  render();
  pendingWrites.value++;
  try{
    // Each card on its own: one that cannot move goes back and is named, the rest still move.
    for(const id of ids){ if(from.get(id)!==stage) await saveMove(id, from.get(id), stage); }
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
  const { addActivity } = await import('./activities.js?v=20270101190000');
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

// Bulk archive: ONE server call for the whole selection (archive_deals). Each deal's copy is taken on the
// server, so a snapshot can no longer come out empty, and each deal gets its own answer: the ones that could
// not be archived go back on the board and the user is told how many.
async function executeBulkArchive(reason){
  const ids=[...state.bulkSelected].map(String);
  if(!ids.length) return;
  const cards=new Map(ids.map(id=>[id, state.deals.find(x=>String(x.id)===id)]));
  const acts=state.activities.filter(a=>ids.includes(String(a.dealId)));
  for(const id of ids){
    deletedDealIds.add(id);
    store.removeDeal(id, {silent: true});
    store.removeActivitiesForDeal(id, {silent: true});
  }
  localStorage.setItem('tht_deletedDeals',JSON.stringify([...deletedDealIds]));
  store.set({bulkSelected: new Set(), bulkMode: false});
  pendingWrites.value++;
  let out;
  try{ out = await archiveDealsNow(ids, reason); }
  finally{ pendingWrites.value--; }
  for(const id of out.archivedIds) requestTrackerRemoval(invokeEdgeFunction, id, reason);
  if(out.failed.length || out.otherwise.length){
    for(const {id} of out.failed){
      deletedDealIds.delete(id);
      const d=cards.get(id);
      if(d && !state.deals.some(x=>String(x.id)===id)) store.addDeal(d, {silent: true});
    }
    for(const a of acts) if(out.failed.some(f=>f.id===String(a.dealId)) && !state.activities.some(x=>x.id===a.id)) store.addActivity(a, {silent: true});
    localStorage.setItem('tht_deletedDeals',JSON.stringify([...deletedDealIds]));
    showToast(out.message, 'error');
    render();
  }
  return out;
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
  const { confirmRestore } = await import('./archive.js?v=20270101190000');
  if(!await confirmRestore(ids)) return;
  state.bulkSelected=new Set();
  state.bulkMode=false;
  let failed=0;
  const notes=[];
  pendingWrites.value++;
  try{
    for(const id of ids){
      try{
        const out = await sbRestoreFromArchive(id, restoreClears());
        if(out.note) notes.push(out.note);
        deletedDealIds.delete(String(id));
        store.removeArchiveItem(id, {silent: true});
      }catch(e){ failed++; console.error('Restore failed:', id, e && e.message || e); } // sbRestoreFromArchive has said why
    }
    localStorage.setItem('tht_deletedDeals',JSON.stringify([...deletedDealIds]));
  }finally{ pendingWrites.value--; }
  if(failed) showToast(`${failed} of ${ids.length} could not be restored and ${failed===1?'is':'are'} still in the archive.`, 'error');
  // A card that moved column, or came back without its appointment, is worth a word.
  else if(notes.length) showToast(`${notes.length} of ${ids.length} restored: ${notes[0]}${notes.length>1?' (and others like it)':''}`, 'success');
  // After the counter is back down: initialSync does nothing while a write is in flight.
  const { initialSync } = await import('./api.js?v=20270101190000');
  await initialSync();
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
// Inline handlers do not await: deleteDeal has already put the card back and said why.
window.deleteDeal = (id, status, clientName, opts) => deleteDeal(id, status, clientName, {checkVersion: true, ...opts}).catch(() => {});
