// ═══════════════════════════════════════════════════════════
// WON-MODAL — Closed-Won drop (Acquisition): route retainer/PPL,
// create client, pull the deal out of the pipeline, then lead sheet +
// SmartLead tags + SmartLead client portal (+ the cold-calling contact@
// inbox when ticked). Ordered, with Retry.
// Body-level overlay (survives render()).
// ═══════════════════════════════════════════════════════════
import { state } from './app.js?v=20270101160000';
import { str, esc, jsArg, getToday } from './utils.js?v=20270101160000';
import { createClientRecord, reactivateClientRecord, deriveTimezone } from './client-info.js?v=20270101160000';
import { ensureLeadTrackerSheet } from './lead-tracker-sheet.js?v=20270101160000';
import { invokeEdgeFunction, showToast } from './api.js?v=20270101160000';
import { isAdmin } from './auth.js?v=20270101160000';
import { prepaidNote } from './retainer-billing.js?v=20270101160000';
import { createSmartleadPortal } from './smartlead-portal.js?v=20270101160000';
import { createColdCallInbox } from './cold-call-inbox.js?v=20270101160000';
import { PAYMENT_CADENCES, TERM_UNITS } from './client-terms.js?v=20270101160000';

let _w = null; // { deal, clientId, archived, sheetId, folderId, tagsDone, portal, coldInbox }
const CURRENCIES = ['USD', 'AUD', 'CAD'];
const TERMS_PPL = ['Net 7', 'Net 15', 'Net 30'];

const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function findDuplicate(name) {
  const n = norm(name);
  if (!n) return null;
  return state.clients.find((c) => {
    const cn = norm(str(c.name));
    return cn === n || cn.includes(n) || n.includes(cn);
  }) || null;
}
// clients.name is UNIQUE (clients_name_key): a second row with a taken name can never be inserted.
const nameTaken = (name) => {
  const n = str(name).trim().toLowerCase();
  return !!n && state.clients.some((c) => str(c.name).trim().toLowerCase() === n);
};
// A returning client: the duplicate is an ended (inactive) client. Ticked → step 1 brings that row back.
const reactivating = () => !!(_w?.reactivate && document.getElementById('won-reactivate')?.checked);

const inp = (id, value, ph = '') =>
  `<input id="${id}" value="${esc(str(value))}" placeholder="${esc(ph)}" style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-top:3px">`;
const lbl = (t) => `<label style="font-size:11px;font-weight:600;color:#64748b">${t}</label>`;
const val = (id) => (document.getElementById(id)?.value || '').trim();
const sel = (id, options) =>
  `<select id="${id}" style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-top:3px">${options.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join('')}</select>`;

export function openWonModal(deal) {
  if (!isAdmin()) return; // admin-only
  const name = str(deal.company || deal.contact || '').trim();
  _w = { deal, clientId: '', archived: false, sheetId: '', folderId: '', tagsDone: false, portal: null };
  const tz = deriveTimezone(str(deal.location || deal.address || ''));
  const dup = findDuplicate(name);
  // An ended client coming back can't be "created" (the name is taken) and "Link to existing" would leave
  // them inactive with nothing set up — so the modal offers to REACTIVATE their old record and runs every
  // setup step against it (High Southern Scapes, 2026-12-11). Ticked by default on an exact name match.
  const returning = dup && str(dup.status) === 'inactive';
  if (returning) _w.reactivate = dup;
  const exact = returning && norm(str(dup.name)) === norm(name);
  const ended = returning && str(dup.endedOn) ? ` (ended ${esc(str(dup.endedOn).slice(0, 10))})` : '';
  const dupBanner = returning
    ? `<div style="margin:0 0 12px;padding:10px 12px;background:#ecfdf5;border:1px solid #6ee7b7;border-radius:8px;font-size:12px;color:#065f46">
        Returning client: <strong>${esc(dup.name)}</strong> is a past client${ended}.
        <label style="display:flex;align-items:flex-start;gap:6px;margin-top:6px;font-weight:600"><input type="checkbox" id="won-reactivate" ${exact ? 'checked' : ''} onchange="wonToggleReactivate()"> Reactivate ${esc(dup.name)} — same company coming back</label>
        <div style="margin-top:4px;color:#047857">Brings their old record back to active with the details below, and reuses their Lead Tracker sheet and Drive folder. Every setup step still runs. Untick only if this is a different company — then give it a different name.</div>
      </div>`
    : dup
    ? `<div style="margin:0 0 12px;padding:10px 12px;background:#fef3c7;border:1px solid #fcd34d;border-radius:8px;font-size:12px;color:#92400e">
        Possible duplicate: <strong>${esc(dup.name)}</strong> already exists.
        <label style="display:block;margin-top:6px"><input type="checkbox" id="won-dup-override"> Create anyway</label>
        ${norm(str(dup.name)) === norm(name) ? '<div style="margin-top:2px">Same name — to create a separate client, change the name above first (e.g. add the city). Names must be unique.</div>' : ''}
        <button onclick="wonModalLink(${jsArg(dup.name)})" style="margin-top:6px;padding:4px 10px;background:#f59e0b;color:#fff;border:none;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer">Link to existing instead</button>
      </div>`
    : '';
  const html = `<div id="won-overlay" style="position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.5);display:flex;justify-content:center;align-items:flex-start;padding:40px 20px;overflow-y:auto" onclick="if(event.target===this)wonModalDismiss()">
    <div style="background:#fff;border-radius:12px;max-width:560px;width:100%;box-shadow:0 20px 60px rgba(0,0,0,.25)" onclick="event.stopPropagation()">
      <div style="padding:18px 22px;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center">
        <h2 id="won-title" style="margin:0;font-size:17px;color:#1e293b">Close Won — Create Client</h2>
        <button onclick="wonModalDismiss()" style="background:none;border:none;font-size:22px;color:#94a3b8;cursor:pointer">&times;</button>
      </div>
      <div id="won-body" style="padding:20px 22px;max-height:72vh;overflow-y:auto">
        ${dupBanner}
        <div style="display:flex;gap:8px;margin-bottom:14px">
          <button id="won-type-retainer" onclick="wonModalToggleType('retainer')" style="flex:1;padding:9px;border:2px solid #4f46e5;background:#eef2ff;color:#4f46e5;border-radius:8px;font-weight:700;font-size:13px;cursor:pointer">Retainer</button>
          <button id="won-type-ppl" onclick="wonModalToggleType('per_lead')" style="flex:1;padding:9px;border:2px solid #cbd5e1;background:#fff;color:#64748b;border-radius:8px;font-weight:700;font-size:13px;cursor:pointer">PPL (per-meeting)</button>
        </div>
        <input type="hidden" id="won-billing" value="retainer">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div style="grid-column:1/3">${lbl('Client name')}${inp('won-name', name)}</div>
          <div>${lbl('Primary contact')}${inp('won-contact', str(deal.contact))}</div>
          <div>${lbl('Primary email')}${inp('won-email', str(deal.email))}</div>
          <div>${lbl('Phone')}${inp('won-phone', str(deal.phone || deal.mobilePhone))}</div>
          <div>${lbl('Website')}${inp('won-website', str(deal.website))}</div>
          <div>${lbl('Location')}${inp('won-location', str(deal.location))}</div>
          <div>${lbl('Timezone')}${inp('won-tz', tz)}</div>
          <div style="grid-column:1/3">${lbl('Address')}${inp('won-address', str(deal.address))}</div>
          <div style="grid-column:1/3">${lbl('Date closed')}
            <input type="date" id="won-closed" value="${getToday()}" max="${getToday()}" style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-top:3px">
            <div style="font-size:11px;color:#64748b;margin-top:3px">The day they said yes. Defaults to today — change it if you are logging this late, so the pipeline counts the close on the right day (Lars, 2026-09-18).</div>
          </div>
          <div style="grid-column:1/3">
            <label style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:#1e293b"><input type="checkbox" id="won-cold-calling" checked> Include cold calling</label>
            <div style="font-size:11px;color:#64748b;margin-top:3px">Buys a contact@ .info inbox for their cold-call follow-ups (Zapmail → SmartLead, warm-up on). Needs the website above — the new domain forwards there. On by default: every new client goes on the Cold Calling tab (Lars, 2026-12-08).</div>
          </div>
          <div style="grid-column:1/3">${lbl('Drive folder goes in')}
            <select id="won-niche" style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-top:3px">
              <option value="landscaping" selected>Clients › Landscaping</option>
              <option value="other">Clients › Other Clients</option>
            </select>
            <div style="font-size:11px;color:#64748b;margin-top:3px">The client's Drive folder is made here (an existing folder with their name is reused). Onboarding finds it; it never makes one.</div>
          </div>
        </div>
        <div id="won-billing-fields" style="margin-top:14px"></div>
      </div>
      <div id="won-footer" style="padding:14px 22px;border-top:1px solid #e2e8f0;display:flex;justify-content:flex-end;gap:8px">
        <button onclick="wonModalDismiss()" style="padding:8px 16px;background:#f1f5f9;color:#475569;border:none;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer">Cancel</button>
        <button id="won-submit" onclick="wonModalSubmit()" style="padding:8px 18px;background:#4f46e5;color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:700;cursor:pointer">Create Client</button>
      </div>
    </div>
  </div>`;
  document.body.insertAdjacentHTML('beforeend', html);
  renderBillingFields('retainer');
  if (returning) wonToggleReactivate();
}

// Reactivating keeps the old record's name (the unique key), so the name box is locked while ticked.
export function wonToggleReactivate() {
  const on = reactivating();
  const nameEl = document.getElementById('won-name');
  if (nameEl) {
    if (on) { nameEl.dataset.typed = nameEl.value; nameEl.value = str(_w.reactivate.name); }
    else if (nameEl.dataset.typed != null) nameEl.value = nameEl.dataset.typed;
    nameEl.readOnly = on;
    nameEl.style.background = on ? '#f1f5f9' : '';
  }
  const t = document.getElementById('won-title');
  if (t) t.textContent = on ? 'Close Won — Reactivate Client' : 'Close Won — Create Client';
  const b = document.getElementById('won-submit');
  if (b) b.textContent = on ? 'Reactivate Client' : 'Create Client';
}

function renderBillingFields(type) {
  const el = document.getElementById('won-billing-fields');
  if (!el) return;
  if (type === 'retainer') {
    el.innerHTML = `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div>${lbl('Amount per payment')}${inp('won-amount', '', 'e.g. 3000')}</div>
      <div>${lbl('Currency')}<select id="won-currency" style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-top:3px">${CURRENCIES.map((c) => `<option value="${c.toLowerCase()}">${c}</option>`).join('')}</select></div>
      <div>${lbl('Payment terms')}${sel('won-terms', PAYMENT_CADENCES)}</div>
      <div>${lbl('Initial term (blank = open-ended)')}<div style="display:flex;gap:6px">
        <input type="number" id="won-term-length" min="1" step="1" placeholder="e.g. 6" style="flex:1;min-width:0;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-top:3px">
        <select id="won-term-unit" style="flex:1;min-width:0;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-top:3px">${TERM_UNITS.map((u) => `<option value="${u}">${u}</option>`).join('')}</select>
      </div></div>
      <div style="grid-column:1/3">
        <label style="display:flex;align-items:center;gap:6px;font-size:11px;font-weight:600;color:#64748b"><input type="checkbox" id="won-launch-tbd" checked onchange="wonToggleLaunchTBD()"> Launch date TBD (set later in Settings)</label>
        <input type="date" id="won-launch" disabled onchange="wonUpdatePrepaidNote()" style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-top:3px;opacity:.5">
      </div>
      <div style="grid-column:1/3">
        <label style="display:flex;align-items:center;gap:6px;font-size:11px;font-weight:600;color:#64748b"><input type="checkbox" id="won-prepaid" onchange="wonTogglePrepaid()"> Prepaid — they already paid up front, don't invoice them yet</label>
        <div id="won-prepaid-row" style="display:none;margin-top:4px">
          <div style="display:flex;align-items:center;gap:8px">
            <input type="number" id="won-prepaid-months" value="3" min="1" step="1" oninput="wonUpdatePrepaidNote()" style="width:80px;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px">
            <span style="font-size:11px;color:#64748b">months paid up front, counted from the launch date</span>
          </div>
          <div id="won-prepaid-note" style="font-size:11px;color:#16a34a;margin-top:4px"></div>
        </div>
      </div>
    </div>`;
  } else {
    el.innerHTML = `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div>${lbl('Per-meeting cost')}<input id="won-cost" placeholder="e.g. 250" oninput="wonUpdateSetupNote()" style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-top:3px"></div>
      <div>${lbl('Payment terms')}<select id="won-terms-sel" style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-top:3px">${TERMS_PPL.map((t) => `<option>${t}</option>`).join('')}</select></div>
      <div style="grid-column:1/3">
        <label style="display:flex;align-items:center;gap:6px;font-size:11px;font-weight:600;color:#64748b"><input type="checkbox" id="won-setup-split" onchange="wonToggleSetupSplit()"> Setup fee split — part paid up front, the rest added to their first meetings</label>
        <div id="won-setup-row" style="display:none;margin-top:6px;padding:10px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px">
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
            ${[['won-setup-total', 'Total setup fee', '1957'], ['won-setup-deposit', 'Paid up front', '1000'], ['won-setup-spread', 'Spread over # meetings', '4']]
              .map(([id, t, v]) => `<div>${lbl(t)}<input type="number" id="${id}" value="${v}" min="0" step="any" oninput="wonUpdateSetupNote()" style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-top:3px"></div>`).join('')}
          </div>
          <div id="won-setup-note" style="font-size:11px;color:#0369a1;margin-top:6px"></div>
        </div>
      </div>
    </div>`;
  }
}

export function wonModalToggleType(type) {
  document.getElementById('won-billing').value = type;
  const r = document.getElementById('won-type-retainer');
  const p = document.getElementById('won-type-ppl');
  const on = 'border:2px solid #4f46e5;background:#eef2ff;color:#4f46e5;';
  const off = 'border:2px solid #cbd5e1;background:#fff;color:#64748b;';
  const base = 'flex:1;padding:9px;border-radius:8px;font-weight:700;font-size:13px;cursor:pointer;';
  r.style.cssText = base + (type === 'retainer' ? on : off);
  p.style.cssText = base + (type === 'per_lead' ? on : off);
  renderBillingFields(type);
}

export function wonToggleLaunchTBD() {
  const tbd = document.getElementById('won-launch-tbd')?.checked;
  const d = document.getElementById('won-launch');
  if (d) { d.disabled = !!tbd; d.style.opacity = tbd ? '.5' : '1'; if (tbd) d.value = ''; }
  wonUpdatePrepaidNote();
}

export function wonTogglePrepaid() {
  const row = document.getElementById('won-prepaid-row');
  if (row) row.style.display = document.getElementById('won-prepaid')?.checked ? 'block' : 'none';
  wonUpdatePrepaidNote();
}

// Says in plain English when billing will actually start.
export function wonUpdatePrepaidNote() {
  const note = document.getElementById('won-prepaid-note');
  if (!note) return;
  const on = document.getElementById('won-prepaid')?.checked;
  note.textContent = on ? prepaidNote(val('won-launch'), val('won-prepaid-months')) : '';
}

// Setup-fee split (PPL). Same four columns as Settings → Setup Fee Installments;
// create-stripe-invoice adds the per-meeting share to their first N meetings.
function readSetupSplit() {
  if (!document.getElementById('won-setup-split')?.checked) return null;
  const total = parseFloat(val('won-setup-total')) || 0;
  const deposit = parseFloat(val('won-setup-deposit')) || 0;
  const spread = parseInt(val('won-setup-spread'), 10) || 0;
  return { total, deposit, spread };
}

function setupSplitError(s) {
  if (!s) return '';
  if (!(s.total > 0)) return 'Enter the total setup fee';
  if (s.deposit < 0 || s.deposit >= s.total) return 'Paid up front must be less than the total';
  if (!(s.spread > 0)) return 'Enter how many meetings to spread it over';
  return '';
}

export function wonToggleSetupSplit() {
  const row = document.getElementById('won-setup-row');
  if (row) row.style.display = document.getElementById('won-setup-split')?.checked ? 'block' : 'none';
  wonUpdateSetupNote();
}

export function wonUpdateSetupNote() {
  const note = document.getElementById('won-setup-note');
  if (!note) return;
  const s = readSetupSplit();
  const err = setupSplitError(s);
  if (!s || err) { note.textContent = err; return; }
  const remaining = s.total - s.deposit;
  const perLead = Math.round(remaining / s.spread * 100) / 100;
  const cost = parseFloat(val('won-cost')) || 0;
  note.textContent = `$${remaining} on performance ÷ ${s.spread} = $${perLead} added to each of their first ${s.spread} meetings`
    + (cost ? ` ($${Math.round((cost + perLead) * 100) / 100} each).` : '.');
}

export function wonModalDismiss() {
  document.getElementById('won-overlay')?.remove();
  _w = null;
}

function buildFields() {
  const type = document.getElementById('won-billing').value;
  const contact = val('won-contact');
  const parts = contact.split(' ');
  // The close date: the client's activated date AND the date on the demo's Closed Won mark, so a close logged days
  // late lands on the day it happened (Light DMV closed 09-15, was logged 09-17 and read as a 09-17 close; 2026-09-18).
  const closedRaw = val('won-closed');
  const closedDate = /^\d{4}-\d{2}-\d{2}$/.test(closedRaw) && closedRaw <= getToday() ? closedRaw : getToday();
  const f = {
    name: val('won-name'),
    contactFirstName: parts[0] || '',
    contactLastName: parts.slice(1).join(' ') || '',
    notifyEmail: val('won-email'),
    notifyEmails: val('won-email'),
    clientPhone: val('won-phone'),
    notifyPhone: val('won-phone'),
    website: val('won-website'),
    location: val('won-location'),
    timeZone: val('won-tz'),
    address: val('won-address'),
    status: 'active',
    activatedDate: closedDate, // createClientRecord spreads every field into the clients insert — nothing else goes in here
    billingModel: type,
    coldCalling: !!document.getElementById('won-cold-calling')?.checked, // puts them on the Cold Calling tab
  };
  if (type === 'retainer') {
    f.monthlyRetainer = parseFloat(val('won-amount')) || null;
    f.retainerCurrency = document.getElementById('won-currency')?.value || 'usd';
    f.paymentTerms = val('won-terms') || 'Monthly';
    const termLength = parseInt(val('won-term-length'), 10);
    f.initialTermLength = termLength > 0 ? termLength : '';
    f.initialTermUnit = termLength > 0 ? val('won-term-unit') : '';
    const tbd = document.getElementById('won-launch-tbd')?.checked;
    const ld = document.getElementById('won-launch')?.value;
    f.launchDate = (!tbd && ld) ? ld : ''; // blank/TBD → stored as null
    // Prepaid: months already paid for, counted from the launch date. The invoice
    // creator stays quiet until the term ends. Blank → invoiced monthly.
    const months = parseInt(val('won-prepaid-months'), 10);
    const prepaid = !!document.getElementById('won-prepaid')?.checked && months > 0;
    f.prepaidMonths = prepaid ? months : '';
    f.agreementType = prepaid ? 'prepaid' : 'multi_month';
  } else {
    f.leadCost = val('won-cost') || '';
    f.paymentTerms = document.getElementById('won-terms-sel')?.value || 'Net 7';
    const s = readSetupSplit();
    if (s && !setupSplitError(s)) {
      f.setupFeeTotal = s.total;
      f.setupFeeDeposit = s.deposit;
      f.setupFeeSpreadCount = s.spread;
      f.setupFeeLeadsBilled = 0;
    }
  }
  if (_w) _w.niche = document.getElementById('won-niche')?.value || 'landscaping'; // Drive folder parent, not a clients column
  if (_w?.useReactivate) f.name = str(_w.reactivate.name); // the old row's name is the unique key — never renamed here
  if (_w) _w.closedDate = closedDate; // for the Closed Won mark (runSteps), kept off `f` so it never reaches the clients row
  return f;
}

// The client record is the commit point: once it exists this company IS a
// client, so the card comes out of the pipeline immediately — second in the
// list, not last. Everything after it is setup work that can fail and be
// finished later from Settings; before, a failed sheet or portal left the deal
// sitting in Acquisition forever, and re-dragging it hit the duplicate block
// against the client the first attempt had already made.
const STEPS = ['Create client record', 'Remove deal from pipeline', 'Create Lead Tracker sheet', 'Create client Drive folder', 'Create SmartLead tags'];
const STEP_PORTAL = 'Create SmartLead client portal';
const STEP_COLD_INBOX = 'Order cold-calling inbox (contact@ .info)';
// PPL clients don't get a Smartlead portal — we work their leads, they don't log in.
const STEP_REACTIVATE = 'Reactivate client record';
const stepsFor = (f) => [...(_w?.useReactivate ? [STEP_REACTIVATE, ...STEPS.slice(1)] : STEPS),
  ...(f.billingModel === 'retainer' ? [STEP_PORTAL] : []),
  ...(f.coldCalling ? [STEP_COLD_INBOX] : [])];

// Which step to resume from — the first one that hasn't completed. Every step is
// idempotent, so re-running the failed one is always safe.
const nextStep = () => !_w.clientId ? 0 : !_w.archived ? 1 : !_w.sheetId ? 2 : !_w.folderId ? 3 : !_w.tagsDone ? 4
  : (_w.steps.includes(STEP_PORTAL) && !_w.portal) ? _w.steps.indexOf(STEP_PORTAL)
  : _w.steps.indexOf(STEP_COLD_INBOX);

function setFooterProgress(activeIdx, failedIdx) {
  const f = document.getElementById('won-footer');
  if (!f) return;
  const rows = (_w?.steps || STEPS).map((s, i) => {
    let icon = '○';
    let col = '#94a3b8';
    if (i < activeIdx) { icon = '✓'; col = '#16a34a'; }
    else if (i === failedIdx) { icon = '✗'; col = '#dc2626'; }
    else if (i === activeIdx && failedIdx == null) { icon = '⏳'; col = '#4f46e5'; }
    return `<div style="font-size:12px;color:${col}">${icon} ${s}</div>`;
  }).join('');
  const btns = failedIdx != null
    ? `<button onclick="wonModalDismiss()" style="padding:8px 16px;background:#f1f5f9;color:#475569;border:none;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer">Cancel</button>
       <button onclick="wonModalRetry()" style="padding:8px 18px;background:#4f46e5;color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:700;cursor:pointer">Retry</button>`
    : '<span style="font-size:12px;color:#64748b">Working…</span>';
  f.style.cssText = 'padding:14px 22px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center';
  f.innerHTML = `<div style="display:flex;flex-direction:column;gap:3px">${rows}</div><div style="display:flex;gap:8px">${btns}</div>`;
}

export async function wonModalSubmit() {
  _w.useReactivate = reactivating(); // fixed for this run, so Retry resumes the same way
  const f = buildFields();
  if (!f.name) { showToast('Client name is required', 'error'); return; }
  const setupErr = f.billingModel === 'per_lead' ? setupSplitError(readSetupSplit()) : '';
  if (setupErr) { showToast('Setup fee split: ' + setupErr, 'error'); return; }
  if (!_w.useReactivate) {
    // The insert would only fail on clients_name_key — say why up front instead of a red step 1.
    if (nameTaken(f.name)) {
      showToast(`A client named "${f.name}" already exists — ${_w.reactivate ? 'tick Reactivate' : 'change the name'} instead`, 'error');
      return;
    }
    const dup = findDuplicate(f.name);
    if (dup && !_w.reactivate && !document.getElementById('won-dup-override')?.checked) {
      showToast('Duplicate client — check "Create anyway" or Link to existing', 'warning');
      return;
    }
  }
  const sub = document.getElementById('won-reactivate');
  if (sub) sub.disabled = true;
  await runSteps(f, 0);
}

// Retry resumes from the first not-yet-completed step (idempotent).
export async function wonModalRetry() {
  await runSteps(buildFields(), nextStep());
}

// The bi-weekly check-in series: booked on Aidan's calendar after the Monday block with only Aidan + Lars on it, so
// the client hears nothing; moved and given their emails on the onboarding call. Never blocks onboarding.
async function bookCheckinPlaceholder(clientId) {
  try {
    const r = await invokeEdgeFunction('checkin-placeholder', { clientId });
    if (!r?.ok) throw new Error(r?.error || 'no answer');
    if (!r.existing) showToast(`Check-in call held for ${new Date(r.start).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' })} PT — move it on the onboarding call`, 'success');
  } catch (e) {
    showToast('Check-in call not booked (' + (e?.message || e) + ') — add it to the calendar by hand', 'warning');
  }
}

async function runSteps(f, startIdx) {
  _w.steps = stepsFor(f);
  try {
    setFooterProgress(startIdx, null);
    if (startIdx <= 0) {
      const c = _w.useReactivate ? await reactivateClientRecord(_w.reactivate, f) : await createClientRecord(f);
      _w.clientId = c.id;
      _w.client = c; // kept so the portal step can mirror onto the live row
    }
    setFooterProgress(1, null);
    if (startIdx <= 1 && !_w.archived) {
      // Archives the deal to the `archive` table as Closed Won against this
      // client, then removes it from `deals` — that is what clears the card.
      // The overlay lives on document.body, so it survives the render() this
      // triggers and the remaining steps keep reporting into it.
      const { deleteDeal } = await import('./deals.js?v=20270101160000');
      await deleteDeal(_w.deal.id, 'Closed Won', f.name, { asOf: _w.closedDate || getToday(), deal: _w.deal });
      _w.archived = true;
    }
    setFooterProgress(2, null);
    if (startIdx <= 2) {
      // Retainer clients work their own SmartLead inbox, so their sheet gets the
      // inbox columns. A DB trigger sets has_inbox_mgmt for retainers when the
      // client record is created (step 0), and the edge function reads that value
      // via clientId — this argument is only the fallback.
      _w.sheetId = await ensureLeadTrackerSheet(_w.clientId, f.name, f.billingModel === 'retainer');
    }
    setFooterProgress(3, null);
    if (startIdx <= 3 && !_w.folderId) {
      // The client's Drive folder (client-folder-setup): reuses a folder already named like the
      // client, else makes one in the chosen niche folder, and stores clients.drive_folder_id.
      // The onboarding skill only finds it. Idempotent, so Retry is safe.
      const r = await invokeEdgeFunction('client-folder-setup', { clientId: _w.clientId, niche: _w.niche || 'landscaping' });
      if (!r?.folderId) throw new Error('Drive folder: ' + (r?.error || 'no folder returned'));
      _w.folderId = r.folderId;
      const c = state.clients.find(x => str(x.id) === str(_w.clientId));
      if (c) c.drive_folder_id = r.folderId;
    }
    setFooterProgress(4, null);
    if (startIdx <= 4 && !_w.tagsDone) {
      const r = await invokeEdgeFunction('create-smartlead-tags', { clientName: f.name });
      if (r?.error) throw new Error('SmartLead tags: ' + r.error);
      _w.tagsDone = true;
    }
    const iPortal = _w.steps.indexOf(STEP_PORTAL);
    if (iPortal >= 0) setFooterProgress(iPortal, null);
    if (iPortal >= 0 && startIdx <= iPortal && !_w.portal) {
      // Their own Smartlead login, so they can read and reply to their leads.
      // Idempotent server-side, so a Retry re-attaches rather than duplicating —
      // which matters, because Smartlead has no way to delete a client portal.
      // Pass the live clients row where we have it, so the id and password land
      // on it and Settings shows them without waiting for the next sync.
      const row = _w.client || state.clients.find(c => str(c.id) === str(_w.clientId))
        || { id: _w.clientId, name: f.name, notifyEmail: f.notifyEmail };
      _w.portal = await createSmartleadPortal(row);
    }
    const iCold = _w.steps.indexOf(STEP_COLD_INBOX);
    if (iCold >= 0) setFooterProgress(iCold, null);
    if (iCold >= 0 && startIdx <= iCold && !_w.coldInbox) {
      // Spends (~$4 domain + $3/mo mailbox); the tick is the approval. Only the
      // purchase happens here — email-infra finishes the mailbox on its own.
      const row = _w.client || state.clients.find(c => str(c.id) === str(_w.clientId))
        || { id: _w.clientId, name: f.name };
      if (!str(row.website)) row.website = f.website;
      _w.coldInbox = await createColdCallInbox(row);
    }
    setFooterProgress(_w.steps.length, null);
    await bookCheckinPlaceholder(_w.clientId);
    const clientName = f.name;
    const verb = _w.useReactivate ? 'reactivated' : 'created';
    const portal = _w.portal;
    const coldInbox = _w.coldInbox;
    wonModalDismiss();
    if (coldInbox?.email) showToast(`Cold-calling inbox ${coldInbox.email} ordered — live in ~1–3h, then warming up`, 'success');
    // Shown to whoever closed the deal so they can pass it on straight away.
    // This is a transient display only — the password is never written to the
    // clients row, which is readable with this repo's public anon key. Slack is
    // the durable copy.
    if (portal?.password) showPortalCredentials(clientName, portal);
    else showToast(`Client "${clientName}" ${verb} and deal won`, 'success');
  } catch (e) {
    const failedIdx = nextStep();
    setFooterProgress(failedIdx, failedIdx);
    // Past the archive step the deal is already out of the pipeline, so closing
    // the modal strands nothing — Settings → the client card has a button for
    // each remaining piece.
    const tail = _w.archived ? ' — deal is already out of the pipeline; Retry, or finish it from Settings.'
      : e?.result === 'archived_differently' ? '. The client is saved, but the Renewal card and the Won mark are NOT written yet. Keep this window open, set the deal to Closed Won in the Archive tab (in another browser tab), then press Retry.'
      : '';
    showToast('Step failed: ' + (e?.message || e) + tail, 'error');
  }
}

// Body-level so it survives the render() that deleteDeal triggers.
function showPortalCredentials(clientName, portal) {
  const html = `<div id="won-portal-overlay" style="position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.5);display:flex;justify-content:center;align-items:center;padding:20px" onclick="if(event.target===this)wonPortalDismiss()">
    <div style="background:#fff;border-radius:12px;max-width:460px;width:100%;box-shadow:0 20px 60px rgba(0,0,0,.25);padding:22px" onclick="event.stopPropagation()">
      <h2 style="margin:0 0 4px;font-size:16px;color:#1e293b">Smartlead portal created</h2>
      <div style="font-size:12px;color:#64748b;margin-bottom:14px">${esc(clientName)} can sign in at <strong>app.smartlead.ai/client-login</strong> (the plain app.smartlead.ai login is ours, not theirs — it drops them in an empty workspace). Every client portal uses this same password — it's also posted to Slack. It is never stored in the CRM.</div>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;font-size:13px">
        <div style="margin-bottom:6px"><span style="color:#64748b">Login</span><br><code id="won-portal-email" style="font-size:13px">${esc(portal.email)}</code></div>
        <div><span style="color:#64748b">Password</span><br><code id="won-portal-pw" style="font-size:13px">${esc(portal.password)}</code></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px">
        <button onclick="wonPortalCopy()" style="padding:8px 16px;background:#f1f5f9;color:#475569;border:none;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer">Copy both</button>
        <button onclick="wonPortalDismiss()" style="padding:8px 18px;background:#4f46e5;color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:700;cursor:pointer">Done</button>
      </div>
    </div>
  </div>`;
  document.body.insertAdjacentHTML('beforeend', html);
}

export function wonPortalDismiss() {
  document.getElementById('won-portal-overlay')?.remove();
}

export function wonPortalCopy() {
  const email = document.getElementById('won-portal-email')?.textContent || '';
  const pw = document.getElementById('won-portal-pw')?.textContent || '';
  navigator.clipboard.writeText(`Smartlead login: ${email}\nPassword: ${pw}\nSign in at https://app.smartlead.ai/client-login`)
    .then(() => showToast('Login copied', 'success'))
    .catch(() => showToast('Could not copy — select the text instead', 'warning'));
}

export async function wonModalLink(existingName) {
  const deal = _w.deal, dealId = deal.id;
  wonModalDismiss();
  const { deleteDeal } = await import('./deals.js?v=20270101160000');
  // Say "linked" only once the deal really is archived as Won; deleteDeal puts the card back and says why otherwise.
  try { await deleteDeal(dealId, 'Closed Won', existingName, { deal }); }
  catch (e) { return; }
  showToast(`Deal linked to existing client "${existingName}"`, 'success');
}

window.wonModalSubmit = wonModalSubmit;
window.wonModalDismiss = wonModalDismiss;
window.wonModalRetry = wonModalRetry;
window.wonModalToggleType = wonModalToggleType;
window.wonToggleLaunchTBD = wonToggleLaunchTBD;
window.wonTogglePrepaid = wonTogglePrepaid;
window.wonUpdatePrepaidNote = wonUpdatePrepaidNote;
window.wonModalLink = wonModalLink;
window.wonToggleReactivate = wonToggleReactivate;
window.wonToggleSetupSplit = wonToggleSetupSplit;
window.wonUpdateSetupNote = wonUpdateSetupNote;
window.wonPortalDismiss = wonPortalDismiss;
window.wonPortalCopy = wonPortalCopy;
