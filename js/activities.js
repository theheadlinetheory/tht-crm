// ═══════════════════════════════════════════════════════════
// ACTIVITIES — Activity CRUD, SOP sequences, overdue tracking
// ═══════════════════════════════════════════════════════════
import { state, store, pendingWrites, completedActivityIds, deletedActivityIds, inFlightActivityIds } from './app.js?v=20261228034732';
import { SOP_DAYS, CLIENT_SOP_DAYS, PRE_CALL_SEQUENCE, NO_SHOW_SEQUENCE, REACTIVATION_DAYS } from './config.js?v=20261228034732';
import { render, refreshModal } from './render.js?v=20261228034732';
import { sbCreateActivity, sbUpdateActivity, sbDeleteActivity, camelToSnake } from './api.js?v=20261228034732';
import { uid, getToday, isValidDate, fmtTime12, esc, jsArg } from './utils.js?v=20261228034732';
import { findClientForDeal } from './client-info.js?v=20261228034732';
import { isDay1EmailTask, askEmailTemplate } from './email-template-pick.js?v=20261228034732';
import { calendarAppointments, sharedSuffix } from './shared-calendar.js?v=20261228034732';

async function retryActivityWrite(fn, label, undo, maxRetries=3){
  pendingWrites.value++;
  for(let attempt=0;attempt<=maxRetries;attempt++){
    try{
      await fn();
      pendingWrites.value--;
      return;
    }catch(e){
      console.error(`${label} failed (attempt ${attempt+1}):`,e);
      if(e.notSaved) break; // nothing matched: trying again changes nothing
      if(attempt<maxRetries) await new Promise(r=>setTimeout(r,1000*(attempt+1)));
    }
  }
  pendingWrites.value--;
  console.error(`${label} failed`);
  if(undo){ undo(); if(state.selectedDeal) refreshModal(); else render(); } // sbCall has put up the "Not saved" notice
}

const WAL_KEY='tht_pendingActivities';
function savePendingActivity(a){
  try{
    const pending=JSON.parse(localStorage.getItem(WAL_KEY)||'[]');
    if(!pending.find(p=>p.id===a.id)) pending.push(a);
    localStorage.setItem(WAL_KEY,JSON.stringify(pending));
  }catch(e){}
}
function removePendingActivity(id){
  try{
    const pending=JSON.parse(localStorage.getItem(WAL_KEY)||'[]');
    localStorage.setItem(WAL_KEY,JSON.stringify(pending.filter(p=>p.id!==id)));
  }catch(e){}
}
export function replayPendingActivities(){
  try{
    const pending=JSON.parse(localStorage.getItem(WAL_KEY)||'[]');
    if(!pending.length) return;
    console.log(`Replaying ${pending.length} pending activities from WAL`);
    for(const a of pending){
      if(!state.activities.find(x=>x.id===a.id)){
        inFlightActivityIds.add(String(a.id));
        store.addActivity(a,{silent:true});
      }
      persistActivity(a);
    }
  }catch(e){ console.error('WAL replay failed:',e); }
}

export function getSopDays(deal){
  if(!deal) return SOP_DAYS;
  const client = findClientForDeal(deal);
  return client ? CLIENT_SOP_DAYS : SOP_DAYS;
}

export function addActivity(dealId,act){
  const a={id:uid(),dealId,...act,done:false,createdDate:new Date().toISOString(),completedAt:null};
  savePendingActivity(a);
  inFlightActivityIds.add(String(a.id));
  store.addActivity(a, {silent: true});
  if(state.selectedDeal && state.selectedDeal.id===dealId) refreshModal();
  else render();
  persistActivity(a);
}

// Deals whose orphaned activities we've already told the user about (one alert per deal, not per activity)
const dealGoneAlerted=new Set();

async function persistActivity(a, attempt=0){
  const maxRetries=4;
  pendingWrites.value++;
  try{
    await sbCreateActivity(camelToSnake(a));
    setTimeout(()=>inFlightActivityIds.delete(String(a.id)),5000);
    removePendingActivity(a.id);
  }catch(e){
    console.error(`Create activity failed (attempt ${attempt+1}):`,e);
    // 23503 = activities_deal_id_fkey: the deal was deleted/archived. Retrying can never succeed,
    // so drop it from the WAL instead of replaying it (and alerting) on every page load.
    if(e && e.code==='23503'){
      removePendingActivity(a.id);
      inFlightActivityIds.delete(String(a.id));
      store.removeActivity(a.id, {silent: true});
      if(!dealGoneAlerted.has(String(a.dealId))){
        dealGoneAlerted.add(String(a.dealId));
        alert('An activity could not be saved because its deal no longer exists (it was deleted or archived). Nothing else needs to be done.');
      }
      render();
      return;
    }
    if(attempt<maxRetries){
      const delay=Math.min(2000*(attempt+1),10000);
      setTimeout(()=>persistActivity(a,attempt+1),delay);
      return;
    }
    alert('Activity failed to save after multiple attempts. Please check your connection and try again.'+(e&&e.message?'\n\nError: '+e.message:''));
    inFlightActivityIds.delete(String(a.id));
  }finally{
    pendingWrites.value--;
  }
}

export function getLeadAge(deal){
  if(!deal.createdDate) return null;
  const raw=deal.createdDate.slice(0,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const created=new Date(raw+'T00:00:00');
  const today=new Date(getToday()+'T00:00:00');
  const age=Math.floor((today-created)/(1000*60*60*24));
  return isNaN(age)?null:age;
}

export function leadAgeBadge(deal){
  const age=getLeadAge(deal);
  if(age===null) return '';
  if(age<=1) return `<span style="font-size:9px;color:#22c55e;font-weight:600">NEW</span>`;
  if(age<=3) return `<span style="font-size:9px;color:#f59e0b;font-weight:600">${age}d</span>`;
  return `<span style="font-size:9px;color:#ef4444;font-weight:600">${age}d</span>`;
}

export function getOverdueActivities(){
  const today=getToday();
  const acqDealIds = new Set(state.deals.filter(d => d.pipeline === 'Acquisition').map(d => String(d.id)));
  return state.activities.filter(a=>!a.done && String(a.done)!=="TRUE" && a.dueDate && a.dueDate.slice(0,10)<today && acqDealIds.has(String(a.dealId)));
}

export function renderOverdueBanner(){
  const overdue=getOverdueActivities();
  if(!overdue.length) return '';
  return `<span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:#dc2626;font-weight:600">\u26A0 ${overdue.length} overdue</span>`;
}

export function renderBookedMeetingsBanner(){
  const today=getToday();
  const booked=state.deals.filter(d=>isValidDate(d.bookedDate) && d.bookedDate>=today).sort((a,b)=>a.bookedDate.localeCompare(b.bookedDate));
  if(!booked.length) return '';
  const shown=booked.slice(0,2);
  let h=`<span style="display:inline-flex;align-items:center;gap:6px;font-size:11px;color:#78350f">\u{1F4C5}`;
  for(const d of shown){
    h+=`<span style="white-space:nowrap;cursor:pointer" onclick="openDeal(${jsArg(d.id)})">${esc(d.company||d.contact||'?')}${d.bookedTime?' @ '+fmtTime12(d.bookedTime):''}</span>`;
  }
  if(booked.length>2) h+=`<span style="color:#92400e">+${booked.length-2}</span>`;
  h+=`</span>`;
  return h;
}

export function renderUpcomingMeetings(deal, clientName){
  // Returns HTML for upcoming meetings section in deal modal
  const today=getToday();
  // Includes cards booked by date field only (cold-call reps) — see upcomingClientAppointments — and the
  // meetings of every client on the same calendar (shared-calendar.js), each named after its client.
  const appts=calendarAppointments(state.appointments, state.deals, state.clients, clientName, today, state.trackerEntries);
  if(!appts.length) return '';
  let h=`<div style="margin-bottom:12px;padding:10px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px">
    <div style="font-size:11px;font-weight:700;color:#92400e;margin-bottom:6px">Upcoming Appointments</div>`;
  for(const a of appts){
    h+=`<div style="font-size:12px;color:#78350f;padding:2px 0">${esc(a.leadName||'?')} — ${esc(a.apptDate)}${a.apptTime?' @ '+fmtTime12(a.apptTime):''}${a.sharedFrom?`<strong>${esc(sharedSuffix(a))}</strong>`:''}</div>`;
  }
  h+=`</div>`;
  return h;
}

export function updateActivityDate(actId, newDate){
  const act=state.activities.find(a=>a.id===actId);
  if(!act) return;
  const before=act.dueDate;
  act.dueDate=newDate;
  act.updatedAt=new Date().toISOString();
  refreshModal();
  retryActivityWrite(() => sbUpdateActivity(actId, camelToSnake({dueDate:newDate})), 'Update activity date',
    () => { const a=state.activities.find(x=>x.id===actId); if(a && a.dueDate===newDate) a.dueDate=before; });
}

export async function toggleActivity(actId){
  const act=state.activities.find(a=>a.id===actId);
  if(!act) return;
  const before={done:act.done, completedAt:act.completedAt};
  act.done=!act.done;
  const wanted=act.done;
  act.completedAt=act.done?new Date().toISOString():null;
  act.updatedAt=new Date().toISOString();
  if(act.done){
    completedActivityIds.add(String(actId));
  } else {
    completedActivityIds.delete(String(actId));
  }
  if(state.selectedDeal) refreshModal();
  else render();
  retryActivityWrite(() => sbUpdateActivity(actId, camelToSnake({done:act.done,completedAt:act.completedAt})), 'Toggle activity', () => {
    completedActivityIds.delete(String(actId));
    const a=state.activities.find(x=>x.id===actId);
    if(a && a.done===wanted) Object.assign(a, before);
  });
  if(act.done && isDay1EmailTask(act)) askEmailTemplate(act.dealId); // which email went out (email-template-pick.js)
}

export async function deleteActivity(actId){
  const gone=state.activities.find(a=>a.id===actId);
  deletedActivityIds.add(String(actId));
  store.removeActivity(actId, {silent: true});
  if(state.selectedDeal) refreshModal();
  else render();
  retryActivityWrite(() => sbDeleteActivity(actId), 'Delete activity', () => {
    deletedActivityIds.delete(String(actId));
    if(gone && !state.activities.some(a=>a.id===actId)) store.addActivity(gone, {silent: true});
  });
}

export function assignSequence(dealId,dayLabel,acts,targetDate){
  for(const act of acts){
    const a={id:uid(),dealId,type:act.type,subject:act.subject,dueDate:targetDate,done:false,dayLabel:dayLabel,scheduledTime:null,createdDate:new Date().toISOString(),completedAt:null};
    savePendingActivity(a);
    inFlightActivityIds.add(String(a.id));
    store.addActivity(a, {silent: true});
    persistActivity(a);
  }
  if(state.selectedDeal && state.selectedDeal.id===dealId) refreshModal();
  else render();
}

export function generateAppointmentSequence(deal){
  if(!deal.bookedDate || !isValidDate(deal.bookedDate)) return;
  const bookedDate=new Date(deal.bookedDate+'T00:00:00');
  const today=new Date(getToday()+'T00:00:00');
  const daysUntil=Math.floor((bookedDate-today)/(1000*60*60*24));

  // Skip duplicate pre-call activities (don't delete existing ones)
  const existingSubjects=new Set(state.activities.filter(a=>a.dealId===deal.id)
    .map(a=>(a.subject||'').toLowerCase().trim()));

  const typeLabel=deal.stage==='Demo Scheduled'?'Demo':'Discovery';

  for(const step of PRE_CALL_SEQUENCE){
    let targetDate;
    if(step.offset==='scheduling_day'){
      targetDate=getToday();
    } else {
      const offsetDate=new Date(bookedDate);
      offsetDate.setDate(offsetDate.getDate()+step.offset);
      const offsetStr=offsetDate.toISOString().split('T')[0];
      if(offsetStr<getToday()) continue;
      targetDate=offsetStr;
    }

    const subject=step.subject.replace('{type}',typeLabel);
    if(existingSubjects.has(subject.toLowerCase().trim())) continue;
    const dayLabel=step.offset==='scheduling_day'?'Booking Day'
      :step.offset===0?'Meeting Day'
      :Math.abs(step.offset)+'d before';

    addActivity(deal.id,{type:step.type,subject,dueDate:targetDate,dayLabel});
  }
}

export function reschedulePreCallSequence(deal){
  if(!deal || !deal.bookedDate || !isValidDate(deal.bookedDate)) return;
  const typeLabel=deal.stage==='Demo Scheduled'?'Demo':'Discovery';
  const preCallSubjects=new Set(PRE_CALL_SEQUENCE.map(s=>s.subject.replace('{type}',typeLabel).toLowerCase().trim()));
  const toDelete=state.activities.filter(a=>
    a.dealId===deal.id && !a.done && preCallSubjects.has((a.subject||'').toLowerCase().trim()));
  for(const a of toDelete) deleteActivity(a.id);
  generateAppointmentSequence(deal);
}

export function assignNoShowSequence(deal){
  if(!deal) return;
  const today = getToday();
  // A step this card already has for the same day is not added again (two tabs, or two people, moving one card).
  const have = new Set(state.activities.filter(a=>a.dealId===deal.id).map(a=>a.subject+'|'+String(a.dueDate||'').slice(0,10)));
  for(const step of NO_SHOW_SEQUENCE){
    const d = new Date(today+'T00:00:00');
    d.setDate(d.getDate() + step.dayOffset);
    const targetDate = d.toISOString().split('T')[0];
    const dayLabel = step.dayOffset === 0 ? 'Immediately' : '+' + step.dayOffset + 'd';
    if(have.has(step.subject+'|'+targetDate)) continue;
    addActivity(deal.id, { type: step.type, subject: step.subject, dueDate: targetDate, dayLabel });
  }
}

// Day 1 starts today, Day 2 tomorrow, and so on — the whole reactivation
// cadence lands on the deal the moment it is re-activated.
export function assignReactivationSequence(dealId){
  const start = new Date(getToday()+'T00:00:00');
  Object.entries(REACTIVATION_DAYS).forEach(([dayLabel, acts], i) => {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    const dueDate = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
    for(const act of acts) addActivity(dealId, { type: act.type, subject: act.subject, dueDate, dayLabel });
  });
}

// Expose to inline HTML handlers
window.addActivity = addActivity;
window.toggleActivity = toggleActivity;
window.deleteActivity = deleteActivity;
window.updateActivityDate = updateActivityDate;
window.assignSequence = assignSequence;
