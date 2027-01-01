// ═══════════════════════════════════════════════════════════
// ARCHIVE — Admin archive (Deals sheet archive), load/render
// ═══════════════════════════════════════════════════════════
import { state, store, pendingWrites, deletedDealIds } from './app.js?v=20270101210000';
import { render } from './render.js?v=20270101210000';
import { sbGetArchive, sbGetArchiveSnapshots, sbRestoreFromArchive, normalizeRow, supabase, showToast } from './api.js?v=20270101210000';
import { checked } from './write-safety.js?v=20270101210000';
import { notSaved } from './not-saved.js?v=20270101210000';
import { snapshotToCard, restoreClears, deliveredOn } from './archive-core.js?v=20270101210000';
import { esc, str, fmtDate } from './utils.js?v=20270101210000';
import { registerActions } from './delegate.js?v=20270101210000';
import { openDeal } from './deal-modal.js?v=20270101210000';
import { filterSelect } from './html-helpers.js?v=20270101210000';
import { loadJourneys, journeyFor, LEFT_AT_OPTIONS, WHY_OPTIONS } from './archive-journey.js?v=20270101210000';
import { withTimeout } from './sync-control.js?v=20270101210000';
import { ARCHIVE_PAGE, archivePage, archiveMoreHtml } from './archive-page.js?v=20270101210000';
import { adoptArchive } from './client-identity.js?v=20270101210000';

// One load at a time: the archive screen asks for it on every redraw until it is there.
// A read that never answers ends after this long, or no later load could ever start.
const LOAD_TIMEOUT_MS=60000;
let loading=null;
export function loadArchive(silent){
  // Started a tick later: readArchive redraws at once, and that redraw asks again.
  loading ||= Promise.resolve().then(()=>readArchive(silent)).finally(()=>{ loading=null; });
  return loading;
}
async function readArchive(silent){
  if(!silent){
    state.archiveLoaded=false;
    render();
  }
  let listed=false;
  try {
    const data=await withTimeout(sbGetArchive(), LOAD_TIMEOUT_MS);
    listed=true;
    if(Array.isArray(data)){
      const parsed = data.map(row => {
        const deal = {
          id: row.id,
          archivedAt: row.archived_at,
          archiveStatus: row.archive_status,
          company: row.company || '',
          contact: row.contact || '',
          email: row.email || '',
          pipeline: row.pipeline || '',
          stage: row.stage || '',
          clientName: row.client_name || row.stage || '',
          location: row.location || '',
          clientId: row.client_id || null,
        };
        if(deal.archiveStatus && deal.archiveStatus.startsWith('Passed Off')) deal.archiveStatus='Passed Off';
        return deal;
      });
      store.setArchiveData(adoptArchive(parsed, state.clients), {silent: true});
    }
    await withTimeout(loadJourneys(), LOAD_TIMEOUT_MS); // where each lead left the funnel, and why — for the two filters on both archive screens
  } catch(e){
    console.warn('Failed to load archive:', e);
    // There is one toast on screen: this replaces the one the read itself may have raised.
    if(!listed) showToast('Archive could not be loaded. Press Refresh to try again.', 'error');
  }
  state.archiveLoaded=true;
  render();
}

/** "Demo held · Said no / lost" with the recorded reason underneath — the same cell on both archive screens. */
export function journeyCell(dealId){
  const j = journeyFor(dealId);
  if (j.leftAt === 'Not in the funnel') return `<span style="color:var(--text-muted)">Not in the funnel</span>`;
  return `<div style="font-weight:600;color:#1e1b4b">${esc(j.leftAt)}${j.why ? ` <span style="font-weight:400;color:var(--text-muted)">· ${esc(j.why)}</span>` : ''}</div>` +
         (j.reason ? `<div style="font-size:10px;color:var(--text-muted);max-width:260px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(j.reason)}">${esc(j.reason)}</div>` : '');
}

export function renderArchiveTab(){
  if(!state.archiveLoaded){
    return `<div style="padding:40px;text-align:center;color:var(--text-muted)">
      <div class="loading-spinner"></div>
      <div style="margin-top:12px;font-size:13px">Loading archive...</div>
    </div>`;
  }

  let filtered=[...state.archiveData];
  if(state.archiveFilterPipeline) filtered=filtered.filter(d=>d.pipeline===state.archiveFilterPipeline);
  if(state.archiveFilterStatus) filtered=filtered.filter(d=>d.archiveStatus===state.archiveFilterStatus);
  if(state.archiveFilterClient) filtered=filtered.filter(d=>d.clientName===state.archiveFilterClient);
  if(state.archiveFilterLeftAt) filtered=filtered.filter(d=>journeyFor(d.id).leftAt===state.archiveFilterLeftAt);
  if(state.archiveFilterWhy) filtered=filtered.filter(d=>journeyFor(d.id).why===state.archiveFilterWhy);

  // Sort
  if(state.archiveSortDir==='newest'){
    filtered.sort((a,b)=>(b.archivedAt||'').localeCompare(a.archivedAt||''));
  } else {
    filtered.sort((a,b)=>(a.archivedAt||'').localeCompare(b.archivedAt||''));
  }

  const pipelines=[...new Set(state.archiveData.map(d=>d.pipeline).filter(Boolean))];
  const statuses=[...new Set(state.archiveData.map(d=>d.archiveStatus).filter(Boolean))];
  const clients=[...new Set(state.archiveData.map(d=>d.clientName).filter(Boolean))];

  let h=`<div style="padding:16px 20px">
    <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;align-items:center">
      ${filterSelect('archiveFilterPipeline', 'All Pipelines', pipelines, state.archiveFilterPipeline)}
      ${filterSelect('archiveFilterStatus', 'All Statuses', statuses, state.archiveFilterStatus)}
      ${filterSelect('archiveFilterClient', 'All Clients', clients, state.archiveFilterClient)}
      ${filterSelect('archiveFilterLeftAt', 'Left the funnel at…', LEFT_AT_OPTIONS, state.archiveFilterLeftAt)}
      ${filterSelect('archiveFilterWhy', 'Why…', WHY_OPTIONS, state.archiveFilterWhy)}
      <button class="btn btn-ghost" style="font-size:11px" data-action="archiveToggleSort">
        Sort: ${state.archiveSortDir==='newest'?'Newest First':'Oldest First'}
      </button>
      <span style="font-size:11px;color:var(--text-muted);margin-left:auto">${filtered.length} archived deals</span>
    </div>`;

  if(!filtered.length){
    h+=`<div style="text-align:center;padding:40px;color:var(--text-muted);font-size:13px">No archived deals${state.archiveFilterPipeline||state.archiveFilterStatus||state.archiveFilterClient?' matching filters':''}</div>`;
  } else {
    h+=`<table style="width:100%;border-collapse:collapse;background:#fff;border-radius:8px;overflow:hidden;border:1px solid var(--border)">
      <thead><tr style="background:#f9fafb">
        <th style="text-align:left;padding:8px 10px;font-size:11px;font-weight:700;color:var(--text-muted)">Company</th>
        <th style="text-align:left;padding:8px 10px;font-size:11px;font-weight:700;color:var(--text-muted)">Client</th>
        <th style="text-align:left;padding:8px 10px;font-size:11px;font-weight:700;color:var(--text-muted)">Status</th>
        <th style="text-align:left;padding:8px 10px;font-size:11px;font-weight:700;color:var(--text-muted)">Left the funnel at</th>
        <th style="text-align:left;padding:8px 10px;font-size:11px;font-weight:700;color:var(--text-muted)">Archived</th>
        <th style="text-align:center;padding:8px 10px;font-size:11px;font-weight:700;color:var(--text-muted)">Actions</th>
      </tr></thead><tbody>`;
    const page=archivePage(filtered, '', state.archiveShown);
    for(const d of page.rows){
      h+=`<tr style="border-top:1px solid #f3f4f6">
        <td style="padding:8px 10px;font-size:12px;font-weight:600"><span data-action="openArchivedDeal" data-id="${esc(d.id)}" style="color:#1e1b4b;text-decoration:underline dotted;cursor:pointer" title="Open the deal card — timeline, notes, everything — without restoring it">${esc(d.company||d.contact||'?')}</span></td>
        <td style="padding:8px 10px;font-size:12px;color:var(--text-muted)">${esc(d.clientName||d.stage||'')}</td>
        <td style="padding:8px 10px;font-size:11px">
          <select data-action="updateArchiveStatus" data-id="${esc(d.id)}" style="padding:4px 6px;border:1px solid var(--border);border-radius:4px;font-size:11px;font-family:var(--font)">
            <option value="Deleted/Lost" ${d.archiveStatus==='Deleted/Lost'?'selected':''}>Deleted/Lost</option>
            <option value="Closed Won" ${d.archiveStatus==='Closed Won'?'selected':''}>Closed Won</option>
            <option value="Meeting Booked" ${d.archiveStatus==='Meeting Booked'?'selected':''}>Meeting Booked</option>
            <option value="Passed Off" ${d.archiveStatus==='Passed Off'?'selected':''}>Passed Off</option>
          </select>
        </td>
        <td style="padding:8px 10px;font-size:11px">${journeyCell(d.id)}</td>
        <td style="padding:8px 10px;font-size:11px;color:var(--text-muted)">${fmtDate(d.archivedAt)||''}</td>
        <td style="text-align:center;padding:8px 10px">
          <button class="btn btn-ghost" style="font-size:10px;padding:4px 8px" data-action="restoreFromArchive" data-id="${esc(d.id)}">Restore</button>
        </td>
      </tr>`;
    }
    h+=`</tbody></table>${archiveMoreHtml(page)}`;
  }
  h+=`</div>`;
  return h;
}

// Open an archived deal's card to LOOK — timeline, notes, fields — without restoring it (Lars, 2026-09-10: Ioannis
// was unarchiving leads to see what happened). The deals row usually survives archiving (lead_status cancelled);
// older archives only have original_data. The card is parked in state.deals while open and dropped on close.
export async function openArchivedDeal(id){
  const a = state.archiveData.find(x => String(x.id) === String(id));
  try {
    let deal = null;
    const { data: rows } = await supabase.from('deals').select('*').eq('id', id).limit(1);
    if (rows && rows[0]) deal = normalizeRow(rows[0]);
    else {
      const { data: arch } = await supabase.from('archive').select('original_data').eq('id', id).limit(1);
      // Stored as real JSON (column names) or, in older archives, as a JSON string of this app's own copy.
      const card = snapshotToCard(arch && arch[0] && arch[0].original_data);
      deal = card ? normalizeRow(card) : null;
    }
    if (!deal) { alert('This archived deal has no card data left to show.'); return; }
    deal.id = id; deal.hasNewReply = false; deal.hasNewText = false;
    // Opened from outside the Archive tab (Funnel, Lead Tracker) the archive list is usually not loaded — ask for this one row so the banner still says when and why.
    let at = a ? a.archivedAt : null, status = a ? a.archiveStatus : null;
    if (!a) {
      const { data: ar } = await supabase.from('archive').select('archived_at,archive_status').eq('id', id).limit(1);
      if (ar && ar[0]) { at = ar[0].archived_at; status = ar[0].archive_status; }
    }
    deal._archived = { at, status };
    if (!state.deals.some(d => String(d.id) === String(id))) state.deals.push(deal);
    openDeal(id);
  } catch (e) { console.warn('[archive] could not open the card', e && e.message); }
}

export function archiveToggleAll(ids){
  if(state.bulkSelected.size===ids.length){
    state.bulkSelected=new Set();
  } else {
    state.bulkSelected=new Set(ids);
  }
  render();
}

export async function updateArchiveStatus(id,newStatus){
  const d=state.archiveData.find(x=>x.id===id);
  const was=d?.archiveStatus;
  if(d) d.archiveStatus=newStatus;
  render();
  pendingWrites.value++;
  try { const { error } = await checked(supabase.from('archive').update({archive_status:newStatus}).eq('id',id)); if(error) throw error; }
  catch(e){
    if(d && d.archiveStatus===newStatus) d.archiveStatus=was;
    render();
    notSaved('Archive status', e, { deal: String(id) });
  }
  finally { pendingWrites.value--; }
}

// The question before Restore. A lead that was already delivered can be delivered again once restored, so say when.
export async function confirmRestore(ids){
  const n = ids.length;
  let warn = '';
  try {
    const dates = (await sbGetArchiveSnapshots(ids.map(String))).map(r => deliveredOn(r.original_data)).filter(Boolean).sort();
    if (dates.length) {
      const day = v => isNaN(new Date(v)) ? v : new Date(v).toLocaleDateString('en-US', {month:'short', day:'numeric', year:'numeric'});
      warn = n === 1
        ? `\n\nWARNING: this lead was delivered on ${day(dates[0])}. Restoring lets it be sent to the client again, so check before pressing Pass Off.`
        : `\n\nWARNING: ${dates.length} of these were already delivered (${day(dates[0])} to ${day(dates[dates.length-1])}). Restoring lets them be sent again, so check before pressing Pass Off.`;
    }
  } catch(e) { warn = '\n\nCould not check whether it was already delivered. Look before pressing Pass Off.'; }
  return confirm((n === 1 ? 'Restore this deal from archive?' : `Restore ${n} deals from archive?`) + warn);
}

// Restore: ONE server call (restore_deal). The deal row was never deleted, so it is switched back on in place
// with its Timeline, notes and activities, in the column it was in. Nothing is deleted.
export async function restoreFromArchive(id){
  if(!await confirmRestore([id])) return;
  let out;
  pendingWrites.value++;
  try {
    out = await sbRestoreFromArchive(id, restoreClears());
  } catch(e) {
    // Still in the archive, untouched; sbRestoreFromArchive has said why.
    console.error('Restore failed:', e);
    return;
  } finally { pendingWrites.value--; }
  // Only now: let the sync show it again.
  deletedDealIds.delete(String(id));
  localStorage.setItem('tht_deletedDeals',JSON.stringify([...deletedDealIds]));
  store.removeArchiveItem(id);
  const { initialSync, showToast } = await import('./api.js?v=20270101210000');
  showToast(out.already ? 'That deal was already back on the board.' : ('Restored. ' + (out.note || '')).trim(), 'success');
  await initialSync();
}

export function toggleViewMode(){
  state.viewMode=state.viewMode==='board'?'list':'board';
  render();
}

const firstPage=()=>{ state.archiveShown=0; };

// Event delegation handlers
registerActions({
  archiveFilterPipeline(el) { firstPage(); state.archiveFilterPipeline = el.value; render(); },
  archiveFilterStatus(el) { firstPage(); state.archiveFilterStatus = el.value; render(); },
  archiveFilterClient(el) { firstPage(); state.archiveFilterClient = el.value; render(); },
  archiveFilterLeftAt(el) { firstPage(); state.archiveFilterLeftAt = el.value; render(); },
  archiveFilterWhy(el) { firstPage(); state.archiveFilterWhy = el.value; render(); },
  archiveFilterLeftAtSelect(el) { firstPage(); state.archiveFilterLeftAt = el.value; render(); },
  archiveFilterWhySelect(el) { firstPage(); state.archiveFilterWhy = el.value; render(); },
  archiveToggleSort() { firstPage(); state.archiveSortDir = state.archiveSortDir === 'newest' ? 'oldest' : 'newest'; render(); },
  updateArchiveStatus(el) { updateArchiveStatus(el.dataset.id, el.value); },
  restoreFromArchive(el) { restoreFromArchive(el.dataset.id); },
  openArchivedDeal(el) { openArchivedDeal(el.dataset.id); },
  toggleViewMode() { toggleViewMode(); },
  archiveBackToBoard() { firstPage(); state.showEmployeeArchive=false; state.archiveSearch=''; state.archiveFilterClient=''; state.archiveFilterStatus=''; state.archiveFilterLeftAt=''; state.archiveFilterWhy=''; render(); },
  archiveRefresh() { state.archiveLoaded=false; loadArchive(); },
  archiveFilterClientSelect(el) { firstPage(); state.archiveFilterClient=el.value.trim(); render(); },
  archiveFilterStatusSelect(el) { firstPage(); state.archiveFilterStatus=el.value; render(); },
  archiveSortSelect(el) { firstPage(); state.archiveSortDir=el.value; render(); },
  archiveSearchInput(el) {
    if(el.value===state.archiveSearch) return; // leaving the field fires once more
    firstPage(); state.archiveSearch=el.value; render();
  },
  archiveShowMore() { state.archiveShown=Math.max(ARCHIVE_PAGE, state.archiveShown)+ARCHIVE_PAGE; render(); },
  toggleEmployeeArchive() { firstPage(); state.showEmployeeArchive=!state.showEmployeeArchive; render(); },
});

// Still needed by other modules that call these directly
window.loadArchive = loadArchive;
window.updateArchiveStatus = updateArchiveStatus;
window.restoreFromArchive = restoreFromArchive;
window.archiveToggleAll = archiveToggleAll;
window.toggleViewMode = toggleViewMode;
