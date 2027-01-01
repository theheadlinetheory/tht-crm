// ═══════════════════════════════════════════════════════════
// CLIENT-CALL-CARD — the client panel on the Cold Calling board, as tabs
// ═══════════════════════════════════════════════════════════
//
// Ioannis, 2026-11-04: the call sheet (Google Doc) and the client card were two places to look, and finding an
// answer mid-call meant scrolling. So on the Cold Calling board the card IS the call sheet, one tab per thing a
// caller looks for: Important Info, Map, Services, Properties, Client info, Appointments,
// Calendar, Cold calling. Every call sheet field (clients.call_*) shows here and edits in place; an edit rebuilds the doc
// within a minute (the clients trigger), so the doc stays in step for anyone still using it.
//
// client-panel.js owns the overlay and the editable blocks; this module only lays them out in tabs and owns the
// Appointments tab. The panel is never re-rendered while open, so switching tabs only flips which pane shows.

import { state } from './app.js?v=20270101154757';
import { esc, str, svgIcon, getToday, availabilitySummary } from './utils.js?v=20270101154757';
import { supabase } from './supabase-client.js?v=20270101154757';
import { registerActions } from './delegate.js?v=20270101154757';
import { lookupClientInfo } from './client-info.js?v=20270101154757';
import { clientIanaTz, setCalendlyBookingDealId } from './calendly.js?v=20270101154757';
import { splitCalendarRows, sharedSuffix, isMissingRpc } from './shared-calendar.js?v=20270101154757';

// ─── Call sheet fields (clients.call_*: no FIELD_MAP entry, so snake_case on the client object) ───
const lineList = v => {
  const l = str(v).split('\n').map(x => x.trim()).filter(Boolean);
  return l.length ? (l.length === 1 ? esc(l[0]) : '<ul style="margin:0;padding-left:18px">' + l.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>') : '';
};
const vendorList = v => str(v).split('\n').map(x => x.trim()).filter(Boolean).map((l, i) => {
  const at = l.indexOf(':');
  const name = at > 0 ? l.slice(0, at).trim() : l;
  const detail = at > 0 ? l.slice(at + 1).trim() : '';
  return `<div style="padding:8px 0;${i ? 'border-top:1px solid #ddd6fe' : 'padding-top:2px'}"><div style="font-weight:600;color:#1e293b;line-height:1.35">${esc(name)}</div>${detail ? `<div style="font-size:12px;color:#475569;line-height:1.45;margin-top:2px">${esc(detail)}</div>` : ''}</div>`;
}).join('');
const field = (label, placeholder, multiline = false) => ({
  label, column: null, multiline, placeholder,
  toText: v => str(v),
  toValue: text => text.replace(/\n{3,}/g, '\n\n').trim(),
  view: multiline ? lineList : v => esc(str(v).trim()),
});
const CALL_FIELD_DEFS = {
  call_display_name: field('Company name to say', 'Blank = the CRM name without LLC / Inc.'),
  call_meets_lead: field('Meets them (who meets the lead)', 'e.g. Jerry Grzan, Owner (he does the walk-through himself)'),
  // One "where they are" line under the map (2026-12-05): an address or the caller's wording when we have one,
  // otherwise the client's home base city (clients.location) shows in its place.
  call_shop: { ...field('Home Base', 'Address or general area, e.g. Buford, GA. Blank = the client\'s city'), fallback: c => esc(str(c.location).trim()) },
  call_caller_id: field('Caller ID', 'JustCall number we dial from'),
  call_booking_notes: field('Booking notes', 'One per line', true),
  call_coverage: field('Covers (service area in words)', 'Further lines print under it, e.g. a separate snow area', true),
  call_areas_avoid: field('Not in area', 'e.g. Kennesaw or anything west of Marietta', true),
  call_do_not_call: field('Do NOT call (named companies)', 'Current customers or open deals we must never call', true),
  call_reference_note: field('Note under the properties', 'e.g. 79 accounts in total (Mike\'s list)', true),
  // Aidan, 2026-12-07: prospects ask "are you an approved vendor with our management company?" on calls.
  // One company per line; anything after the first colon is the detail, shown under the company name.
  call_approved_vendors: { ...field('Approved vendor with', 'One property management company per line. Optional detail after a colon, e.g. Dorman Real Estate: residential rentals', true), view: vendorList },
  call_services_not: field('Not (services they don\'t do)', 'e.g. tree work over 12 ft'),
  call_get_extra: field('Extra to get before hanging up', 'One per line. A line starting like a standard item replaces it.', true),
  // Aidan/Ioannis, 2026-11-16: client caveats a caller must know, e.g. "can't take over current snow contracts,
  // can do next season's". Added as the team learns them, so it is its own tab, first in the row.
  call_important_info: field('Important Info', 'One note per line, e.g. Can\'t take over current snow contracts, can do next season\'s', true),
  call_confirmation_email: field('Confirmation email', 'The email sent after booking. One paragraph per line.', true),
};
/** Merged into client-panel's EDITABLE so the same Edit / autosave / Done flow handles them. */
export const CALL_FIELDS = Object.fromEntries(Object.entries(CALL_FIELD_DEFS).map(([k, f]) => [k, { ...f, column: k }]));

const TABS = [
  { id: 'important', label: 'Important Info' },
  { id: 'map', label: 'Map' },
  { id: 'services', label: 'Services' },
  { id: 'properties', label: 'Properties' },
  { id: 'appointments', label: 'Appointments' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'contract', label: 'Under contract' },
];
let _tab = 'map';          // remembered between opens, so the caller lands where they left off
let _onShow = {};          // pane id → run once the first time it shows (the map needs a visible box)
let _client = null;
const IMPORTANT_DOT = '<span id="cp-important-dot" style="display:inline-block;width:7px;height:7px;margin-left:6px;border-radius:50%;background:#dc2626;vertical-align:middle"></span>';

// ─── What the call sheet prints that is not a field ───
const CALLER = 'Sean';
function displayName(c) {
  return str(c.call_display_name).trim() || str(c.name).replace(/,?\s+(LLC|L\.L\.C\.|Inc\.?|Ltd\.?|LTD|Corp\.?)$/i, '').trim();
}
/** Same list as the call sheet's "Get before hanging up" (call-sheet-render.ts). */
function getBeforeHangingUp(c) {
  const who = (str(c.call_meets_lead).match(/^[A-Za-z][\w'.-]*/) || [])[0] || displayName(c);
  const head = ['Name + title', 'property address', 'email', 'cell'];
  const tail = ['meet on site'];
  const added = [];
  for (const x of str(c.call_get_extra).split('\n').map(l => l.trim()).filter(Boolean)) {
    const std = [head, tail].find(list => list.some(i => x.toLowerCase().startsWith(i.toLowerCase())));
    if (std) std[std.findIndex(i => x.toLowerCase().startsWith(i.toLowerCase()))] = x;
    else added.push(x);
  }
  return [...head, ...added, ...tail, `best day/time for ${who}`];
}

const box = (inner, tone = {}) => `<div style="margin-bottom:16px;padding:12px;background:${tone.bg || '#f8fafc'};border-radius:8px;border:1px solid ${tone.border || '#e2e8f0'}">${inner}</div>`;
const heading = (t, color = '#64748b') => `<div style="font-size:11px;font-weight:700;color:${color};text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">${t}</div>`;
const fact = (label, value) => `<div style="font-size:13px;color:#334155;margin-bottom:4px"><b>${esc(label)}:</b> ${value}</div>`;

// ─── Properties tab: three columns side by side, each scrolling on its own ───
// Aidan, 2026-12-07: with a long property list (Woody's has 79) the note and the do-not-call list sat below the
// scroll and got missed. Properties | Approved vendor with | Do NOT call now sit next to each other, and the bar
// between two columns drags to widen one and shrink the other (double-click = back to default). Widths are kept
// per browser. A narrow window gets the old stacked layout.
const PROP_COLS_KEY = 'tht_cp_prop_cols';
const PROP_COLS_DEFAULT = [1.4, 1, 1];
const PROP_COL_MIN = 120;
function propColWidths() {
  try {
    const w = JSON.parse(localStorage.getItem(PROP_COLS_KEY));
    if (Array.isArray(w) && w.length === 3 && w.every(x => typeof x === 'number' && x > 0)) return w;
  } catch { /* unreadable → default */ }
  return PROP_COLS_DEFAULT;
}
function propertiesPane(cols) {
  if (window.innerWidth < 760) return cols.join('');
  const w = propColWidths();
  return `<div id="cp-prop-cols" style="display:flex;align-items:stretch;height:calc(84vh - 96px);min-height:260px">`
    + cols.map((c, i) => (i ? `<div data-cp-col-grip="${i - 1}" title="Drag to resize" style="flex:0 0 14px;cursor:col-resize;display:flex;justify-content:center;touch-action:none"><div style="width:3px;background:#e2e8f0;border-radius:2px"></div></div>` : '')
      + `<div data-cp-col="${i}" style="flex:${w[i]} 1 0;min-width:0;overflow-y:auto;overflow-wrap:break-word">${c}</div>`).join('')
    + `</div>`;
}
function wirePropertyColumns() {
  const host = document.getElementById('cp-prop-cols');
  if (!host) return;
  const cols = [...host.querySelectorAll('[data-cp-col]')];
  const setAll = ws => cols.forEach((c, k) => { c.style.flex = `${ws[k]} 1 0`; });
  host.querySelectorAll('[data-cp-col-grip]').forEach(grip => {
    const i = +grip.dataset.cpColGrip;
    grip.addEventListener('pointerdown', e => {
      e.preventDefault();
      const ws = cols.map(c => c.getBoundingClientRect().width); // everything in px, so the three stay in proportion
      setAll(ws);
      const x0 = e.clientX;
      const move = ev => {
        const d = Math.max(PROP_COL_MIN - ws[i], Math.min(ws[i + 1] - PROP_COL_MIN, ev.clientX - x0));
        cols[i].style.flex = `${ws[i] + d} 1 0`;
        cols[i + 1].style.flex = `${ws[i + 1] - d} 1 0`;
      };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        try { localStorage.setItem(PROP_COLS_KEY, JSON.stringify(cols.map(c => Math.round(c.getBoundingClientRect().width)))); } catch { /* private mode */ }
      };
      try { grip.setPointerCapture(e.pointerId); } catch { /* still drags while the pointer stays on the bar */ }
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
    grip.addEventListener('dblclick', () => {
      setAll(PROP_COLS_DEFAULT);
      try { localStorage.removeItem(PROP_COLS_KEY); } catch { /* private mode */ }
    });
  });
}

/**
 * The tabbed body. `parts` comes from client-panel.js: editable(field, opts), contact, map,
 * callSheetLink, serviceAreaLink, billing (the calendar has its own Calendar tab) (HTML strings or a function for editable blocks).
 */
export function callCardHtml(cl, parts) {
  _client = cl.name;
  _onShow = {};
  const ed = parts.editable;
  const blue = { tone: { wrap: 'padding:12px;background:#eff6ff;border-radius:8px;border:1px solid #bfdbfe', label: '#1e40af', text: '#1e3a5f' } };
  const red = { tone: { wrap: 'padding:12px;background:#fef2f2;border-radius:8px;border:1px solid #fecaca', label: '#b91c1c' } };
  const green = { tone: { wrap: 'padding:12px;background:#f0fdf4;border-radius:8px;border:1px solid #bbf7d0', label: '#166534' } };
  const amber = { tone: { wrap: 'padding:12px;background:#fffbeb;border-radius:8px;border:1px solid #fde68a', label: '#92400e', text: '#78350f' } };
  const teal = { tone: { wrap: 'padding:12px;background:#f0fdfa;border-radius:8px;border:1px solid #99f6e4', label: '#0f766e' } };
  const violet = { tone: { wrap: 'padding:12px;background:#f5f3ff;border-radius:8px;border:1px solid #ddd6fe', label: '#6d28d9' } };

  const panes = {
    important: ed('call_important_info', cl, amber) + ed('call_meets_lead', cl) + parts.contact + parts.callSheetLink, // the call sheet is where the rest of the call_* fields are edited (Client info tab removed 2026-12-05)
    map: parts.map + ed('call_shop', cl) + ed('call_coverage', cl, blue) + ed('serviceAreaCities', cl) + ed('call_areas_avoid', cl, red) + parts.serviceAreaLink,
    services: ed('services', cl, green) + ed('call_services_not', cl, red),
    properties: propertiesPane([ed('managedProperties', cl, teal), ed('call_approved_vendors', cl, violet), ed('call_do_not_call', cl, red)]),
    appointments: `<div id="cp-appts"><div style="font-size:12px;color:#94a3b8">Loading appointments…</div></div>`,
    // Ioannis, 2026-11-12: the open calendar gets its own tab, with nothing else in it.
    calendar: calendarHtml(cl),
    contract: parts.underContract || '',
  };
  if (!TABS.some(t => t.id === _tab)) _tab = TABS[0].id;
  // A red dot on the tab when the client has notes, so a caller sees there is something to read before dialing.
  const hasImportant = !!str(cl.call_important_info).trim();
  const pill = 'padding:5px 11px;font-size:12px;font-weight:600;font-family:var(--font);cursor:pointer;border:none;border-radius:6px';
  return `<div style="display:flex;flex-wrap:wrap;gap:4px;margin:-6px 0 14px;padding-bottom:10px;border-bottom:1px solid #e2e8f0;position:sticky;top:0;background:#fff;z-index:2;padding-top:6px">
      ${TABS.map(t => `<button data-action="cpTab" data-tab="${t.id}" id="cp-tabbtn-${t.id}" style="${pill};background:${t.id === _tab ? 'var(--purple)' : '#f3f4f6'};color:${t.id === _tab ? '#fff' : 'var(--text-muted)'}">${t.label}${t.id === 'important' && hasImportant ? IMPORTANT_DOT : ''}</button>`).join('')}
    </div>
    ${TABS.map(t => `<div data-cp-pane="${t.id}" ${t.id === _tab ? '' : 'hidden'}>${panes[t.id]}</div>`).join('')}`;
}

/** After the panel is in the DOM: the map draws when its pane first shows; the appointments load now. */
export function onCallCardOpen(clientName, { renderMap }) {
  if (renderMap) _onShow.map = renderMap;
  const cl = state.clients.find(c => c.name === clientName);
  // Re-count the client's meetings before the calendar shows when it is one short of its weekly cap, so two SDRs
  // can't both book the last slot (audit A3#6, round 2 C, Tim 2026-11-13). At the cap the calendar stays closed.
  if (cl && usesCalendly(cl)) _onShow.calendar = async () => {
    const c = window.ccCheckSlotBeforeBooking ? await window.ccCheckSlotBeforeBooking(clientName).catch(() => null) : null;
    if (c && c.ok === false) { const h = _client === clientName && document.getElementById('cp-cal'); if (h) h.innerHTML = `<div style="font-size:13px;color:#b91c1c;font-weight:600">${esc(c.message || 'This client is at its weekly cap.')}</div>`; return; }
    if (c && c.lastSlot && c.message) showLastSlotNote(clientName, c.message);
    mountCalendar(clientName, cl.calendlyUrl);
  };
  runOnShow(_tab);
  wirePropertyColumns();
  loadAppointments(clientName);
}

function runOnShow(id) {
  const fn = _onShow[id];
  if (fn) { delete _onShow[id]; setTimeout(fn, 0); }
}

/** After an Important Info edit: the tab's red dot follows whether there is text. */
export function syncImportantDot(cl) {
  const btn = document.getElementById('cp-tabbtn-important');
  if (!btn || !cl) return;
  const dot = document.getElementById('cp-important-dot');
  const has = !!str(cl.call_important_info).trim();
  if (has && !dot) btn.insertAdjacentHTML('beforeend', IMPORTANT_DOT);
  else if (!has && dot) dot.remove();
}

export function showPane(id) {
  if (!document.querySelector(`[data-cp-pane="${id}"]`)) return;
  _tab = id;
  document.querySelectorAll('[data-cp-pane]').forEach(p => { p.hidden = p.dataset.cpPane !== id; });
  for (const t of TABS) {
    const b = document.getElementById('cp-tabbtn-' + t.id);
    if (b) { b.style.background = t.id === id ? 'var(--purple)' : '#f3f4f6'; b.style.color = t.id === id ? '#fff' : 'var(--text-muted)'; }
  }
  runOnShow(id);
}

// ─── Appointments: every meeting booked for this client, from the lead tracker, pass-offs and the board ───
/** "11/6/26", "2026-11-06", "2026-11-06T…" → "2026-11-06"; anything else → "". */
function isoDate(v) {
  const s = str(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return '';
  const y = m[3].length === 2 ? '20' + m[3] : m[3];
  return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

/** "14:00:00", "2:00 PM", "Tuesday, November 10, 10:30 AM" → "2:00 PM" / "10:30 AM"; no clock time → "". */
function fmtTime(v) {
  const m = str(v).match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp])?\.?\s*[Mm]?\b/);
  if (!m) return '';
  let h = +m[1];
  const ap = m[3] ? m[3].toUpperCase() + 'M' : (h >= 12 ? 'PM' : 'AM');
  if (!m[3]) h = h % 12 || 12;
  return `${h}:${m[2]} ${ap}`;
}
/** "10:30 AM" → minutes after midnight, for sorting ("" sorts first). */
function timeMins(t) {
  const m = str(t).match(/^(\d{1,2}):(\d{2}) ([AP])M$/);
  return m ? ((+m[1] % 12) + (m[3] === 'P' ? 12 : 0)) * 60 + +m[2] : -1;
}

// Read through the client_appointments RPC, not the tables: an SDR's row access stops at cold-call deals, but a
// caller has to see every meeting booked for the client (email ones too) so a property is never booked twice.
// client_calendar_appointments = the same rows plus those of every client on the same calendar (clients.calendar_group),
// each with its client_name; the database checks the caller against clientName and only crosses inside that group.
// Until that migration is live the old RPC answers, which is this client alone.
async function calendarRows(clientName) {
  const shared = await supabase.rpc('client_calendar_appointments', { p_client: clientName });
  if (!shared.error) return shared.data || [];
  if (!isMissingRpc(shared.error)) throw shared.error;
  const own = await supabase.rpc('client_appointments', { p_client: clientName });
  if (own.error) throw own.error;
  return own.data || [];
}

async function loadAppointments(clientName) {
  try {
    // Another client's meetings: upcoming ones only, tagged sharedFrom.
    const data = splitCalendarRows(await calendarRows(clientName), clientName, getToday(), r => isoDate(r.appt_date));
    const rows = [];
    const seen = new Map();
    const key = r => str(r.lead).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) + '|' + r.appt + '|' + (r.sharedFrom || '');
    // Deal-linked rows first, so a CRM mirror row ("Booked in CRM", no deal id) only shows when nothing else does.
    // Aidan 2026-12-17: a card renamed after booking ("Parkwood Villa (Daniel 7/13)" → "Parkwood Villa") showed twice,
    // so rows of one deal card on one day are one meeting whatever the names say. The mirror row sorts last.
    const rank = r => (r.deal_id ? 0 : 2) + (r.source === 'Booked in CRM' ? 1 : 0);
    for (const r of (data || []).sort((a, b) => rank(a) - rank(b))) {
      const row = { lead: r.lead, booked: isoDate(r.booked), appt: isoDate(r.appt_date), time: fmtTime(r.appt_time), source: r.source, dealId: r.deal_id, sharedFrom: r.sharedFrom };
      const k = key(row);
      const dk = row.dealId ? 'deal|' + row.dealId + '|' + row.appt + '|' + (row.sharedFrom || '') : '';
      // The tracker sometimes holds only the day ("Thursday, October 15"): take the time from the same meeting's other row.
      const first = row.appt && (seen.get(k) || (dk && seen.get(dk)));
      if (first) { if (!first.time && row.time) first.time = row.time; continue; }
      seen.set(k, row);
      if (dk) seen.set(dk, row);
      rows.push(row);
    }
    fillAppointments(clientName, rows);
  } catch (e) {
    const host = _client === clientName && document.getElementById('cp-appts');
    const msg = `<div style="font-size:12px;color:#dc2626">Couldn't load appointments: ${esc(e.message || String(e))}</div>`;
    if (host) host.innerHTML = msg;
    const calHost = _client === clientName && document.getElementById('cp-cal-upcoming');
    if (calHost) calHost.innerHTML = msg;
  }
}

// ─── The client's Calendly, open inline on the Calendar tab ───
// Tim 2026-11-14: the Upcoming card sits above the calendar too, so the caller sees what is already booked
// (date + time) while picking a slot.
// Ioannis 2026-11-18: a client with Calendly switched off (Greenblock) can still have an old link saved, and the
// tab embedded that dead calendar. Same rule as the lead card's Book Meeting box: Calendly only when it is switched
// on AND has a link; otherwise the tab shows the hours we book them at (clients.availability_rules).
function usesCalendly(cl) {
  return str(cl.enableCalendly).toUpperCase() === 'TRUE' && !!str(cl.calendlyUrl).trim();
}

// Aidan 2026-12-07: Joel does the walkthroughs for both Timesavers locations and cannot be in both cities on one day.
// Aidan 2026-12-09: Orlando is Tuesdays, Tampa is Fridays (the two days their shared Calendly offers); the earlier
// Monday/Thursday wording was wrong and people missed the note, so it is a solid banner now.
// Aidan 2026-12-09: a note can expire by itself. `until` (YYYY-MM-DD) is the first day it no longer shows.
const BOOKING_DAY_NOTES = [
  { re: /timesavers\s+orlando/i, tag: 'Booking days', head: 'Orlando: Tuesdays only', rest: 'Tampa is Fridays only.' },
  { re: /timesavers\s+tampa/i, tag: 'Booking days', head: 'Tampa: Fridays only', rest: 'Orlando is Tuesdays only.' },
  // Paul (Greenblock), email 2026-12-09: "I'm away as of Friday until Jan 2."
  { re: /greenblock/i, tag: 'Client away', head: 'Paul is away Fri Dec 11 until Jan 2', rest: '', until: '2027-01-02' },
];
function bookingDayNote(cl) {
  const today = getToday();
  return BOOKING_DAY_NOTES.filter(n => [cl.name, ...(cl.formerNames || [])].some(name => n.re.test(str(name))) && !(n.until && today >= n.until)).map(n => `<div style="display:flex;align-items:center;gap:12px;color:#fff;background:#dc2626;border:2px solid #991b1b;border-radius:10px;padding:12px 16px;margin:-4px 0 12px;box-shadow:0 2px 8px rgba(220,38,38,.35)">
    <span style="font-size:11px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;background:#fff;color:#b91c1c;padding:3px 8px;border-radius:6px;white-space:nowrap">${esc(n.tag)}</span>
    <span style="font-size:16px;font-weight:800">${esc(n.head)}</span>
    ${n.rest ? `<span style="font-size:13px;font-weight:600;opacity:.95">${esc(n.rest)}</span>` : ''}
  </div>`).join('');
}

function calendarHtml(cl) {
  const upcoming = `<div id="cp-cal-upcoming"><div style="font-size:12px;color:#94a3b8;margin-bottom:16px">Loading upcoming meetings…</div></div>`
    // Lars 2026-12-04: the client needs travel time between site visits.
    + `<div style="font-size:12px;font-weight:700;color:#b91c1c;background:#fef2f2;border:1px solid #fca5a5;border-radius:8px;padding:8px 12px;margin:-4px 0 12px">Don't book a meeting within 1.5 hours of another meeting.</div>`
    // Aidan 2026-12-21: a booking made in this embed never reaches the deal card, so the client sheet push refuses it.
    + (usesCalendly(cl) ? `<div style="font-size:12px;font-weight:700;color:#b91c1c;background:#fef2f2;border:1px solid #fca5a5;border-radius:8px;padding:8px 12px;margin:-4px 0 12px">Use this Calendar only as reference. Don't book through this calendar, only book through the one in the deal card.</div>` : '')
    // Lars 2026-12-26: the hand-off needs all five, and the lead is gone once the call ends.
    + `<div style="font-size:12px;font-weight:700;color:#b91c1c;background:#fef2f2;border:1px solid #fca5a5;border-radius:8px;padding:8px 12px;margin:-4px 0 12px">Collect BEFORE hanging up:<ol style="margin:6px 0 0;padding-left:20px;font-weight:600"><li>Best phone number to reach the lead at</li><li>Best email to send the confirmation to and correct spelling</li><li>Name of the decision-maker</li><li>Type of work/frequency to be quoted</li><li>Address of the property or properties to be quoted</li></ol></div>`
    + bookingDayNote(cl);
  if (!usesCalendly(cl)) {
    const lines = availabilitySummary(cl.availabilityRules);
    const ci = lookupClientInfo(cl.name);
    const tz = ci && ci.timeZone ? ` (${esc(ci.timeZone)})` : '';
    const notice = cl.availabilityRules && cl.availabilityRules.minNoticeDays
      ? `<div style="font-size:12px;color:#166534;margin-top:6px">Needs at least ${cl.availabilityRules.minNoticeDays} day(s) notice.</div>` : '';
    const body = lines.length
      ? lines.map(l => `<div style="font-size:13px;font-weight:600;color:#166534;padding:2px 0">${esc(l)}</div>`).join('')
        + (tz ? `<div style="font-size:11px;color:#15803d;margin-top:4px">Times are ${esc(cl.name)}'s local time${tz}.</div>` : '') + notice
      : `<div style="font-size:12px;color:#64748b">No Calendly and no set hours on file — confirm the time works for ${esc(cl.name)}${tz}.</div>`;
    return upcoming + box(heading(`${svgIcon('calendar', 12)} ${esc(cl.name)}'s availability`, '#166534')
      + `<div style="font-size:11px;color:#15803d;margin-bottom:8px">No Calendly — book them at these times.</div>` + body,
      { bg: '#f0fdf4', border: '#86efac' });
  }
  return upcoming + box(heading(`${svgIcon('calendar', 12)} ${esc(cl.name)}'s calendar`, '#4338ca')
    + `<div id="cp-cal" style="min-width:280px;height:700px"></div>`, { bg: '#eef2ff', border: '#c7d2fe' });
}

function showLastSlotNote(clientName, msg) {
  const host = _client === clientName && document.getElementById('cp-cal');
  if (host && host.parentElement) host.insertAdjacentHTML('beforebegin', `<div style="margin-bottom:8px;padding:8px 10px;background:#fef3c7;border:1px solid #fcd34d;border-radius:6px;font-size:12px;font-weight:700;color:#92400e">${esc(msg)}</div>`);
}

function mountCalendar(clientName, baseUrl, tries = 0) {
  const host = _client === clientName && document.getElementById('cp-cal');
  if (!host) return;
  if (!window.Calendly) {   // widget.js loads async
    if (tries < 20) setTimeout(() => mountCalendar(clientName, baseUrl, tries + 1), 300);
    else host.innerHTML = `<a href="${esc(baseUrl)}" target="_blank" rel="noopener" style="font-size:13px;color:#2563eb">Open the calendar ↗</a>`;
    return;
  }
  let url = baseUrl;
  try {
    const u = new URL(baseUrl);
    const tz = clientIanaTz(clientName);
    if (tz) u.searchParams.set('timezone', tz);
    u.searchParams.set('hide_gdpr_banner', '1');
    url = u.toString();
  } catch (e) { /* keep the raw link */ }
  host.innerHTML = '';
  // This calendar belongs to no deal: a booking here must not land on whichever card set the id last.
  setCalendlyBookingDealId(null);
  window.Calendly.initInlineWidget({ url, parentElement: host });
}

function fillAppointments(clientName, rows) {
  if (_client !== clientName) return;
  const host = document.getElementById('cp-appts');
  const calHost = document.getElementById('cp-cal-upcoming');
  if (!rows.length) {
    if (host) host.innerHTML = `<div style="font-size:12px;color:#94a3b8">No meetings booked for ${esc(clientName)} yet.</div>`;
    if (calHost) calHost.innerHTML = '';
    return;
  }
  const today = getToday();
  const upcoming = rows.filter(r => r.appt >= today).sort((a, b) => a.appt.localeCompare(b.appt) || timeMins(a.time) - timeMins(b.time));
  const past = rows.filter(r => !(r.appt >= today)).sort((a, b) => (b.appt || b.booked || '').localeCompare(a.appt || a.booked || ''));
  const th = 'padding:5px 6px;text-align:left;font-weight:600;color:#64748b;font-size:11px;white-space:nowrap';
  const td = 'padding:6px;border-top:1px solid #e2e8f0;font-size:12px;vertical-align:top';
  const when = r => r.appt ? new Date(r.appt + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) + (r.time ? ' · ' + esc(r.time) : '') : '<span style="color:#94a3b8">no date</span>';
  const table = list => `<table style="width:100%;border-collapse:collapse"><thead><tr><th style="${th}">Meeting</th><th style="${th}">Lead</th><th style="${th}">Booked</th><th style="${th}">From</th></tr></thead><tbody>
    ${list.map(r => `<tr ${r.dealId && state.deals.some(d => String(d.id) === String(r.dealId)) ? `style="cursor:pointer" data-action="cpOpenDeal" data-id="${esc(r.dealId)}"` : ''}>
      <td style="${td};white-space:nowrap;font-weight:600">${when(r)}</td><td style="${td}">${esc(r.lead || '')}${r.sharedFrom ? `<strong>${esc(sharedSuffix(r))}</strong>` : ''}</td>
      <td style="${td};white-space:nowrap;color:#64748b">${esc(r.booked || '')}</td><td style="${td};color:#64748b">${esc(r.source)}</td></tr>`).join('')}
    </tbody></table>`;
  const upcomingCard = scroll => box(heading(`${svgIcon('calendar', 12)} Upcoming (${upcoming.length})`, '#92400e')
    + (upcoming.length ? (scroll ? `<div style="max-height:240px;overflow-y:auto">${table(upcoming)}</div>` : table(upcoming)) : '<div style="font-size:12px;color:#94a3b8">Nothing coming up.</div>'), { bg: '#fffbeb', border: '#fde68a' });
  // Above the calendar it scrolls inside itself, so a long list never pushes the calendar off screen.
  if (calHost) calHost.innerHTML = upcomingCard(true);
  if (!host) return;
  host.innerHTML = upcomingCard(false)
    + box(heading(`Already happened or no date (${past.length})`) + (past.length ? table(past) : '<div style="font-size:12px;color:#94a3b8">None.</div>'))
    + `<div style="font-size:11px;color:#94a3b8">Every meeting booked for ${esc(clientName)}: the lead tracker, retainer pass-offs, and cards on the board with a booked time. Check here before booking a property twice.</div>`;
}

registerActions({
  cpTab(el) { showPane(el.dataset.tab); },
  cpOpenDeal(el) {
    const id = el.dataset.id;
    if (window.closeClientInfoPanel) window.closeClientInfoPanel();
    import('./deal-modal.js?v=20270101154757').then(m => m.openDeal(id));
  },
});
