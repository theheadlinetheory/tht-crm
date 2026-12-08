// ═══════════════════════════════════════════════════════════
// CALENDLY — Calendly popup/inline widget integration
// ═══════════════════════════════════════════════════════════
import { state, store, pendingWrites } from './app.js?v=20261207173322';
import { TZ_TO_IANA, ACQ_CALENDLY_URLS } from './config.js?v=20261207173322';
import { render, refreshModal } from './render.js?v=20261207173322';
import { sbUpdateDeal, sbDeleteAppointment, camelToSnake, showToast, supabase } from './api.js?v=20261207173322';
import { replaceDealAppointment, saveDealAppointmentRow } from './deal-appointment.js?v=20261207173322';
import { isSdr } from './auth.js?v=20261207173322';
import { esc, str, getToday, fmtTime12, uid } from './utils.js?v=20261207173322';
import { lookupClientInfo, findClientForDeal } from './client-info.js?v=20261207173322';
import { zonedDateTime } from './passoff-core.js?v=20261207173322';
import { calendarClientNames } from './shared-calendar.js?v=20261207173322';

export function buildCalendlyUrl(baseUrl, deal){
  if(!baseUrl) return '';
  try {
    const url = new URL(baseUrl);
    if(deal){
      if(deal.contact) url.searchParams.set('name', deal.contact);
      if(deal.email) url.searchParams.set('email', deal.email);
      if(deal.company) url.searchParams.set('a1', deal.company);
    }
    return url.toString().replace(/\+/g,'%20');
  } catch(e){ return baseUrl; }
}

export function openAcqCalendly(dealId, type){
  const deal=state.deals.find(d=>d.id===dealId);
  if(!deal) return;
  const baseUrl=ACQ_CALENDLY_URLS[type];
  if(!baseUrl){alert('No Calendly URL configured for '+type);return;}
  openCalendlyEmbed(dealId, baseUrl, null);
}

export function clientIanaTz(clientName){
  const info=lookupClientInfo(clientName);
  if(!info||!info.timeZone) return null;
  return TZ_TO_IANA[info.timeZone.toUpperCase()]||null;
}

let calendlyBookingDealId=null;

// host = the inline widget's container. When it leaves the page (warm-call sheet closed, card closed) the id is
// cleared after the same grace as the popup, so a later booking from a widget with no deal (the client card's
// Calendar tab) is never written onto this deal (Tim, 2026-11-12).
let _inlineHostWatch=null;
export function setCalendlyBookingDealId(id, host){
  calendlyBookingDealId=id;
  if(_inlineHostWatch){ _inlineHostWatch.disconnect(); _inlineHostWatch=null; }
  if(id===null || !host || typeof MutationObserver==='undefined') return;
  const obs=new MutationObserver(()=>{
    if(document.body.contains(host)) return;
    obs.disconnect();
    if(_inlineHostWatch===obs) _inlineHostWatch=null;
    setTimeout(()=>{ if(calendlyBookingDealId!==null && String(calendlyBookingDealId)===String(id)) calendlyBookingDealId=null; },1500);
  });
  obs.observe(document.body,{childList:true,subtree:true});
  _inlineHostWatch=obs;
}

// Closing Calendly without booking left calendlyBookingDealId on that deal, so the next booking made
// anywhere (another card, the Calendly link on a later call) was written onto the first deal
// (Tim, 2026-11-12). Calendly sends no "closed" event; its popup overlay just leaves the page.
// The booking message arrives before the overlay goes, so a short grace keeps a real booking safe.
let _calendlyCloseWatch=null;
function watchCalendlyPopupClose(dealId){
  if(_calendlyCloseWatch) _calendlyCloseWatch.disconnect();
  if(typeof MutationObserver==='undefined') return;
  let seen=false;
  const obs=new MutationObserver(()=>{
    const open=!!document.querySelector('.calendly-overlay');
    if(open){ seen=true; return; }
    if(!seen) return;
    obs.disconnect();
    if(_calendlyCloseWatch===obs) _calendlyCloseWatch=null;
    setTimeout(()=>{ if(calendlyBookingDealId!==null && String(calendlyBookingDealId)===String(dealId)) calendlyBookingDealId=null; },1500);
  });
  obs.observe(document.body,{childList:true,subtree:true});
  _calendlyCloseWatch=obs;
}

// Which deal's "Review & Edit Info Sent to Calendly" panel is open. Kept here, not only in the DOM:
// any re-render (a client/appointment/tracker realtime event, the 2-minute sync) rebuilds the card,
// and the panel used to come back collapsed mid-typing — the box "went up" and the next keystrokes
// went nowhere (Ioannis + Marcell, 2026-11-06).
let calendlyOpenDealId=null;
export function isCalendlyBookingOpen(dealId){
  return calendlyOpenDealId!==null && String(calendlyOpenDealId)===String(dealId);
}

export function toggleCalendlyBooking(dealId, calUrl){
  calendlyBookingDealId=dealId;
  // Toggle the inline prefill/review section instead of opening Calendly directly
  const section=document.getElementById('calendly-booking-section');
  if(section){
    const open=section.style.display==='none';
    section.style.display=open?'block':'none';
    calendlyOpenDealId=open?dealId:null;
  }
}

/** Set a field on every in-memory copy of the deal NOW, so a re-render can never rebuild a box from
 *  older text. state.selectedDeal and the state.deals row can be different objects (the background
 *  sync swaps in a fresh row), and only the database write is debounced. */
export function setDealFieldLocal(dealId, field, value){
  const copies=new Set([state.deals.find(d=>String(d.id)===String(dealId)), state.selectedDeal]);
  for(const d of copies){ if(d && String(d.id)===String(dealId)) d[field]=value; }
}

let _prefillSaveTimers={};
export function savePrefillField(dealId, field, value){
  setDealFieldLocal(dealId, field, value);
  const key=dealId+':'+field;
  clearTimeout(_prefillSaveTimers[key]);
  _prefillSaveTimers[key]=setTimeout(()=>{
    pendingWrites.value++;
    // sbCall already shows the error toast; also say which field, so the caller knows to retype it.
    sbUpdateDeal(dealId, camelToSnake({[field]:value}))
      .catch(e=>{ console.error('Update deal failed:',e); showToast('Calendly prefill not saved ('+field+') — type it again','error'); })
      .finally(()=>{pendingWrites.value--;});
  },800);
}

export function openCalendlyFromWarmCall(dealId, baseCalUrl, clientName){
  openCalendlyEmbed(dealId, baseCalUrl, clientName);
}

export function openCalendlyEmbed(dealId, baseCalUrl, clientName, overrideName, overrideEmail, overrideNotes){
  const deal=dealId?state.deals.find(d=>d.id===dealId):null;
  calendlyBookingDealId=dealId;
  const ianaTz=clientName?clientIanaTz(clientName):null;

  // Build prefill — encode everything into URL params (most reliable method)
  let guestName='', guestEmail='', guestPhone='', notes='';
  if(deal){
    guestName=overrideName||deal.calName||deal.contact||deal.company||'';
    guestEmail=overrideEmail||deal.calEmail||deal.email||'';
    guestPhone=deal.mobilePhone||deal.phone||'';
    notes=overrideNotes||deal.calNotes||'';
    if(!notes && deal.company) notes=deal.company;
  } else {
    guestName=overrideName||'';
    guestEmail=overrideEmail||'';
    notes=overrideNotes||'';
  }

  try {
    const url=new URL(baseCalUrl);
    const parts=guestName.split(/\s+/);
    if(ianaTz) url.searchParams.set('timezone', ianaTz);
    if(guestName){
      url.searchParams.set('name', guestName);
      url.searchParams.set('first_name', parts[0]||'');
      url.searchParams.set('last_name', parts.slice(1).join(' ')||'');
    }
    if(guestEmail) url.searchParams.set('email', guestEmail);
    if(guestPhone){
      url.searchParams.set('location', guestPhone);
      url.searchParams.set('phone_number', guestPhone);
    }
    if(notes) url.searchParams.set('a1', notes);
    const finalUrl=url.toString().replace(/\+/g,'%20');
    const prefill={};
    if(guestName){
      prefill.name=guestName;
      prefill.firstName=parts[0]||'';
      prefill.lastName=parts.slice(1).join(' ')||'';
    }
    if(guestEmail) prefill.email=guestEmail;
    if(guestPhone) prefill.location=guestPhone;
    const ca={};
    if(notes) ca.a1=notes;
    if(Object.keys(ca).length) prefill.customAnswers=ca;

    if(window.Calendly){
      try{window.Calendly.closePopupWidget();}catch(ex){}
      window.Calendly.initPopupWidget({url:finalUrl, prefill});
      if(dealId) watchCalendlyPopupClose(dealId);
    } else {
      window.open(finalUrl,'_blank');
    }
  } catch(e){
    if(window.Calendly){
      window.Calendly.initPopupWidget({url:baseCalUrl});
      if(dealId) watchCalendlyPopupClose(dealId);
    } else {
      window.open(baseCalUrl,'_blank');
    }
  }
}

let calendlySelectedDateTime=null;

// Listen for Calendly events
window.addEventListener('message',function(e){
  if(!e.data||!e.data.event) return;
  if(e.data.event==='calendly.event_scheduled'){
    console.log('[Calendly] Event scheduled payload:', JSON.stringify(e.data.payload||{}).substring(0,500));
    const payload=e.data.payload||{};
    const startTime=payload.event&&payload.event.start_time;
    if(calendlyBookingDealId){
      const deal=state.deals.find(d=>d.id===calendlyBookingDealId);
      if(deal){
        const client=findClientForDeal(deal)||state.clients.find(c=>c.name===deal.stage);
        const clientName=client?client.name:'';
        const ianaTz=clientName?clientIanaTz(clientName):null;
        if(startTime){
          // On the client's clock, not the caller's browser clock: a caller in another zone booked
          // the meeting at the wrong hour on the card (Tim, 2026-11-12).
          const { date: bookedDate, time: bookedTime }=zonedDateTime(startTime, ianaTz);
          applyBookedDateTime(calendlyBookingDealId, deal, bookedDate, bookedTime, clientName, ianaTz, startTime);
        } else {
          // Calendly didn't include start_time — ask user to confirm
          showCalendlyTimeConfirm(calendlyBookingDealId, deal, clientName, ianaTz);
        }
      }
    }
    calendlyBookingDealId=null;
    // Calendly leaves its popup open on the confirmation screen until someone finds
    // its X — close it ourselves so the booking never looks stuck.
    showToast('Meeting booked — closing Calendly…','success');
    setTimeout(()=>{try{window.Calendly&&window.Calendly.closePopupWidget();}catch(ex){}},2000);
  }
});

export function applyBookedDateTime(dealId, deal, bookedDate, bookedTime, clientName, ianaTz, startTimeIso){
  deal.bookedDate=bookedDate;
  deal.bookedTime=bookedTime;
  deal.bookedTimezone=ianaTz||'';
  deal.lastUpdated=getToday();
  if(clientName){
    const apptData={
      clientName,
      leadName:deal.company||deal.contact||'Unknown',
      apptDate:bookedDate,
      apptTime:bookedTime,
      notes:'Booked via Calendly',
      address:deal.location||deal.address||''
    };
    // One row per deal: a rebook replaces the deal's previous appointment (A3#8, 2026-11-13).
    persistAppointment({id:uid(),...apptData,dealId});
    console.log('[Calendly] Appointment saved:', clientName, bookedDate, bookedTime);
  }
  // Save deal fields
  deal.bookedFor=clientName||'';
  pendingWrites.value++;
  // A failed save used to go to the console only: the card showed the time, the next sync wiped it, and the client
  // sheet got a blank booked time (Dec 2026). Say so, so the rep re-enters it.
  sbUpdateDeal(dealId, camelToSnake({bookedDate,bookedTime,bookedFor:deal.bookedFor,bookedTimezone:deal.bookedTimezone,lastUpdated:deal.lastUpdated})).catch(e=>{
    console.error('Update deal failed:',e);
    showToast('The meeting date & time did NOT save on the card. Re-enter them in the Booked Date / Time fields before passing off.','error');
  }).finally(()=>{pendingWrites.value--;});
  if(window.fillPassoffAppointment) window.fillPassoffAppointment(dealId, deal); // [APPOINTMENT TIME] in a draft made before the booking
  if(state.selectedDeal && state.selectedDeal.id===dealId) refreshModal(true);
  else render();
}

// dealId (optional, 2026-11-13): links the row to its deal, so a rebook replaces it and archiving removes it.
export function saveAppointment(clientName, leadName, apptDate, apptTime, notes, address, dealId){
  const appt={id:uid(),clientName,leadName,apptDate,apptTime,notes:notes||'',address:address||'',dealId:dealId||null};
  persistAppointment(appt);
  return appt;
}

function persistAppointment(appt){
  state.appointments=replaceDealAppointment(state.appointments, appt);
  // SDR logins are locked out of the appointments table on purpose (RLS sdr_lockout), so the write always failed with
  // "Appointment not saved: … row-level security" although the booking itself was saved on the card. Their meetings
  // reach every Upcoming list through the card's booked date instead (Krisha, 2026-12-04).
  if(isSdr()) return;
  pendingWrites.value++;
  saveDealAppointmentRow(supabase, camelToSnake(appt))
    .catch(e=>{ console.error('Create appointment failed:',e); showToast('Appointment not saved: '+(e.message||e),'error'); })
    .finally(()=>{pendingWrites.value--;});
}

export function removeAppointment(id){
  store.removeAppointment(id);
  pendingWrites.value++;
  sbDeleteAppointment(id).catch(e=>console.error('Delete appointment failed:',e)).finally(()=>{pendingWrites.value--;});
}

// ─── Manual Appointment Entry ───
export function addManualAppointment(clientName){
  const overlay=document.createElement('div');
  overlay.id='manual-appt-overlay';
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:100000;display:flex;align-items:center;justify-content:center';
  const todayStr=getToday();
  const calNames=calendarClientNames(state.clients, clientName); // + clients on the same calendar, named below
  const existing=(state.appointments||[]).filter(a=>calNames.includes(a.clientName)&&a.apptDate&&/^\d{4}-\d{2}-\d{2}$/.test(a.apptDate)&&a.apptDate>=todayStr).sort((a,b)=>(a.apptDate+(a.apptTime||'')).localeCompare(b.apptDate+(b.apptTime||'')));
  let existHtml='';
  if(existing.length){
    existHtml='<div style="margin:8px 0;padding:6px 8px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;font-size:11px"><div style="font-weight:700;color:#166534;margin-bottom:4px">Existing ('+existing.length+')</div>'
      +existing.map(a=>{
        const dt=new Date(a.apptDate+'T'+(a.apptTime||'00:00'));
        return '<div style="color:#166534;padding:1px 0">'+esc(a.leadName||'Appt')+' \u2014 '+dt.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})+(a.apptTime?' '+dt.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}):'')+(a.clientName!==clientName?' \u00b7 <strong>'+esc(a.clientName)+'</strong>':'')+'</div>';
      }).join('')+'</div>';
  }
  overlay.innerHTML='<div style="background:var(--card,#fff);border-radius:12px;padding:20px;width:340px;max-width:90vw;box-shadow:0 20px 60px rgba(0,0,0,.3)" onclick="event.stopPropagation()">'
    +'<div style="font-size:15px;font-weight:700;margin-bottom:12px">Add Appointment for '+esc(clientName)+'</div>'
    +existHtml
    +'<div style="margin-bottom:8px"><label style="font-size:11px;font-weight:600;color:var(--text-muted,#6b7280)">Lead / Business Name</label><input id="appt-lead" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border,#d1d5db);border-radius:6px;font-size:13px;font-family:var(--font);margin-top:2px" placeholder="e.g. Jet City"></div>'
    +'<div style="margin-bottom:8px"><label style="font-size:11px;font-weight:600;color:var(--text-muted,#6b7280)">Address</label><input id="appt-address" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border,#d1d5db);border-radius:6px;font-size:13px;font-family:var(--font);margin-top:2px" placeholder="e.g. 123 Main St, Orlando, FL"></div>'
    +'<div style="display:flex;gap:8px;margin-bottom:12px"><div style="flex:1"><label style="font-size:11px;font-weight:600;color:var(--text-muted,#6b7280)">Date</label><input type="date" id="appt-date" value="'+todayStr+'" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border,#d1d5db);border-radius:6px;font-size:13px;font-family:var(--font);margin-top:2px"></div><div style="flex:1"><label style="font-size:11px;font-weight:600;color:var(--text-muted,#6b7280)">Time</label><input type="time" id="appt-time" value="09:00" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border,#d1d5db);border-radius:6px;font-size:13px;font-family:var(--font);margin-top:2px"></div></div>'
    +'<button onclick="doSaveManualAppt(atob(\''+btoa(unescape(encodeURIComponent(clientName)))+'\'))" style="width:100%;padding:10px;background:#2563eb;color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer;font-family:var(--font)">Save Appointment</button>'
    +'</div>';
  overlay.onmousedown=function(e){ overlay._clickStartedOnBackdrop=(e.target===overlay); };
  overlay.onclick=function(e){ if(e.target===overlay && overlay._clickStartedOnBackdrop) overlay.remove(); };
  document.body.appendChild(overlay);
  document.getElementById('appt-lead')?.focus();
}

export function doSaveManualAppt(clientName){
  const lead=(document.getElementById('appt-lead')?.value||'').trim();
  const address=(document.getElementById('appt-address')?.value||'').trim();
  const date=document.getElementById('appt-date')?.value||'';
  const time=document.getElementById('appt-time')?.value||'';
  if(!lead){ alert('Enter a lead/business name'); return; }
  if(!date){ alert('Pick a date'); return; }
  saveAppointment(clientName, lead, date, time, '', address);
  document.getElementById('manual-appt-overlay')?.remove();
}

export function showCalendlyTimeConfirm(dealId, deal, clientName, ianaTz){
  const overlay=document.createElement('div');
  overlay.id='cal-time-confirm-overlay';
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:100000;display:flex;align-items:center;justify-content:center';
  const tzLabel=ianaTz?` (${clientName} time)`:'';
  overlay.innerHTML=`<div style="background:#fff;border-radius:12px;width:380px;max-width:90vw;box-shadow:0 20px 60px rgba(0,0,0,.3);overflow:hidden" onclick="event.stopPropagation()">
    <div style="padding:16px 20px;background:#f5f3ff;border-bottom:1px solid #e5e7eb">
      <div style="font-size:15px;font-weight:700;color:#5b21b6">Meeting Booked!</div>
      <div style="font-size:12px;color:#6b7280;margin-top:4px">Confirm the appointment date & time${esc(tzLabel)}</div>
    </div>
    <div style="padding:20px">
      <div style="margin-bottom:12px">
        <label style="font-size:12px;font-weight:600;color:#374151;display:block;margin-bottom:4px">Date</label>
        <input type="date" id="cal-confirm-date" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #d1d5db;border-radius:6px;font-size:14px;font-family:var(--font)">
      </div>
      <div style="margin-bottom:16px">
        <label style="font-size:12px;font-weight:600;color:#374151;display:block;margin-bottom:4px">Time</label>
        <input type="time" id="cal-confirm-time" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #d1d5db;border-radius:6px;font-size:14px;font-family:var(--font)">
      </div>
      <button id="cal-confirm-save-btn" style="width:100%;padding:10px;background:#7c3aed;color:#fff;border:none;border-radius:8px;font-size:14px;font-weight:700;cursor:pointer;font-family:var(--font)">Confirm & Save</button>
    </div>
  </div>`;
  document.body.appendChild(overlay);
  document.getElementById('cal-confirm-save-btn').onclick=function(){
    const bd=document.getElementById('cal-confirm-date').value;
    const bt=document.getElementById('cal-confirm-time').value;
    if(!bd){alert('Please select the appointment date.');return;}
    if(!bt){alert('Please select the appointment time.');return;}
    overlay.remove();
    applyBookedDateTime(dealId, deal, bd, bt, clientName, ianaTz, '');
  };
}

// Expose to inline HTML handlers
window.showCalendlyTimeConfirm = showCalendlyTimeConfirm;
window.toggleCalendlyBooking = toggleCalendlyBooking;
window.isCalendlyBookingOpen = isCalendlyBookingOpen;
window.openCalendlyEmbed = openCalendlyEmbed;
window.openCalendlyFromWarmCall = openCalendlyFromWarmCall;
window.openAcqCalendly = openAcqCalendly;
window.savePrefillField = savePrefillField;
window.saveAppointment = saveAppointment;
window.removeAppointment = removeAppointment;
window.clientIanaTz = clientIanaTz;
window.addManualAppointment = addManualAppointment;
window.doSaveManualAppt = doSaveManualAppt;
