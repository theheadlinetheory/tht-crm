// ═══════════════════════════════════════════════════════════
// SETTINGS › CAMPAIGNS — who owns which acquisition campaign (split out of settings.js)
// ═══════════════════════════════════════════════════════════
import { state } from './app.js?v=20270101210000';
import { invokeEdgeFunction } from './api.js?v=20270101210000';
import { esc, jsArg, svgIcon } from './utils.js?v=20270101210000';
import { getOwnerColor as authGetOwnerColor } from './auth.js?v=20270101210000';
import { cachedUsers } from './settings-users.js?v=20270101210000';

// ─── Campaign Assignment Settings ───
let _fetchedCampaigns = null;
let _campStatusFilter = 'ACTIVE';   // default view shows only active campaigns
window.setCampStatusFilter = (v) => { _campStatusFilter = v; fetchAcquisitionCampaigns(); };

export function renderCampaignAssignSettings(){
  let h = `<div class="settings-section">
    <h4>${svgIcon('bar-chart',14)} Acquisition Campaign Assignments</h4>
    <p style="font-size:11px;color:var(--text-muted);margin-bottom:12px">Assign each acquisition campaign to a team member. Leads from that campaign will be tagged with their color on the board.</p>
    <div id="campaign-assign-container"><div style="text-align:center;padding:20px;color:var(--text-muted);font-size:12px">Loading campaigns...</div></div>
  </div>`;
  setTimeout(()=>fetchAcquisitionCampaigns(), 50);
  return h;
}

export async function fetchAcquisitionCampaigns(){
  const container = document.getElementById('campaign-assign-container');
  if(!container) return;
  const users = await cachedUsers();
  const adminUsers = users.filter(u => u.role==='admin' || u.role==='employee').map(u => u.name||u.email);
  if(!_fetchedCampaigns){
    container.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-muted);font-size:12px">Fetching campaigns from SmartLead...</div>';
    try {
      const campaigns = await invokeEdgeFunction('list-campaigns', {});
      if(Array.isArray(campaigns)){
        _fetchedCampaigns = campaigns;
      } else {
        container.innerHTML = '<div style="text-align:center;padding:20px;color:var(--red);font-size:12px">Failed to load campaigns. Try again.</div>';
        return;
      }
    } catch(e){
      container.innerHTML = '<div style="text-align:center;padding:20px;color:var(--red);font-size:12px">Error: '+esc(e.message)+'</div>';
      return;
    }
  }
  if(!container.parentElement) return;
  const assignments = state.campaignAssignments || {};
  const allNames = new Set(_fetchedCampaigns.map(c=>c.name));
  const extraAssigned = Object.keys(assignments).filter(n => !allNames.has(n));

  // Default view = active only; dropdown switches to other statuses / all.
  const STATUS_FILTERS = ['ACTIVE','PAUSED','DRAFTED','COMPLETED','ALL'];
  const filteredCampaigns = _campStatusFilter === 'ALL'
    ? _fetchedCampaigns
    : _fetchedCampaigns.filter(c => String(c.status||'').toUpperCase() === _campStatusFilter);

  let h = '';
  if(_fetchedCampaigns.length === 0 && extraAssigned.length === 0){
    h = '<div style="text-align:center;padding:20px;color:var(--text-muted);font-size:12px">No acquisition campaigns found in SmartLead.</div>';
  } else {
    h += `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">
      <span style="font-size:11px;font-weight:600;color:var(--text-secondary)">${filteredCampaigns.length} ${_campStatusFilter==='ALL'?'':_campStatusFilter.toLowerCase()+' '}campaign${filteredCampaigns.length!==1?'s':''}${_campStatusFilter!=='ALL'?` <span style="color:var(--text-muted);font-weight:400">of ${_fetchedCampaigns.length}</span>`:''}</span>
      <div style="display:flex;align-items:center;gap:6px">
        <select onchange="setCampStatusFilter(this.value)" style="padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:10px;font-family:var(--font)">
          ${STATUS_FILTERS.map(s=>`<option value="${s}"${_campStatusFilter===s?' selected':''}>${s==='ALL'?'All statuses':s.charAt(0)+s.slice(1).toLowerCase()}</option>`).join('')}
        </select>
        <button class="btn btn-ghost" style="font-size:10px;padding:3px 10px;background:#f9fafb;color:#6b7280;border:1px solid var(--border);display:inline-flex;align-items:center;gap:4px" onclick="_fetchedCampaigns=null;fetchAcquisitionCampaigns()">${svgIcon('refresh-cw',12)} Refresh</button>
      </div>
    </div>`;
    for(const camp of filteredCampaigns){
      const assigned = assignments[camp.name] || '';
      const ownerInfo = assigned ? authGetOwnerColor(assigned) : null;
      h += `<div style="display:flex;align-items:center;gap:10px;padding:10px;margin-bottom:6px;background:#f9fafb;border:1px solid var(--border);border-radius:8px">
        <div style="flex:1;min-width:0">
          <div style="font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(camp.name)}</div>
          <div style="font-size:10px;color:var(--text-muted)">${esc(camp.status||'')}</div>
        </div>
        ${ownerInfo?`<span class="owner-tag" style="background:${ownerInfo.bg};color:${ownerInfo.fg}">${esc(assigned)}</span>`:''}
        <select onchange="assignCampaignOwner(${jsArg(camp.name)},this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:11px;font-family:var(--font);min-width:120px">
          <option value=""${!assigned?' selected':''}>Unassigned</option>
          ${adminUsers.map(u => `<option value="${esc(u)}"${assigned===u?' selected':''}>${esc(u)}</option>`).join('')}
        </select>
      </div>`;
    }
    if(extraAssigned.length > 0){
      h += '<div style="margin-top:12px;padding-top:8px;border-top:1px solid var(--border)"><div style="font-size:10px;font-weight:600;color:var(--text-muted);margin-bottom:6px">Previously assigned (not currently in SmartLead):</div>';
      for(const name of extraAssigned){
        h += `<div style="display:flex;align-items:center;gap:10px;padding:6px 10px;margin-bottom:4px;background:#fef3c7;border:1px solid #fde68a;border-radius:6px;font-size:11px">
          <span style="flex:1">${esc(name)}</span>
          <span style="color:#92400e;font-weight:600">${esc(assignments[name])}</span>
          <button onclick="removeCampaignAssignment(${jsArg(name)})" style="background:none;border:none;color:#d1d5db;cursor:pointer;font-size:14px" title="Remove">&times;</button>
        </div>`;
      }
      h += '</div>';
    }
  }
  container.innerHTML = h;
}

window.fetchAcquisitionCampaigns = fetchAcquisitionCampaigns;
// _fetchedCampaigns needs live getter for inline onclick="..._fetchedCampaigns=null;..."
Object.defineProperty(window, '_fetchedCampaigns', {
  get(){ return _fetchedCampaigns; },
  set(v){ _fetchedCampaigns = v; },
  configurable: true
});
