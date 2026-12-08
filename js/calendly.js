// ═══════════════════════════════════════════════════════════
// CALENDLY — Calendly popup/inline widget integration
// ═══════════════════════════════════════════════════════════
import { state, store, pendingWrites } from './app.js?v=20261208095658';
import { TZ_TO_IANA, ACQ_CALENDLY_URLS } from './config.js?v=20261208095658';
import { render, refreshModal } from './render.js?v=20261208095658';
import { sbUpdateDeal, sbDeleteAppointment, camelToSnake, showToast, supabase } from './api.js?v=20261208095658';
import { replaceDealAppointment, saveDealAppointmentRow } from './deal-appointment.js?v=20261208095658';
import { isSdr } from './auth.js?v=20261208095658';
import { esc, str, getToday, fmtTime12, uid } from './utils.js?v=20261208095658';
import { lookupClientInfo, findClientForDeal } from './client-info.js?v=20261208095658';
import { zonedDateTime } from './passoff-core.js?v=20261208095658';
import { calendarClientNames } from './shared-calendar.js?v=20261208095658';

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
    // With the time known, close Calendly's popup ourselves so the booking never looks stuck. Without it, the
    // confirm panel closes it once the rep has copied the time off Calendly's confirmation screen (Dec 2026).
    if(startTime || !document.getElementById('cal-time-confirm-overlay')){
      showToast('Meeting booked — closing Calendly…','success');
      setTimeout(()=>{try{window.Calendly&&window.Calendly.closePopupWidget();}catch(ex){}},2000);
    }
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

// Calendly's in-page "event_scheduled" message carries only links, never the meeting time, and reading it from the
// client's own Calendly would need their API token, so the rep confirms it here. Rebuilt Dec 2026 (Marcell's
// screenshot): it used to be a dimmed full-screen modal over a Calendly popup the CRM closed 2 seconds after
// booking, so the confirmation screen showing the real time was gone and the rep retyped it from memory into a
// 24-hour picker, with no way out but a reload (which lost the booking from the card). Now:
//   - a panel docked top-left, no dimming: Calendly's confirmation stays readable beside it
//   - Calendly is closed only after Confirm & Save or "Enter it later"
//   - 12-hour Hour / Minute / AM-PM pickers on the client's clock, with a read-back line before saving
//   - "Enter it later" leaves the card unbooked and says so
export function showCalendlyTimeConfirm(dealId, deal, clientName, ianaTz){
  document.getElementById('cal-time-confirm-overlay')?.remove();
  const panel=document.createElement('div');
  panel.id='cal-time-confirm-overlay';
  panel.style.cssText='position:fixed;top:16px;left:16px;z-index:2147483000;width:340px;max-width:92vw;background:#fff;border-radius:12px;box-shadow:0 20px 60px rgba(0,0,0,.35);overflow:hidden;font-family:var(--font)';
  const tzName=ianaTz?(()=>{ try{ return new Intl.DateTimeFormat('en-US',{timeZone:ianaTz,timeZoneName:'short'}).formatToParts(new Date()).find(p=>p.type==='timeZoneName')?.value||ianaTz; }catch{ return ianaTz; } })():'';
  const whose=clientName?`${esc(clientName)}'s time${tzName?' ('+esc(tzName)+')':''}`:'the client\'s time';
  const sel='padding:8px 6px;border:1px solid #d1d5db;border-radius:6px;font-size:15px;font-family:var(--font);background:#fff';
  const hours=['<option value="">Hour</option>',...Array.from({length:12},(_,i)=>i+1).map(h=>`<option value="${h}">${h}</option>`)].join('');
  const mins=['<option value="">Min</option>',...Array.from({length:12},(_,i)=>String(i*5).padStart(2,'0')).map(m=>`<option value="${m}">${m}</option>`)].join('');
  panel.innerHTML=`<div style="padding:14px 18px;background:#f5f3ff;border-bottom:1px solid #e5e7eb">
      <div style="font-size:15px;font-weight:700;color:#5b21b6">Meeting booked! Copy the time from Calendly</div>
      <div style="font-size:12px;color:#6b7280;margin-top:4px">Read it off Calendly's confirmation screen (left open for you). Enter it in <b>${whose}</b>.</div>
    </div>
    <div style="padding:16px 18px">
      <label style="font-size:12px;font-weight:600;color:#374151;display:block;margin-bottom:4px">Date</label>
      <input type="date" id="cal-confirm-date" style="width:100%;box-sizing:border-box;${sel};margin-bottom:12px">
      <label style="font-size:12px;font-weight:600;color:#374151;display:block;margin-bottom:4px">Time</label>
      <div style="display:flex;gap:6px;margin-bottom:10px">
        <select id="cal-confirm-h" style="flex:1;${sel}">${hours}</select>
        <select id="cal-confirm-m" style="flex:1;${sel}">${mins}</select>
        <select id="cal-confirm-ap" style="flex:1;${sel}"><option value="">AM/PM</option><option>AM</option><option>PM</option></select>
      </div>
      <div id="cal-confirm-readback" style="font-size:13px;min-height:18px;margin-bottom:12px;color:#6b7280">Pick the date and time.</div>
      <button id="cal-confirm-save-btn" style="width:100%;padding:10px;background:#7c3aed;color:#fff;border:none;border-radius:8px;font-size:14px;font-weight:700;cursor:pointer;font-family:var(--font)">Confirm & Save</button>
      <button id="cal-confirm-later-btn" style="width:100%;margin-top:8px;padding:7px;background:none;color:#6b7280;border:1px solid #e5e7eb;border-radius:8px;font-size:12px;cursor:pointer;font-family:var(--font)">Enter it later on the card</button>
    </div>`;
  document.body.appendChild(panel);
  // Calendly's popup marks everything else on the page "inert" (unclickable) while it is open, including anything
  // added later, so this panel showed but took no clicks until Calendly was closed (Lars, 2026-12-08). Undo it here.
  if(typeof MutationObserver!=='undefined'){
    new MutationObserver(()=>{ if(panel.hasAttribute('inert')) panel.removeAttribute('inert'); }).observe(panel,{attributes:true,attributeFilter:['inert']});
  }
  panel.removeAttribute('inert');
  const $=id=>document.getElementById(id);
  const value=()=>{
    const d=$('cal-confirm-date').value, h=$('cal-confirm-h').value, m=$('cal-confirm-m').value, ap=$('cal-confirm-ap').value;
    if(!d||!h||!m||!ap) return null;
    let hh=Number(h)%12; if(ap==='PM') hh+=12;
    return { date:d, time:`${String(hh).padStart(2,'0')}:${m}`, label:`${new Date(d+'T12:00').toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'})} at ${h}:${m} ${ap}` };
  };
  const warnOf=(v)=>{
    const days=Math.round((new Date(v.date+'T12:00')-new Date(getToday()+'T12:00'))/864e5);
    if(days<0) return 'That date is in the past. Check it against Calendly.';
    if(days>45) return `That's ${days} days away. Check the month and year.`;
    const hr=Number(v.time.slice(0,2));
    if(hr<7||hr>=19) return 'That time is outside normal business hours. Check AM/PM.';
    return '';
  };
  const readback=()=>{
    const v=value(), el=$('cal-confirm-readback');
    if(!v){ el.style.color='#6b7280'; el.textContent='Pick the date and time.'; return; }
    const w=warnOf(v);
    el.style.color=w?'#b45309':'#065f46';
    el.innerHTML=`<b>${esc(v.label)}</b> (${whose})${w?'<br>'+esc(w):''}`;
  };
  ['cal-confirm-date','cal-confirm-h','cal-confirm-m','cal-confirm-ap'].forEach(id=>{ $(id).onchange=readback; $(id).oninput=readback; });
  const finish=()=>{ panel.remove(); try{ window.Calendly&&window.Calendly.closePopupWidget(); }catch(ex){} };
  $('cal-confirm-save-btn').onclick=function(){
    const v=value();
    if(!v){ const el=$('cal-confirm-readback'); el.style.color='#b91c1c'; el.textContent='Pick the date, hour, minute and AM/PM first.'; return; }
    finish();
    applyBookedDateTime(dealId, deal, v.date, v.time, clientName, ianaTz, '');
    showToast(`Saved: ${v.label} (${clientName||'client'} time)`,'success');
  };
  $('cal-confirm-later-btn').onclick=function(){
    finish();
    showToast('No meeting time saved yet. Set Booked Date and Time on the card before you pass it off.','warning');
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
