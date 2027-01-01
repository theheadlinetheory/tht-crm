// ═══════════════════════════════════════════════════════════
// SETTINGS › PIPELINE CONFIG — stages, activity types and SOP sequences (split out of settings.js)
// ═══════════════════════════════════════════════════════════
import { settingsDraft } from './app.js?v=20270101205556';
import { esc, svgIcon } from './utils.js?v=20270101205556';
import { renderSettingsPanel, debouncedAutoSave } from './settings.js?v=20270101205556';

let _expandedPipelineSections = { stages: false, activities: false, sop: false };

window.togglePipelineSection = function(section){
  _expandedPipelineSections[section] = !_expandedPipelineSections[section];
  const container = document.getElementById('pipeline-section-'+section);
  const chevron = document.getElementById('pipeline-chevron-'+section);
  if(container){
    container.style.display = _expandedPipelineSections[section] ? 'block' : 'none';
  }
  if(chevron){
    chevron.textContent = _expandedPipelineSections[section] ? '\u25BE' : '\u25B8';
  }
};

export function renderPipelineConfigSettings(){
  const sections = [
    { key: 'stages', label: 'Pipeline Stages', icon: 'bar-chart', count: (settingsDraft.acquisition_stages||[]).length + (settingsDraft.nurture_stages||[]).length + ' stages' },
    { key: 'activities', label: 'Activity Types', icon: 'clipboard', count: (settingsDraft.activity_types||[]).length + ' types' },
    { key: 'sop', label: 'SOP Sequences', icon: 'bar-chart', count: ((settingsDraft.sop_acquisition||[]).length + (settingsDraft.sop_client||[]).length) + ' sequences' }
  ];
  let h = '';
  for(const s of sections){
    const isOpen = _expandedPipelineSections[s.key];
    h += `<div style="margin-bottom:8px;background:var(--bg);border:1px solid var(--border);border-radius:10px;overflow:hidden">
      <div onclick="togglePipelineSection('${s.key}')" style="display:flex;align-items:center;gap:8px;padding:10px 14px;cursor:pointer;user-select:none;justify-content:space-between">
        <div style="display:flex;align-items:center;gap:8px">
          ${svgIcon(s.icon,14)}
          <span style="font-size:13px;font-weight:700;color:var(--text)">${s.label}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-size:10px;color:var(--text-muted)">${s.count}</span>
          <span id="pipeline-chevron-${s.key}" style="font-size:12px;color:var(--text-muted)">${isOpen?'\u25BE':'\u25B8'}</span>
        </div>
      </div>
      <div id="pipeline-section-${s.key}" style="display:${isOpen?'block':'none'};padding:0 14px 14px">
        ${s.key==='stages'?renderStagesSettings():s.key==='activities'?renderActivityTypesSettings():renderSopSettings()}
      </div>
    </div>`;
  }
  return h;
}

function renderStagesSettings(){
  let h='';
  h+=`<div class="settings-section">
    <h4>${svgIcon('bar-chart',14)} Acquisition Pipeline Stages</h4>
    <div class="settings-list" id="settings-acq-stages" data-key="acquisition_stages">`;
  for(const [i,s] of settingsDraft.acquisition_stages.entries()){
    h+=`<div class="settings-list-item" draggable="true" data-idx="${i}">
      <span class="drag-handle">\u2807</span>
      <input type="color" class="item-color" value="${s.color}" onchange="settingsDraft.acquisition_stages[${i}].color=this.value;debouncedAutoSave()" style="width:24px;height:24px;border:none;padding:0;cursor:pointer;background:none">
      <input class="item-label" value="${esc(s.label)}" oninput="settingsDraft.acquisition_stages[${i}].label=this.value;settingsDraft.acquisition_stages[${i}].id=this.value;debouncedAutoSave()" style="border:none;background:transparent;font-size:12px;font-weight:500;font-family:var(--font);flex:1">
      <button class="item-delete" onclick="settingsDraft.acquisition_stages.splice(${i},1);renderSettingsPanel();debouncedAutoSave()">\u00D7</button>
    </div>`;
  }
  h+=`</div>
    <div class="settings-add-row">
      <input id="new-acq-stage" placeholder="New stage name...">
      <button class="btn btn-primary" onclick="addSettingsStage('acquisition_stages','new-acq-stage')">+ Add</button>
    </div>
  </div>`;

  h+=`<div class="settings-section">
    <h4>Nurture Pipeline Stages</h4>
    <div class="settings-list" id="settings-nurt-stages" data-key="nurture_stages">`;
  for(const [i,s] of settingsDraft.nurture_stages.entries()){
    h+=`<div class="settings-list-item" draggable="true" data-idx="${i}">
      <span class="drag-handle">\u2807</span>
      <input type="color" class="item-color" value="${s.color}" onchange="settingsDraft.nurture_stages[${i}].color=this.value;debouncedAutoSave()" style="width:24px;height:24px;border:none;padding:0;cursor:pointer;background:none">
      <input class="item-label" value="${esc(s.label)}" oninput="settingsDraft.nurture_stages[${i}].label=this.value;settingsDraft.nurture_stages[${i}].id=this.value;debouncedAutoSave()" style="border:none;background:transparent;font-size:12px;font-weight:500;font-family:var(--font);flex:1">
      <button class="item-delete" onclick="settingsDraft.nurture_stages.splice(${i},1);renderSettingsPanel();debouncedAutoSave()">\u00D7</button>
    </div>`;
  }
  h+=`</div>
    <div class="settings-add-row">
      <input id="new-nurt-stage" placeholder="New stage name...">
      <button class="btn btn-primary" onclick="addSettingsStage('nurture_stages','new-nurt-stage')">+ Add</button>
    </div>
  </div>`;

  h+=`<p style="font-size:11px;color:var(--text-muted);margin-top:8px">Client Leads stages are managed via the + Client button. Drag stages to reorder.</p>`;
  return h;
}

function renderActivityTypesSettings(){
  let h=`<div class="settings-section">
    <h4>${svgIcon('clipboard',14)} Activity Types</h4>
    <div class="settings-list" id="settings-act-types" data-key="activity_types">`;
  for(const [i,t] of settingsDraft.activity_types.entries()){
    h+=`<div class="settings-list-item" draggable="true" data-idx="${i}">
      <span class="drag-handle">\u2807</span>
      <input value="${esc(t.icon)}" oninput="settingsDraft.activity_types[${i}].icon=this.value;debouncedAutoSave()" style="width:32px;text-align:center;border:1px solid var(--border);border-radius:4px;font-size:14px;padding:2px">
      <input class="item-label" value="${esc(t.name)}" oninput="settingsDraft.activity_types[${i}].name=this.value;debouncedAutoSave()" style="border:none;background:transparent;font-size:12px;font-weight:500;font-family:var(--font);flex:1">
      <button class="item-delete" onclick="settingsDraft.activity_types.splice(${i},1);renderSettingsPanel();debouncedAutoSave()">\u00D7</button>
    </div>`;
  }
  h+=`</div>
    <div class="settings-add-row">
      <input id="new-act-icon" placeholder="Icon" style="width:50px;text-align:center">
      <input id="new-act-name" placeholder="Activity type name...">
      <button class="btn btn-primary" onclick="addSettingsActivityType()">+ Add</button>
    </div>
  </div>`;
  return h;
}

function renderSopSettings(){
  let h='';
  h+=`<div class="settings-section">
    <h4>${svgIcon('bar-chart',14)} Acquisition SOP Sequences</h4>`;
  for(const [i,seq] of settingsDraft.sop_acquisition.entries()){
    h+=renderSopSequence('sop_acquisition',i,seq);
  }
  h+=`<div class="settings-add-row" style="margin-top:8px">
    <input id="new-acq-sop-name" placeholder="Sequence name (e.g. Day 11)...">
    <button class="btn btn-primary" onclick="addSopSequence('sop_acquisition','new-acq-sop-name')">+ Add Sequence</button>
  </div></div>`;

  h+=`<div class="settings-section">
    <h4>Client SOP Sequences</h4>`;
  for(const [i,seq] of settingsDraft.sop_client.entries()){
    h+=renderSopSequence('sop_client',i,seq);
  }
  h+=`<div class="settings-add-row" style="margin-top:8px">
    <input id="new-cli-sop-name" placeholder="Sequence name...">
    <button class="btn btn-primary" onclick="addSopSequence('sop_client','new-cli-sop-name')">+ Add Sequence</button>
  </div></div>`;
  return h;
}

function renderSopSequence(key,idx,seq){
  const actTypes = settingsDraft.activity_types.map(t=>t.name);
  let h=`<div class="sop-sequence">
    <div class="sop-sequence-header">
      <input value="${esc(seq.name)}" oninput="settingsDraft.${key}[${idx}].name=this.value;debouncedAutoSave()" style="border:none;background:transparent;font-size:12px;font-weight:700;color:var(--purple);font-family:var(--font);width:120px">
      <div style="display:flex;gap:4px">
        <button class="btn" style="font-size:10px;padding:2px 8px;background:#f0fdf4;color:#059669;border:1px solid #bbf7d0" onclick="addSopActivity('${key}',${idx})">+ Activity</button>
        <button class="item-delete" onclick="settingsDraft.${key}.splice(${idx},1);renderSettingsPanel();debouncedAutoSave()" style="font-size:16px">\u00D7</button>
      </div>
    </div>`;
  for(const [j,act] of seq.activities.entries()){
    h+=`<div class="sop-act-item">
      <select onchange="settingsDraft.${key}[${idx}].activities[${j}].type=this.value;debouncedAutoSave()">
        ${actTypes.map(t=>`<option value="${t}" ${t===act.type?'selected':''}>${t}</option>`).join('')}
      </select>
      <input value="${esc(act.subject)}" oninput="settingsDraft.${key}[${idx}].activities[${j}].subject=this.value;debouncedAutoSave()">
      <button class="item-delete" onclick="settingsDraft.${key}[${idx}].activities.splice(${j},1);renderSettingsPanel();debouncedAutoSave()">\u00D7</button>
    </div>`;
  }
  h+=`</div>`;
  return h;
}

export function addSettingsStage(key,inputId){
  const el=document.getElementById(inputId);
  const name=(el?el.value:'').trim();
  if(!name) return;
  const colors=['#059669','#10b981','#2563eb','#0891b2','#059669','#d97706','#ef4444','#34d399','#f97316','#10b981'];
  settingsDraft[key].push({id:name,label:name,color:colors[settingsDraft[key].length%colors.length],order:settingsDraft[key].length});
  renderSettingsPanel();
  debouncedAutoSave();
}
export function addSettingsActivityType(){
  const iconEl=document.getElementById('new-act-icon');
  const nameEl=document.getElementById('new-act-name');
  const icon=(iconEl?iconEl.value:'').trim()||'\u2713';
  const name=(nameEl?nameEl.value:'').trim();
  if(!name) return;
  settingsDraft.activity_types.push({name,icon,order:settingsDraft.activity_types.length});
  renderSettingsPanel();
  debouncedAutoSave();
}
export function addSopSequence(key,inputId){
  const el=document.getElementById(inputId);
  const name=(el?el.value:'').trim();
  if(!name) return;
  settingsDraft[key].push({name,activities:[{type:'Email',subject:'Email'},{type:'Call',subject:'Call'}]});
  renderSettingsPanel();
  debouncedAutoSave();
}
export function addSopActivity(key,idx){
  settingsDraft[key][idx].activities.push({type:'Call',subject:'Activity'});
  renderSettingsPanel();
  debouncedAutoSave();
}
