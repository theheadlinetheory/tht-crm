// ═══════════════════════════════════════════════════════════
// UTILS — Pure helper functions
// ═══════════════════════════════════════════════════════════

export function getToday(){
  const d=new Date();
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}

export function TODAY(){ return getToday(); }

export function fmt$(v){
  return new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",minimumFractionDigits:0}).format(v||0);
}

export function uid(){
  return Date.now().toString(36)+Math.random().toString(36).slice(2,8);
}

// Quotes too (security review 2026-11-14): ~340 templates put esc() inside "…" attributes, where a " from a lead
// reply, a Calendly name or a Gmail header could add attributes. Text content renders &quot;/&#39; as the quote.
export function esc(s){
  const d=document.createElement('div');
  d.textContent=s;
  return d.innerHTML.replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
/** esc() for attribute values and inline-handler strings: quotes too (hardening review, 2026-09-15). */
export function escAttr(s){ return esc(s).replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
/** A string as a quoted JS literal for an inline handler: onclick="fn(${jsArg(name)})". esc()/escAttr()
 *  inside '…' break on an apostrophe (the browser decodes &#39; back to ' before the JS parses), so
 *  "Woody's Landcare LLC" made the whole onclick a syntax error and the button silently did nothing. */
export function jsArg(s){ return escAttr(JSON.stringify(str(s))); }
/** An href built from lead, applicant or uploaded data: only http(s) gets through (audit A2#15, Tim 2026-11-13).
 *  A bare domain ("acme.com") gets https:// in front; javascript:, data:, vbscript: and every other scheme
 *  come back as ''. Browsers drop tabs/newlines/control chars inside a scheme ("java\tscript:"), so those
 *  are stripped before the check. The result still goes through escAttr() in the template. */
export function safeUrl(u){
  const s = str(u).replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if(!s) return '';
  if(/^https?:\/\//i.test(s)) return s;
  if(/^\/\//.test(s)) return 'https:' + s;
  if(/^[a-z][a-z0-9+.-]*:/i.test(s)) return '';
  return 'https://' + s;
}

export function str(v){
  return v===null||v===undefined?'':String(v);
}

export function isValidDate(s){
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export function svgIcon(name, size=14, color='currentColor') {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;
  const icons = {
    clipboard: `<svg ${s}><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg>`,
    globe: `<svg ${s}><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>`,
    mail: `<svg ${s}><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>`,
    calendar: `<svg ${s}><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
    send: `<svg ${s}><path d="m22 2-7 20-4-9-9-4Z"/><path d="m22 2-11 11"/></svg>`,
    'bar-chart': `<svg ${s}><line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/></svg>`,
    'refresh-cw': `<svg ${s}><path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/></svg>`,
    list: `<svg ${s}><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,
    square: `<svg ${s}><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/></svg>`,
    'check-square': `<svg ${s}><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>`,
    archive: `<svg ${s}><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>`,
    settings: `<svg ${s}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`,
    'message-circle': `<svg ${s}><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/></svg>`,
    phone: `<svg ${s}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92Z"/></svg>`,
    'upload': `<svg ${s}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`,
    grid: `<svg ${s}><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>`,
    check: `<svg ${s}><polyline points="20 6 9 17 4 12"/></svg>`,
    clock: `<svg ${s}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
    refresh: `<svg ${s}><path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/></svg>`,
    bell: `<svg ${s}><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
    'x-circle': `<svg ${s}><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`,
    link: `<svg ${s}><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  };
  return icons[name] || '';
}

// Brand marks for buttons that leave the CRM. A button that opens SmartLead
// should look like SmartLead, so you know where it takes you before you click.
//
// Deliberately NOT entries in svgIcon(): these are filled and multi-colour, so
// its single `color` stroke parameter cannot express them — and a brand logo
// recoloured to match our UI stops being that brand's logo.
export function brandIcon(name, size=15) {
  const icons = {
    // Traced off app.smartlead.ai's favicon — white megaphone on their purple
    // (#757AE9 is the favicon's dominant pixel). Coordinates are measured from
    // it rather than eyeballed, so the notch in the cone and the gap under the
    // speaker survive at 15px.
    smartlead: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"><rect width="24" height="24" rx="5.5" fill="#757AE9"/><path d="M9.95 6.95 16.35 4a.7.7 0 0 1 .9.65v11.4a.7.7 0 0 1-.9.65l-6.4-2.95V12.6l3.93-2.25L9.95 8.1Z" fill="#fff"/><path d="M8.91 6.95H6.95a3.37 3.37 0 0 0 0 6.74h1.96Z" fill="#fff"/><rect x="7.31" y="15.3" width="2.72" height="4.75" rx="1.36" fill="#fff"/><path d="M18.19 8.1a2.25 2.25 0 0 1 0 4.5Z" fill="#fff"/></svg>`,
    // Google's four-colour envelope.
    gmail: `<svg width="${size}" height="${size}" viewBox="0 0 52 40" fill="none"><path d="M3.64 40h8.18V20.18L0 11v25.36C0 38.37 1.63 40 3.64 40Z" fill="#4285F4"/><path d="M40.18 40h8.18c2.01 0 3.64-1.63 3.64-3.64V11l-11.82 9.18V40Z" fill="#34A853"/><path d="M40.18 3.64v16.54L52 11V5.45c0-5.05-5.77-7.94-9.82-4.91l-2 2.1Z" fill="#FBBC04"/><path d="M11.82 20.18V3.64L26 14.27 40.18 3.64v16.54L26 30.82 11.82 20.18Z" fill="#EA4335"/><path d="M0 5.45V11l11.82 9.18V3.64l-2-1.5C5.77-1.49 0 .4 0 5.45Z" fill="#C5221F"/></svg>`,
  };
  return icons[name] || '';
}

export function fmtDate(d){
  if(!d) return '';
  const s=(d||'').slice(0,10);
  if(!s||s.length<10) return s;
  const today=getToday();
  const tom=new Date();tom.setDate(tom.getDate()+1);
  const tomStr=tom.getFullYear()+'-'+String(tom.getMonth()+1).padStart(2,'0')+'-'+String(tom.getDate()).padStart(2,'0');
  if(s===today) return 'Today';
  if(s===tomStr) return 'Tomorrow';
  const parts=s.split('-');
  const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return months[parseInt(parts[1])-1]+' '+parseInt(parts[2]);
}

// Format 24h time to 12h AM/PM
export function fmtTime12(t){
  if(!t) return '';
  const [h,m]=t.split(':').map(Number);
  const ampm=h>=12?'PM':'AM';
  const h12=h%12||12;
  return h12+':'+String(m).padStart(2,'0')+' '+ampm;
}

// Format ISO timestamp to readable local time
export function fmtTimestamp(iso){
  if(!iso) return '';
  try{
    const d=new Date(iso);
    if(isNaN(d.getTime())) return '';
    const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return months[d.getMonth()]+' '+d.getDate()+' '+fmtTime12(d.getHours()+':'+String(d.getMinutes()).padStart(2,'0'));
  }catch(e){return '';}
}

export function stripHtml(s){
  if(!s) return '';
  return String(s).replace(/<style[^>]*>[\s\S]*?<\/style>/gi,'').replace(/<script[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&quot;/gi,'"').replace(/&#39;/gi,"'").replace(/\s+/g,' ').trim();
}

export function copyToClipboard(text, btnEl){
  navigator.clipboard.writeText(text).then(()=>{
    if(btnEl){const orig=btnEl.textContent;btnEl.textContent='Copied!';setTimeout(()=>btnEl.textContent=orig,1500);}
  });
}

const CITY_SHORT = { 'los angeles':'LA', 'new york':'NYC', 'san francisco':'SF', 'philadelphia':'Philly', 'san antonio':'San Antonio' };

const INDUSTRIES = ['landscaping','hvac','roofing','plumbing','painting','cleaning','pressure washing','hardscaping','fencing','concrete','paving','irrigation','tree service','lawn care','snow removal','pest control','electrical','flooring'];

function extractMajorCity(campaignName, fallbackLocation){
  if(!campaignName) return fallbackLocation || '';
  let city = campaignName
    .replace(/\bai[\s-]*ark\b/gi, '')
    .replace(/\b(landscaping|hvac|roofing|plumbing|painting|cleaning|pressure\s*washing|hardscaping|fencing|concrete|paving|irrigation|tree\s*service|lawn\s*care|snow\s*removal|pest\s*control|electrical|flooring|acquisition|subsequence|retarget|list\s*\d*|copy|v\d+)\b/gi, '')
    .replace(/[-—]/g, '').replace(/\bgreater\b/gi, '').replace(/\d+/g, '')
    .trim().replace(/\s+/g, ' ');
  if(!city) return fallbackLocation || '';
  const lower = city.toLowerCase();
  if(CITY_SHORT[lower]) return CITY_SHORT[lower];
  if(/^(bay area|twin cities)$/i.test(city)) return 'the ' + city;
  return city;
}

const ALL_CAPS_INDUSTRIES = new Set(['hvac']);

function extractIndustry(campaignName){
  if(!campaignName) return '';
  const lower = campaignName.toLowerCase();
  for(const ind of INDUSTRIES){
    if(lower.includes(ind)) return ALL_CAPS_INDUSTRIES.has(ind) ? ind.toUpperCase() : ind.split(' ').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  }
  return '';
}

export function applyTemplate(template, deal, clientName, clientFirst){
  const s = v => (v != null && String(v).trim()) || '';
  const addr = s(deal.address || deal.location);
  const loc = s(deal.location || deal.address);
  const city = loc.includes(',') ? loc.split(',')[0].trim() : loc;
  const firstName = s(deal.contact).split(/\s+/)[0] || '';
  const replacements = {
    '{BUSINESS}': s(deal.company || deal.contact),
    '{CONTACT}': s(deal.contact),
    '{FIRST_NAME}': firstName,
    '{EMAIL}': s(deal.email),
    '{PHONE}': s(deal.phone),
    '{MOBILE_PHONE}': s(deal.mobilePhone),
    '{WEBSITE}': s(deal.website),
    '{ADDRESS}': addr,
    '{CITY}': city,
    '{MAJOR_CITY}': extractMajorCity(s(deal.campaignName), city),
    '{INDUSTRY}': extractIndustry(s(deal.campaignName)),
    '{JOB_TITLE}': s(deal.jobTitle),
    '{CLIENT_NAME}': s(clientName),
    '{CLIENT_FIRST}': s(clientFirst || 'there'),
    '{NOTES}': s(deal.notes),
    '{MEETING_TIME}': buildMeetingTimeStr(deal),
    '{INSTRUCTIONS}': leadInstructions(deal),
  };
  let result = template;
  for(const [key, val] of Object.entries(replacements)){
    result = result.split(key).join(val);
  }
  const lines = result.split('\n');
  const filtered = lines.filter(line => {
    const trimmed = line.trim();
    if(!trimmed) return true;
    const labelMatch = trimmed.match(/^(.+?):\s*$/);
    return !labelMatch;
  });
  return filtered.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The lead's own instructions: everything after "Instructions:" in the card's Calendly notes (Claude's
 *  draft or what the caller typed), else in the pass-off draft. "Good luck!" is the template's to add. */
function leadInstructions(deal){
  for(const src of [deal.calNotes, deal.passoffInstructions]){
    const m = String(src || '').match(/^\s*Instructions:[ \t]*([\s\S]*)$/mi);
    const text = m ? m[1].replace(/\n*\s*Good luck!?\s*$/i, '').trim() : '';
    if(text) return text;
  }
  return '';
}

// Template variables that never got a value. Placeholder names typed without braces (NAME, JOB_TITLE)
// slipped into a client email on 2026-11-09 (Woody's / Hub Apartments): a message to a client is
// blocked while any of these is still in it.
const BARE_VARS = /\b(?:NAME|FIRST_NAME|LAST_NAME|JOB_TITLE|TITLE|CONTACT|BUSINESS|COMPANY|CLIENT_FIRST|CLIENT_NAME|MEETING_TIME|APPOINTMENT TIME|EMAIL|PHONE|MOBILE_PHONE|ADDRESS|WEBSITE|CITY|SERVICE|PRONOUN|INSTRUCTIONS|NOTES)\b/g;
export function unfilledPlaceholders(text){
  const t = String(text || '');
  const wrapped = [
    ...(t.match(/\{[A-Za-z_ ]+\}/g) || []),           // {JOB_TITLE}
    ...(t.match(/\[[^\]\n]{1,40}\](?!\()/g) || []),    // [Day] at [Time], [APPOINTMENT TIME], [contact first name]
  ];
  // Bare names are looked for outside the wrapped ones, so [APPOINTMENT TIME] is listed once, not
  // again as APPOINTMENT TIME (Aidan, 2026-12-02).
  const rest = wrapped.reduce((r, w) => r.split(w).join(' '), t);
  const hits = [...wrapped, ...(rest.match(BARE_VARS) || [])]; // NAME, JOB_TITLE typed without braces
  return [...new Set(hits)];
}
/** Alert + false when text still has template variables in it. */
export function confirmNoPlaceholders(text){
  const left = unfilledPlaceholders(text);
  if(!left.length) return true;
  alert('This message still has unfilled variables: ' + left.join(', ') + '\n\nReplace them with the real details (or delete them) before sending.');
  return false;
}

function buildMeetingTimeStr(deal){
  if(!deal.bookedDate || !/^\d{4}-\d{2}-\d{2}$/.test(deal.bookedDate)) return '[Day] at [Time]';
  const dt = new Date(deal.bookedDate + 'T' + (deal.bookedTime || '12:00'));
  const dayName = dt.toLocaleDateString('en-US', {weekday:'long'});
  const dayPart = dt.toLocaleDateString('en-US', {month:'long', day:'numeric'});
  const timePart = deal.bookedTime ? dt.toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit'}) : '';
  const now = new Date();
  const diffDays = Math.round((dt - now) / (1000*60*60*24));
  const prefix = diffDays >= 0 && diffDays <= 7 ? 'This ' + dayName : diffDays > 7 && diffDays <= 14 ? 'Next ' + dayName : dayName;
  return timePart ? prefix + ', ' + dayPart + ' at ' + timePart : prefix + ', ' + dayPart;
}

/**
 * A non-Calendly client's booking hours (clients.availability_rules) as display lines, days grouped:
 * ["Mon, Tue, Wed: 11:30 AM, 12:45 PM", "Thu: 9:00 AM – 5:00 PM"]. A window is either a range {day,start,end}
 * or fixed start times {day,slots:['11:30',...]}. Shared by the lead card's Book Meeting box and the client card's
 * Calendar tab so the two always agree. Empty array when the client has no hours on file.
 */
export function availabilitySummary(rules) {
  const windows = (rules && Array.isArray(rules.windows)) ? rules.windows : [];
  const dayOrder = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
  const dayLabel = {monday:'Mon',tuesday:'Tue',wednesday:'Wed',thursday:'Thu',friday:'Fri',saturday:'Sat',sunday:'Sun'};
  const fmt12 = t => { const [h, m] = String(t).split(':'); const hr = parseInt(h); return (hr > 12 ? hr - 12 : hr || 12) + ':' + m + (hr >= 12 ? ' PM' : ' AM'); };
  const grouped = {};
  for (const w of windows) {
    const key = w.slots ? 'slots:' + w.slots.join(',') : w.start + '-' + w.end;
    if (!grouped[key]) grouped[key] = { start: w.start, end: w.end, slots: w.slots, days: [] };
    grouped[key].days.push(w.day);
  }
  const lines = Object.values(grouped).map(g => {
    const days = g.days.sort((a, b) => dayOrder.indexOf(a) - dayOrder.indexOf(b)).map(d => dayLabel[d] || d).join(', ');
    return days + ': ' + (g.slots ? g.slots.map(fmt12).join(', ') : fmt12(g.start) + ' – ' + fmt12(g.end));
  });
  // rules.note: a preference inside the hours ("Ideally 10 AM – 3 PM"), shown as its own line.
  if (lines.length && rules.note) lines.push(String(rules.note));
  return lines;
}

// Expose to inline HTML handlers
window.copyToClipboard = copyToClipboard;
