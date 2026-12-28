// ═══════════════════════════════════════════════════════════
// LEAD TRACKER — Editable grid view for lead billing & status
// ═══════════════════════════════════════════════════════════
import { state, store, pendingWrites } from './app.js?v=20261231100400';
import { sbGetTrackerEntries, sbUpdateTrackerEntry, sbCreateTrackerEntry, sbDeleteTrackerEntry, invokeEdgeFunction, camelToSnake, normalizeRow, showToast } from './api.js?v=20261231100400';
import { isAdmin, isStaff } from './auth.js?v=20261231100400';
import { esc, jsArg, svgIcon, str } from './utils.js?v=20261231100400';
import { render } from './render.js?v=20261231100400';
import { leadCardId, leadCardIcon, matchLeadCards } from './lead-card.js?v=20261231100400';
import { dealChannel } from './acquisition-channel.js?v=20261231100400';
import { renderDisputeButton, renderDisputeModal, isOpenDispute } from './lead-dispute.js?v=20261231100400';
import { setterRates, isColdCallLead, leadPayout } from './lead-payout.js?v=20261231100400';
import { proratedBase } from './sdr-pay.js?v=20261231100400';
import { setterOf, setterInfo, setterCellHtml, setterFilterHtml, setterPickerHtml } from './lead-setter.js?v=20261231100400';
import { loadPayPlans, payPlansState, planFor, onPayPlansReset } from './pay-plans.js?v=20261231100400';

// ─── Column Definitions ───
// The billing "Month" ('July/26') is deliberately not a column — the sheet shows
// the exact date instead. It stays editable in bulk-edit (see BULK_EDIT_COLUMNS)
// so invoicing can still be corrected.
const COLUMNS = [
  { key: 'clientName',      label: 'Client',         editable: true,      adminOnly: false },
  { key: 'leadName',        label: 'Lead Name',      editable: true,      adminOnly: false },
  { key: 'leadSource',      label: 'Source',          editable: false,     adminOnly: false },
  { key: 'setter',          label: 'Setter',          editable: false,     adminOnly: false, staffOnly: true },
  { key: 'leadEmail',       label: 'Email',           editable: true,      adminOnly: false },
  { key: 'dateAdded',       label: 'Booked',          editable: true,      adminOnly: false },
  { key: 'apptDate',        label: 'Appt Date',       editable: true,      adminOnly: false },
  { key: 'apptTime',        label: 'Appt Time',       editable: true,      adminOnly: false },
  { key: 'leadCost',        label: 'Lead Cost',       editable: true,      adminOnly: true },
  { key: 'invoice',         label: 'Invoice',         editable: true,      adminOnly: true },
  { key: 'paidStatus',      label: 'Paid',            editable: false,     adminOnly: true },
  { key: 'datePaid',        label: 'Date Paid',       editable: true,      adminOnly: true },
  { key: 'notes',           label: 'Notes',           editable: true,      adminOnly: false },
  { key: 'paymentLink',     label: 'Payment Link',    editable: true,      adminOnly: true },
  { key: 'callbackStatus',  label: 'Callback',        editable: false,     adminOnly: false },
];

// Fields offered in the bulk-edit dropdown: every editable column, plus the
// billing month, which is no longer shown as a column.
const BULK_EDIT_COLUMNS = [
  ...COLUMNS.filter(c => c.editable),
  { key: 'setter', label: 'Setter (Ioannis / Marcell)' },
  { key: 'month', label: 'Billing Month (July/26)' },
];

function getVisibleColumns() {
  if (isAdmin()) return COLUMNS;
  return COLUMNS.filter(c => !c.adminOnly && (!c.staffOnly || isStaff()));
}

// Dates are stored as 'M/D/YY'; show them in full so "7/26" can't be read as a
// bare month/day.
const DATE_COLUMNS = new Set(['dateAdded', 'apptDate', 'datePaid']);
function fmtExactDate(mdy) {
  const parts = String(mdy || '').split('/');
  if (parts.length !== 3) return String(mdy || '');
  const m = parseInt(parts[0], 10);
  const d = parseInt(parts[1], 10);
  let y = parseInt(parts[2], 10);
  if (isNaN(m) || isNaN(d) || isNaN(y)) return String(mdy);
  if (y < 100) y += 2000;
  return `${m}/${d}/${y}`;
}

// ─── Load Tracker Data ───
let _trackerLoading = false;
export async function loadTrackerEntries() {
  if (state.trackerLoaded || _trackerLoading) return;
  _trackerLoading = true;
  try {
    const data = await sbGetTrackerEntries();
    state.trackerEntries = data.map(normalizeRow);
    state.trackerLoaded = true;
  } catch (e) {
    console.error('Failed to load tracker entries:', e);
    state.trackerLoaded = true; // prevent infinite retry loop
  } finally {
    _trackerLoading = false;
  }
}

// ─── Date parsing for M/D/YY format ───
function parseDateMDY(s) {
  if (!s) return 0;
  const parts = s.split('/');
  if (parts.length !== 3) return 0;
  const m = parseInt(parts[0], 10);
  const d = parseInt(parts[1], 10);
  let y = parseInt(parts[2], 10);
  if (y < 100) y += 2000; // handle 2-digit years (26 → 2026)
  return y * 10000 + m * 100 + d; // numeric sortable: 20260408
}

function isoToMDY(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${parseInt(m)}/${parseInt(d)}/${y.slice(-2)}`;
}

function mdyToISO(mdy) {
  if (!mdy) return '';
  const parts = mdy.split('/');
  if (parts.length !== 3) return '';
  let y = parseInt(parts[2], 10);
  if (y < 100) y += 2000;
  return `${y}-${String(parseInt(parts[0])).padStart(2,'0')}-${String(parseInt(parts[1])).padStart(2,'0')}`;
}

// ─── Filtering & Sorting ───
function getFilteredEntries() {
  let entries = [...state.trackerEntries];
  const f = state.trackerFilters;

  if (f.client) {
    entries = entries.filter(e => e.clientName === f.client);
  }
  if (f.setter) {
    entries = entries.filter(e => setterOf(e) === f.setter);
  }
  if (f.source) {
    entries = entries.filter(e => dealChannel(e) === f.source);
  }
  if (f.paidStatus === 'paid') {
    entries = entries.filter(e => str(e.paidStatus).toLowerCase() === 'paid');
  } else if (f.paidStatus === 'unpaid') {
    entries = entries.filter(e => str(e.paidStatus).toLowerCase() !== 'paid');
  }
  if (f.leadQuality === 'good') {
    entries = entries.filter(e => str(e.callbackStatus).toLowerCase() !== 'called back');
  } else if (f.leadQuality === 'callback') {
    entries = entries.filter(e => str(e.callbackStatus).toLowerCase() === 'called back');
  } else if (f.leadQuality === 'disputed') {
    entries = entries.filter(isOpenDispute);
  }
  // Which date the range applies to. 'appt' is the billing rule — a meeting
  // booked on 31 Aug for 4 Sep is a September lead — and falls back to the
  // booked date for the ~half of rows that have no appointment date.
  // 'booked' filters on the day the lead came in. Both are wanted, so both stay.
  const basisDate = (e) => f.dateBasis === 'booked'
    ? parseDateMDY(str(e.dateAdded))
    : (parseDateMDY(str(e.apptDate)) || parseDateMDY(str(e.dateAdded)));
  if (f.dateFrom) {
    const from = parseDateMDY(f.dateFrom);
    entries = entries.filter(e => basisDate(e) >= from);
  }
  if (f.dateTo) {
    const to = parseDateMDY(f.dateTo);
    entries = entries.filter(e => basisDate(e) <= to);
  }

  const { field, dir } = state.trackerSort;
  const isDateField = field === 'dateAdded' || field === 'apptDate' || field === 'datePaid';
  entries.sort((a, b) => {
    let cmp;
    if (isDateField) {
      cmp = parseDateMDY(str(a[field])) - parseDateMDY(str(b[field]));
    } else {
      const av = str(a[field]).toLowerCase();
      const bv = str(b[field]).toLowerCase();
      cmp = av < bv ? -1 : av > bv ? 1 : 0;
    }
    if (cmp === 0) {
      const ca = str(a.createdAt);
      const cb = str(b.createdAt);
      cmp = ca < cb ? -1 : ca > cb ? 1 : 0;
    }
    return dir === 'asc' ? cmp : -cmp;
  });

  return entries;
}

// ─── Save status flash ───
function flashSaveStatus(ok) {
  const el = document.getElementById('tracker-save-status');
  if (!el) return;
  el.textContent = ok ? '✓ Saved' : '✗ Failed';
  el.style.color = ok ? '#16a34a' : '#dc2626';
  el.style.opacity = '1';
  clearTimeout(el._timer);
  el._timer = setTimeout(() => { el.style.opacity = '0'; }, 1500);
}

// ─── Inline Edit Helpers ───
async function saveTrackerCell(entryId, field, value) {
  const entry = state.trackerEntries.find(e => e.id === entryId);
  if (!entry) return;
  const oldValue = entry[field];
  if (oldValue === value) { state.trackerEditingCell = null; render(); return; }

  entry[field] = value;
  state.trackerEditingCell = null;
  render();

  pendingWrites.value++;
  try {
    const snakeFields = camelToSnake({ [field]: value });
    await sbUpdateTrackerEntry(entryId, snakeFields);
    flashSaveStatus(true);
    invokeEdgeFunction('sync-lead-tracker', { action: 'sync-row', entryId }).catch(e => console.warn('Sheet sync failed:', e));
  } catch (e) {
    entry[field] = oldValue;
    render();
    flashSaveStatus(false);
    console.error('Tracker update failed:', e);
  } finally {
    pendingWrites.value--;
  }
}

function markPaid(entryId) {
  const today = new Date();
  const datePaid = `${today.getMonth() + 1}/${today.getDate()}/${String(today.getFullYear()).slice(-2)}`;
  const entry = state.trackerEntries.find(e => e.id === entryId);
  if (!entry) return;

  const newStatus = str(entry.paidStatus).toLowerCase() === 'paid' ? '' : 'Paid';
  const newDate = newStatus === 'Paid' ? datePaid : '';
  const before = { paidStatus: entry.paidStatus, datePaid: entry.datePaid };

  entry.paidStatus = newStatus;
  entry.datePaid = newDate;
  render();

  pendingWrites.value++;
  const snakeFields = camelToSnake({ paidStatus: newStatus, datePaid: newDate });
  sbUpdateTrackerEntry(entryId, snakeFields)
    .then(() => { flashSaveStatus(true); invokeEdgeFunction('sync-lead-tracker', { action: 'sync-row', entryId }).catch(() => {}); })
    .catch(e => { if (entry.paidStatus === newStatus) Object.assign(entry, before); render(); flashSaveStatus(false); console.error('Mark paid failed:', e); })
    .finally(() => { pendingWrites.value--; });
}

function toggleCallback(entryId) {
  const entry = state.trackerEntries.find(e => e.id === entryId);
  if (!entry) return;

  const newStatus = str(entry.callbackStatus).toLowerCase() === 'called back' ? '' : 'Called Back';
  const before = entry.callbackStatus;
  entry.callbackStatus = newStatus;
  render();

  pendingWrites.value++;
  const snakeFields = camelToSnake({ callbackStatus: newStatus });
  sbUpdateTrackerEntry(entryId, snakeFields)
    .then(() => { flashSaveStatus(true); invokeEdgeFunction('sync-lead-tracker', { action: 'sync-row', entryId }).catch(() => {}); })
    .catch(e => { if (entry.callbackStatus === newStatus) entry.callbackStatus = before; render(); flashSaveStatus(false); console.error('Toggle callback failed:', e); })
    .finally(() => { pendingWrites.value--; });
}

async function reconcileSheet() {
  const btn = document.getElementById('tracker-reconcile-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Reconciling...'; }
  try {
    // In place since 2026-11-13: fills A..L from the DB and adds missing deals; never deletes or moves a row.
    const r = await invokeEdgeFunction('sync-lead-tracker', { action: 'full-reconcile' });
    const extra = [r && r.duplicates && r.duplicates.length ? r.duplicates.length + ' duplicate deal(s)' : '',
      r && r.sheetOnly && r.sheetOnly.length ? r.sheetOnly.length + ' sheet-only row(s)' : ''].filter(Boolean).join(', ');
    showToast('Sheet reconciled: ' + ((r && r.inserted) || 0) + ' added, ' + ((r && r.updated) || 0) + ' updated' + (extra ? ' — left alone: ' + extra : ''), 'success');
    if (btn) { btn.textContent = 'Done!'; setTimeout(() => { btn.textContent = 'Reconcile Sheet'; btn.disabled = false; }, 2000); }
  } catch (e) {
    alert('Reconcile failed: ' + e.message);
    if (btn) { btn.textContent = 'Reconcile Sheet'; btn.disabled = false; }
  }
}

// ─── Render ───
// ─── Client color map ───
function getClientColorMap() {
  const map = {};
  for (const c of state.clients) {
    if (c.name && c.color) map[c.name] = c.color;
  }
  return map;
}

// ─── Setup-fee distribution (mirrors invoice.js getEffectiveCost) ───
// The setup fee (total − deposit) is spread as a per-lead surcharge across the
// first `spread` non-called-back leads per client, in date order. Returns a map
// entryId → { surcharge (cents), index (1-based), spread }. Admin-only (lead cost
// is admin-only), so callers gate on isAdmin().
export function computeSetupFeeMap() {
  const map = {};
  for (const c of state.clients) {
    const total = Number(c.setupFeeTotal || 0);
    const deposit = Number(c.setupFeeDeposit || 0);
    const spread = Number(c.setupFeeSpreadCount || 0);
    if (!(total > 0) || !(spread > 0)) continue;
    const perLead = Math.round((total - deposit) / spread * 100); // cents — matches invoice.js
    if (perLead <= 0) continue;
    const name = str(c.name);
    const clientEntries = state.trackerEntries
      .filter(e => str(e.clientName) === name && str(e.callbackStatus).toLowerCase() !== 'called back')
      .sort((a, b) => parseDateMDY(str(a.dateAdded)) - parseDateMDY(str(b.dateAdded)));
    for (let i = 0; i < clientEntries.length && i < spread; i++) {
      map[clientEntries[i].id] = { surcharge: perLead, index: i + 1, spread };
    }
  }
  return map;
}

function fmtMoneyCents(cents) {
  const d = cents / 100;
  return Number.isInteger(d) ? `$${d}` : `$${d.toFixed(2)}`;
}

// Inner HTML for an editable cell in its display (non-editing) state, folding the
// setup-fee surcharge into Lead Cost and a "setup i/N" badge into Notes.
function editableCellInner(colKey, val, fee) {
  if (DATE_COLUMNS.has(colKey)) {
    return val ? esc(fmtExactDate(val)) : '<span style="color:#d1d5db">—</span>';
  }
  if (fee && colKey === 'leadCost') {
    // Show the effective TOTAL (base + setup-fee surcharge). Editing still edits
    // the raw base value; this only enhances the display state.
    const baseCents = Math.round((parseFloat(String(val).replace(/[^0-9.]/g, '')) || 0) * 100);
    return `<span style="font-weight:600">${fmtMoneyCents(baseCents + fee.surcharge)}</span>`;
  }
  if (fee && colKey === 'notes') {
    const badge = `<span style="display:inline-block;background:#ede9fe;color:#7c3aed;font-size:9px;font-weight:700;padding:1px 5px;border-radius:4px;white-space:nowrap">setup ${fee.index}/${fee.spread} - ${fmtMoneyCents(fee.surcharge)}</span>`;
    return val ? `${esc(val)} ${badge}` : badge;
  }
  return val ? esc(val) : '<span style="color:#d1d5db">—</span>';
}

export function renderLeadTracker() {
  const cols = getVisibleColumns();
  const entries = getFilteredEntries();
  const feeMap = isAdmin() ? computeSetupFeeMap() : {};
  const clients = [...new Set(state.trackerEntries.map(e => e.clientName))].sort();
  const f = state.trackerFilters;
  // Source filter options: the channels that actually occur (Email, Cold Calling, ...), same label as the Source column.
  const sources = [...new Set(state.trackerEntries.map(dealChannel))].sort();
  const clientColors = getClientColorMap();

  let html = `<div class="tracker-container">`;

  const sel = state.trackerSelected;
  const selCount = sel.size;

  // Filter bar
  html += `<div class="tracker-filters">
    <select onchange="trackerFilterClient(this.value)" style="padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
      <option value="">All Clients</option>
      ${clients.map(c => `<option value="${esc(c)}" ${f.client === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
    </select>
    ${setterFilterHtml(f.setter)}
    <select onchange="trackerFilterSource(this.value)" style="padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
      <option value="">All Sources</option>
      ${sources.map(c => `<option value="${esc(c)}" ${f.source === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
    </select>
    <select onchange="trackerFilterPaid(this.value)" style="padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
      <option value="" ${!f.paidStatus ? 'selected' : ''}>All Status</option>
      <option value="paid" ${f.paidStatus === 'paid' ? 'selected' : ''}>Paid</option>
      <option value="unpaid" ${f.paidStatus === 'unpaid' ? 'selected' : ''}>Unpaid</option>
    </select>
    <select onchange="trackerFilterQuality(this.value)" style="padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
      <option value="" ${!f.leadQuality ? 'selected' : ''}>All Leads</option>
      <option value="good" ${f.leadQuality === 'good' ? 'selected' : ''}>Good Leads</option>
      <option value="callback" ${f.leadQuality === 'callback' ? 'selected' : ''}>Called Back</option>
      <option value="disputed" ${f.leadQuality === 'disputed' ? 'selected' : ''}>Open Disputes (${state.trackerEntries.filter(isOpenDispute).length})</option>
    </select>
    <span style="display:inline-flex;border:1px solid var(--border);border-radius:6px;overflow:hidden" title="Which date the From/To range (and Trends) measure">
      ${['appt','booked'].map(v => `<button type="button" onclick="trackerSetDateBasis('${v}')"
        style="padding:4px 9px;border:none;cursor:pointer;font-family:var(--font);font-size:11px;font-weight:600;
               background:${(f.dateBasis === 'booked' ? 'booked' : 'appt') === v ? '#4f46e5' : 'transparent'};
               color:${(f.dateBasis === 'booked' ? 'booked' : 'appt') === v ? '#fff' : 'var(--text-muted)'}">${v === 'appt' ? 'Appt date' : 'Booked date'}</button>`).join('')}
    </span>
    <span style="display:flex;align-items:center;gap:4px;font-size:12px;color:var(--text-muted)">
      <label>From</label>
      <input type="date" value="${mdyToISO(f.dateFrom)}" onchange="trackerFilterDateFrom(this.value)" style="padding:4px 6px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
      <label>To</label>
      <input type="date" value="${mdyToISO(f.dateTo)}" onchange="trackerFilterDateTo(this.value)" style="padding:4px 6px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
      ${(f.dateFrom || f.dateTo) ? '<button onclick="trackerClearDates()" style="background:none;border:none;color:#ef4444;cursor:pointer;font-size:14px;padding:0 4px" title="Clear dates">&times;</button>' : ''}
    </span>
    <span style="flex:1"></span>
    <span id="tracker-save-status" style="font-size:11px;font-weight:600;opacity:0;transition:opacity 0.3s"></span>
    <span style="font-size:12px;color:var(--text-muted)">${entries.length} PPM meetings booked</span>
    ${isAdmin() ? `<button class="btn btn-primary" style="font-size:11px;padding:4px 12px" onclick="openInvoiceModal()">Generate Invoice</button>` : ''}
    ${isAdmin() ? `<button class="btn btn-primary" style="font-size:11px;padding:4px 12px;background:#7c3aed" onclick="openPayoutReport()">Payout Report</button>` : ''}
    ${isStaff() ? `<button class="btn btn-ghost" style="font-size:11px;padding:4px 10px" onclick="trackerAddRow()">+ Add Row</button>` : ''}
    ${isAdmin() ? `<button id="tracker-reconcile-btn" class="btn btn-ghost" style="font-size:11px;padding:4px 10px" onclick="reconcileSheet()">Reconcile Sheet</button>` : ''}
  </div>`;

  // Bulk edit bar (shown when rows are selected)
  if (isAdmin() && selCount > 0) {
    const editableCols = BULK_EDIT_COLUMNS;
    html += `<div class="tracker-bulk-bar">
      <span style="font-weight:600;font-size:12px">${selCount} selected</span>
      <select id="tracker-bulk-field" style="padding:4px 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-family:var(--font)" onchange="trackerBulkFieldChange(this.value)">
        <option value="">Set field...</option>
        ${editableCols.map(c => `<option value="${c.key}" ${state.trackerBulkField === c.key ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
      </select>
      ${state.trackerBulkField ? `<input id="tracker-bulk-value" type="text" placeholder="New value" value="${esc(state.trackerBulkValue)}" oninput="trackerBulkValueChange(this.value)" style="padding:4px 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;width:140px;font-family:var(--font)">
      <button class="btn btn-primary" style="font-size:11px;padding:4px 12px" onclick="trackerBulkApply()">Apply</button>` : ''}
      <button class="btn btn-ghost" style="font-size:11px;padding:4px 8px" onclick="trackerBulkClear()">Clear Selection</button>
      <span style="flex:1"></span>
      <button class="btn btn-ghost" style="font-size:11px;padding:4px 8px;color:#dc2626;border-color:#fca5a5" onclick="trackerBulkDelete()">Delete Selected</button>
    </div>`;
  }

  // Table
  html += `<div class="tracker-table-wrap"><table class="tracker-table">`;

  // Rows from the old sheet ('migrated-N') or added by hand have no deal_id of their own: match them to a deal
  // by email + company so they can open a card too. Older rows keep the email in the name field.
  matchLeadCards(state.trackerEntries.map(e => {
    const email = str(e.leadEmail).includes('@') ? str(e.leadEmail) : str(e.leadName).includes('@') ? str(e.leadName) : '';
    return { id: e.id, dealId: e.dealId, email, company: str(e.leadName).includes('@') ? str(e.leadEmail) : str(e.leadName) };
  }));

  // Header
  const admin = isAdmin();
  html += `<thead><tr>`;
  if (admin) {
    const allChecked = entries.length > 0 && entries.every(e => sel.has(e.id));
    html += `<th style="width:30px;text-align:center"><input type="checkbox" ${allChecked ? 'checked' : ''} onchange="trackerSelectAll(this.checked)"></th>`;
  }
  for (const col of cols) {
    const isSorted = state.trackerSort.field === col.key;
    const arrow = isSorted ? (state.trackerSort.dir === 'asc' ? ' ↑' : ' ↓') : '';
    html += `<th onclick="trackerSort('${col.key}')" style="cursor:pointer;user-select:none">${esc(col.label)}${arrow}</th>`;
  }
  html += `<th style="width:150px">Actions</th></tr></thead>`;

  // Body
  html += `<tbody>`;
  for (const entry of entries) {
    const isCalledBack = str(entry.callbackStatus).toLowerCase() === 'called back';
    const rowClass = isCalledBack ? 'tracker-row-calledback' : '';
    const clientColor = clientColors[str(entry.clientName)] || '';
    const rowStyle = clientColor ? `border-left:4px solid ${clientColor}` : '';

    const costVal = parseFloat(str(entry.leadCost).replace(/[^0-9.]/g, '')) || 0;
    const isZeroCost = !isCalledBack && costVal === 0;
    const zeroCostStyle = isZeroCost ? 'background:#fef2f2;' : '';
    html += `<tr class="${rowClass}" style="${rowStyle};${zeroCostStyle}">`;
    if (admin) {
      html += `<td style="text-align:center"><input type="checkbox" ${sel.has(entry.id) ? 'checked' : ''} onchange="trackerToggleSelect('${entry.id}')"></td>`;
    }
    for (const col of cols) {
      if (col.key === 'setter') { html += setterCellHtml(entry, isCalledBack); continue; }
      const val = col.key === 'leadSource' ? dealChannel(entry) : str(entry[col.key]);
      const isEditing = state.trackerEditingCell && state.trackerEditingCell.id === entry.id && state.trackerEditingCell.field === col.key;
      // Color the client name cell with client color
      // Lead Name is click-to-edit, so the card opens from a small icon in front of it (lead-card.js).
      const cardIcon = col.key === 'leadName' ? leadCardIcon(leadCardId(entry)) : '';
      const cellColorStyle = (col.key === 'clientName' && clientColor) ? `color:${clientColor};font-weight:600;` : (col.key === 'leadCost' && isZeroCost) ? 'color:#dc2626;font-weight:700;' : '';

      if (col.editable && isEditing) {
        html += `<td style="position:relative"><input class="tracker-cell-input" type="text" value="${esc(val)}"
          onblur="trackerSaveCell('${entry.id}','${col.key}',this.value)"
          onkeydown="if(event.key==='Enter'){this.blur();} if(event.key==='d'&&(event.ctrlKey||event.metaKey)){event.preventDefault();trackerFillDown('${entry.id}','${col.key}',this.value);}"
          autofocus><button class="tracker-fill-btn" onmousedown="event.preventDefault();trackerFillDown('${entry.id}','${col.key}',document.querySelector('.tracker-cell-input').value)" title="Fill down (Cmd+D)">↓</button></td>`;
      } else if (col.editable && !isCalledBack) {
        html += `<td class="tracker-cell-editable" style="${cellColorStyle}" onclick="trackerEditCell('${entry.id}','${col.key}')">${cardIcon}${editableCellInner(col.key, val, feeMap[entry.id])}</td>`;
      } else if (isCalledBack) {
        html += `<td>${cardIcon}<s style="color:#ef4444">${esc(DATE_COLUMNS.has(col.key) ? fmtExactDate(val) : val)}</s></td>`;
      } else if (col.key === 'leadEmail' && val) {
        html += `<td><a href="mailto:${esc(val)}" style="color:var(--purple);text-decoration:none;font-size:12px">${esc(val)}</a></td>`;
      } else {
        html += `<td style="${cellColorStyle}">${cardIcon}${esc(val)}</td>`;
      }
    }

    // Actions column
    const isPaid = str(entry.paidStatus).toLowerCase() === 'paid';
    const isCalledBackStatus = str(entry.callbackStatus).toLowerCase() === 'called back';
    html += `<td class="tracker-actions">`;
    if (isAdmin()) {
      html += `<button class="tracker-action-btn ${isPaid ? 'active' : ''}" onclick="trackerMarkPaid('${entry.id}')" title="${isPaid ? 'Unmark paid' : 'Mark as Paid'}">${isPaid ? '✓ Paid' : '$ Pay'}</button>`;
      if (str(entry.stripeInvoiceId) && str(entry.paidStatus).toLowerCase() !== 'paid') {
        html += `<button class="tracker-action-btn" onclick="trackerSendInvoiceEmail(${jsArg(entry.stripeInvoiceId)},${jsArg(entry.clientName)})" title="Send invoice email">✉ Email</button>`;
      }
    }
    html += `<button class="tracker-action-btn ${isCalledBackStatus ? 'active' : ''}" onclick="trackerToggleCallback('${entry.id}')" title="${isCalledBackStatus ? 'Undo callback' : 'Flag as Bad Lead (not charged)'}">${isCalledBackStatus ? '↩ Undo' : '🚫 CB'}</button>`;
    html += renderDisputeButton(entry);
    html += `</td></tr>`;
  }

  // ─── Total row: sum of EFFECTIVE billable lead cost for the current (filtered)
  // view, incl. setup-fee surcharges, excluding called-back (not charged). Admin
  // only, since lead cost is admin-only. Lets you filter by date/client and see
  // total revenue for that slice.
  if (admin) {
    let totalCents = 0, billableCount = 0;
    for (const entry of entries) {
      if (str(entry.callbackStatus).toLowerCase() === 'called back') continue;
      const baseCents = Math.round((parseFloat(str(entry.leadCost).replace(/[^0-9.]/g, '')) || 0) * 100);
      const fee = feeMap[entry.id];
      totalCents += baseCents + (fee ? fee.surcharge : 0);
      billableCount++;
    }
    html += `<tr style="border-top:2px solid var(--border);background:#f9fafb">`;
    html += `<td></td>`; // checkbox column
    for (const col of cols) {
      if (col.key === 'clientName') html += `<td style="font-weight:700;color:var(--text-secondary)">Total · ${billableCount} lead${billableCount !== 1 ? 's' : ''}</td>`;
      else if (col.key === 'leadCost') html += `<td style="font-weight:800;color:#059669;font-size:13px">${fmtMoneyCents(totalCents)}</td>`;
      else html += `<td></td>`;
    }
    html += `<td></td>`; // actions column
    html += `</tr>`;
  }

  html += `</tbody></table></div></div>`;
  html += renderDisputeModal();

  return html;
}

// ─── Window Handlers ───
window.trackerFilterClient = (v) => { state.trackerFilters.client = v; render(); };
window.trackerFilterSetter = (v) => { state.trackerFilters.setter = v; render(); };
window.trackerFilterSource = (v) => { state.trackerFilters.source = v; render(); };
window.trackerFilterPaid = (v) => { state.trackerFilters.paidStatus = v; render(); };
window.trackerFilterQuality = (v) => { state.trackerFilters.leadQuality = v; render(); };
window.trackerFilterDateFrom = (v) => { state.trackerFilters.dateFrom = isoToMDY(v); render(); };
window.trackerFilterDateTo = (v) => { state.trackerFilters.dateTo = isoToMDY(v); render(); };
window.trackerClearDates = () => { state.trackerFilters.dateFrom = ''; state.trackerFilters.dateTo = ''; render(); };

// Which date every count in this tab is measured on. Shared by the Trends
// tab and the From/To range so the two can never disagree.
window.trackerSetDateBasis = (v) => {
  state.trackerFilters.dateBasis = v === 'booked' ? 'booked' : 'appt';
  render();
};
window.trackerSort = (field) => {
  if (state.trackerSort.field === field) {
    state.trackerSort.dir = state.trackerSort.dir === 'asc' ? 'desc' : 'asc';
  } else {
    state.trackerSort = { field, dir: 'asc' };
  }
  render();
};
window.trackerEditCell = (id, field) => { state.trackerEditingCell = { id, field }; render(); };
window.trackerSaveCell = (id, field, value) => saveTrackerCell(id, field, value);
window.trackerMarkPaid = (id) => markPaid(id);
window.trackerSendInvoiceEmail = async (invoiceId, clientName) => {
  const entries = state.trackerEntries.filter(e => str(e.stripeInvoiceId) === invoiceId);
  const month = str(entries[0]?.month) || '';

  state.invoiceModal = {
    step: 'finalizing',
    client: clientName,
    month,
    entries,
    excluded: new Set(),
    result: { invoiceId },
  };
  render();

  try {
    const finalized = await invokeEdgeFunction('finalize-stripe-invoice', { invoiceId });
    state.invoiceModal.finalized = finalized;
    state.invoiceModal.step = 'emailPreview';
    render();
  } catch (e) {
    alert('Failed to load invoice: ' + e.message);
    state.invoiceModal = null;
    render();
  }
};
window.trackerToggleCallback = (id) => toggleCallback(id);
window.trackerAddRow = async () => {
  const today = new Date();
  const dateAdded = `${today.getMonth()+1}/${today.getDate()}/${String(today.getFullYear()).slice(-2)}`;
  const fields = { dealId: '', clientName: '', month: '', leadName: '', leadEmail: '', dateAdded, apptDate: '', apptTime: '', leadCost: '', invoice: '', paidStatus: '', datePaid: '', notes: '', paymentLink: '', callbackStatus: '' };
  pendingWrites.value++;
  try {
    const snakeFields = camelToSnake(fields);
    const created = await sbCreateTrackerEntry(snakeFields);
    if (created) {
      state.trackerEntries.push(normalizeRow(created));
      render();
    }
  } catch (e) {
    console.error('Failed to add tracker row:', e);
    alert('Failed to add row: ' + e.message);
  } finally {
    pendingWrites.value--;
  }
};
window.reconcileSheet = reconcileSheet;
window.trackerToggleSelect = (id) => {
  if (state.trackerSelected.has(id)) state.trackerSelected.delete(id);
  else state.trackerSelected.add(id);
  render();
};
window.trackerSelectAll = (checked) => {
  const entries = getFilteredEntries();
  if (checked) entries.forEach(e => state.trackerSelected.add(e.id));
  else state.trackerSelected.clear();
  render();
};
window.trackerBulkFieldChange = (field) => { state.trackerBulkField = field; state.trackerBulkValue = ''; render(); };
window.trackerBulkValueChange = (val) => { state.trackerBulkValue = val; };
window.trackerBulkClear = () => { state.trackerSelected.clear(); state.trackerBulkField = ''; state.trackerBulkValue = ''; render(); };
window.trackerBulkApply = async () => {
  const field = state.trackerBulkField;
  const value = state.trackerBulkValue;
  if (!field) return;

  const ids = [...state.trackerSelected];
  if (!ids.length) return;
  if (!confirm(`Set "${field}" to "${value}" for ${ids.length} entries?`)) return;

  // Update local state immediately
  const before = new Map(); // what each row held, to put back the ones that do not save
  for (const id of ids) {
    const entry = state.trackerEntries.find(e => e.id === id);
    if (entry) { before.set(id, entry[field]); entry[field] = value; }
  }
  state.trackerSelected.clear();
  state.trackerBulkField = '';
  state.trackerBulkValue = '';
  render();

  // Save to DB
  pendingWrites.value++;
  try {
    const snakeFields = camelToSnake({ [field]: value });
    const results = await Promise.allSettled(ids.map(id => sbUpdateTrackerEntry(id, snakeFields)));
    results.forEach((r, i) => {
      if (r.status !== 'rejected') return;
      const entry = state.trackerEntries.find(e => e.id === ids[i]);
      if (entry && before.has(ids[i]) && entry[field] === value) entry[field] = before.get(ids[i]);
    });
    const ok = results.every(r => r.status === 'fulfilled');
    if (!ok) render();
    flashSaveStatus(ok);
  } finally {
    pendingWrites.value--;
  }
};
window.trackerBulkDelete = async () => {
  const ids = [...state.trackerSelected];
  if (!ids.length) return;
  if (!confirm(`Delete ${ids.length} entries? This cannot be undone.`)) return;

  const removed = state.trackerEntries.filter(e => state.trackerSelected.has(e.id));
  state.trackerEntries = state.trackerEntries.filter(e => !state.trackerSelected.has(e.id));
  state.trackerSelected.clear();
  state.trackerBulkField = '';
  state.trackerBulkValue = '';
  render();

  pendingWrites.value++;
  try {
    const results = await Promise.allSettled(ids.map(id => sbDeleteTrackerEntry(id)));
    const kept = new Set(ids.filter((_, i) => results[i].status === 'rejected'));
    if (kept.size) { state.trackerEntries = state.trackerEntries.concat(removed.filter(e => kept.has(e.id))); render(); }
    flashSaveStatus(!kept.size);
  } finally {
    pendingWrites.value--;
  }
};
window.trackerFillDown = async (fromId, field, value) => {
  const entries = getFilteredEntries();
  const fromIdx = entries.findIndex(e => e.id === fromId);
  if (fromIdx < 0) return;

  // Fill from current row down to end of visible list
  const toFill = entries.slice(fromIdx);
  if (toFill.length <= 1) return;
  if (!confirm(`Fill "${value}" down to ${toFill.length} rows for ${field}?`)) return;

  state.trackerEditingCell = null;
  const before = toFill.map(e => e[field]);
  for (const entry of toFill) entry[field] = value;
  render();

  pendingWrites.value++;
  try {
    const snakeFields = camelToSnake({ [field]: value });
    const results = await Promise.allSettled(toFill.map(e => sbUpdateTrackerEntry(e.id, snakeFields)));
    results.forEach((r, i) => { if (r.status === 'rejected' && toFill[i][field] === value) toFill[i][field] = before[i]; });
    const ok = results.every(r => r.status === 'fulfilled');
    if (!ok) render();
    flashSaveStatus(ok);
  } finally {
    pendingWrites.value--;
  }
};

// ─── Payout Report ───
// Per setter since 2026-11-10 (lead-setter.js): each report counts only that
// setter's leads, with their own base pay and PayPal address.
function payoutSetter() { return setterInfo(state._payoutSetter || 'Ioannis'); }

function parseMDY(s) {
  const parts = s.split('/');
  if (parts.length !== 3) return null;
  const m = parseInt(parts[0], 10);
  let y = parseInt(parts[2], 10);
  if (y < 100) y += 2000;
  return { m, y };
}

function getPayoutData(month, year) {
  const entries = state.trackerEntries.filter(e => {
    const appt = str(e.apptDate);
    const added = str(e.dateAdded);
    const parsed = (appt && appt.includes('/')) ? parseMDY(appt) : parseMDY(added);
    if (!parsed) return false;
    return parsed.m === month && parsed.y === year && setterOf(e) === payoutSetter().name;
  });

  const total = entries.length;
  const calledBack = entries.filter(e => str(e.callbackStatus).toLowerCase() === 'called back');
  const good = total - calledBack.length;
  const goodEntries = entries.filter(e => !calledBack.includes(e));
  const coldCall = goodEntries.filter(isColdCallLead).length;
  const setter = payoutSetter();
  const pays = goodEntries.map(e => leadPayout(e, setter, good));
  // No plan, or a lead with no rate on file: the money is unknown, never zero.
  const commission = !planFor(setter.name) || pays.includes(null) ? null : pays.reduce((sum, p) => sum + p, 0);

  const byClient = {};
  for (const e of entries) {
    const client = str(e.clientName) || 'Unknown';
    if (!byClient[client]) byClient[client] = { total: 0, calledBack: 0, good: 0 };
    byClient[client].total++;
    if (str(e.callbackStatus).toLowerCase() === 'called back') byClient[client].calledBack++;
    else byClient[client].good++;
  }

  const { amount, worked, total: monthDays } = proratedBase((setter.biweeklyBase ?? 0) * 2, `${year}-${String(month).padStart(2, '0')}`, setter.startDate, setter.endDate);
  const base = setter.biweeklyBase == null ? null : amount;
  const baseDays = worked < monthDays ? `, ${worked} of ${monthDays} business days` : '';
  return { total, calledBack: calledBack.length, good, coldCall, email: good - coldCall, commission, base, baseDays, grandTotal: commission == null ? null : Math.round((commission + (base ?? 0)) * 100) / 100, byClient };
}

const usd = (v) => (v == null ? '—' : '$' + v);
const times = (n, rate) => (rate == null ? null : n * rate);

function renderPayoutModal() {
  const overlay = document.getElementById('payout-overlay');
  if (!overlay) return;

  const now = new Date();
  const month = state._payoutMonth ?? now.getMonth() + 1;
  const year = state._payoutYear ?? now.getFullYear();
  const ready = payPlansState() === 'ready';
  const data = ready ? getPayoutData(month, year) : null;
  const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];

  const setter = payoutSetter();
  const rates = ready ? setterRates(setter, data.good) : null;
  const blocked = !ready ? '' : !planFor(setter.name) ? `No pay plan on file for ${esc(setter.name)}: ask an admin to add one.`
    : !setter.paypal ? `No PayPal address on file for ${esc(setter.name)}: pay outside the CRM, or ask an admin to add one.`
    : data.grandTotal == null ? `Pay rates for ${esc(setter.name)} are incomplete: ask an admin to add them.` : '';
  let h = `<div class="modal" style="width:520px;max-height:80vh" onclick="event.stopPropagation()">
    <div class="modal-header"><h3>Payout Report — ${esc(setter.name)}</h3><button class="modal-close" onclick="this.closest('.modal-overlay').remove()">×</button></div>
    <div class="modal-body" style="max-height:60vh;overflow-y:auto">
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:16px">
        ${setterPickerHtml(setter.name)}
        <select onchange="payoutSetMonth(+this.value)" style="padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font)">
          ${months.map((m, i) => `<option value="${i+1}" ${i+1===month?'selected':''}>${m}</option>`).join('')}
        </select>
        <select onchange="payoutSetYear(+this.value)" style="padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font)">
          ${[year-1, year, year+1].map(y => `<option value="${y}" ${y===year?'selected':''}>${y}</option>`).join('')}
        </select>
      </div>`;

  if (!ready) {
    h += payPlansState() === 'error'
      ? `<div style="font-size:12px;color:#dc2626">Couldn't load pay plans. Close and reopen this report to retry.</div></div></div>`
      : `<div style="font-size:12px;color:var(--text-muted)">Loading…</div></div></div>`;
    overlay.innerHTML = h;
    return;
  }

  h += `
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-bottom:20px">
        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:12px;text-align:center">
          <div style="font-size:22px;font-weight:700;color:#16a34a">${data.good}</div>
          <div style="font-size:11px;color:#4d7c0f">Good Leads</div>
        </div>
        <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:12px;text-align:center">
          <div style="font-size:22px;font-weight:700;color:#dc2626">${data.calledBack}</div>
          <div style="font-size:11px;color:#991b1b">Called Back</div>
        </div>
        <div style="background:#f5f3ff;border:1px solid #ddd6fe;border-radius:8px;padding:12px;text-align:center">
          <div style="font-size:22px;font-weight:700;color:#7c3aed">${data.total}</div>
          <div style="font-size:11px;color:#5b21b6">Total</div>
        </div>
      </div>

      <table style="width:100%;font-size:12px;border-collapse:collapse;margin-bottom:16px">
        <thead><tr style="border-bottom:1px solid var(--border)">
          <th style="text-align:left;padding:6px 8px">Client</th>
          <th style="text-align:center;padding:6px 8px">Total</th>
          <th style="text-align:center;padding:6px 8px;color:#dc2626">CB</th>
          <th style="text-align:center;padding:6px 8px;color:#16a34a">Good</th>
        </tr></thead>
        <tbody>${Object.entries(data.byClient).sort((a,b) => b[1].good - a[1].good).map(([client, d]) =>
          `<tr style="border-bottom:1px solid #f3f4f6"><td style="padding:6px 8px;font-weight:500">${esc(client)}</td><td style="text-align:center;padding:6px 8px">${d.total}</td><td style="text-align:center;padding:6px 8px;color:#dc2626">${d.calledBack || '—'}</td><td style="text-align:center;padding:6px 8px;color:#16a34a;font-weight:600">${d.good}</td></tr>`
        ).join('')}</tbody>
      </table>

      <div style="background:#f9fafb;border:1px solid var(--border);border-radius:8px;padding:16px">
        <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:13px">
          <span>Email leads × ${usd(rates.email)}</span><span>${data.email} × ${usd(rates.email)} = <b>${usd(times(data.email, rates.email))}</b></span>
        </div>
        <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:13px">
          <span>Cold call leads × ${usd(rates.coldCall)}</span><span>${data.coldCall} × ${usd(rates.coldCall)} = <b>${usd(times(data.coldCall, rates.coldCall))}</b></span>
        </div>
        <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:13px">
          <span>Base pay ${setter.biweeklyBase ? `($${setter.biweeklyBase} × 2${data.baseDays})` : setter.biweeklyBase === 0 ? '(none)' : '(none on file)'}</span><span><b>${usd(data.base)}</b></span>
        </div>
        <div style="display:flex;justify-content:space-between;padding-top:10px;border-top:2px solid var(--border);font-size:15px;font-weight:700">
          <span>Total Payout</span><span style="color:#7c3aed">${data.grandTotal == null ? '—' : '$' + data.grandTotal.toLocaleString()}</span>
        </div>
      </div>

      <div style="margin-top:16px;display:flex;gap:8px">
        <div style="flex:1">
          <label style="font-size:11px;color:var(--text-muted);display:block;margin-bottom:3px">Amount to send</label>
          <input id="payout-amount" type="number" step="0.01" value="${data.grandTotal ?? ''}" style="width:100%;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font)">
        </div>
        <div style="flex:1">
          <label style="font-size:11px;color:var(--text-muted);display:block;margin-bottom:3px">Note</label>
          <input id="payout-note" type="text" value="${months[month-1]} ${year} leads" placeholder="Payment note" style="width:100%;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font)">
        </div>
      </div>
      ${blocked
        ? `<div style="margin-top:8px;font-size:12px;color:var(--text-muted);text-align:center">${blocked}</div>`
        : `<button id="payout-send-btn" class="btn btn-primary" style="width:100%;margin-top:8px" onclick="payoutSendPayPal(${data.good}, ${month}, ${year})">Send via PayPal → ${esc(setter.paypal)}</button>`}

      <div style="margin-top:20px;border-top:1px solid var(--border);padding-top:16px">
        <h4 style="margin:0 0 10px;font-size:13px;color:var(--text-muted)">Payment History</h4>
        <div id="payout-history" style="font-size:12px;color:var(--text-muted)">Loading...</div>
      </div>
    </div>
  </div>`;

  overlay.innerHTML = h;
}

// Draws the report, loading pay plans first (again, if the last try failed).
function showPayout() {
  renderPayoutModal();
  if (payPlansState() === 'ready') return loadPayoutHistory();
  loadPayPlans().then(() => { renderPayoutModal(); loadPayoutHistory(); render(); });
}
onPayPlansReset(() => document.getElementById('payout-overlay')?.remove());

window.openPayoutReport = () => {
  const now = new Date();
  state._payoutMonth = now.getMonth() + 1;
  state._payoutYear = now.getFullYear();
  state._payoutSetter = state.trackerFilters.setter || 'Ioannis';
  const overlay = document.createElement('div');
  overlay.id = 'payout-overlay';
  overlay.className = 'modal-overlay';
  overlay.onclick = () => overlay.remove();
  document.body.appendChild(overlay);
  showPayout();
};
window.payoutSetMonth = (m) => { state._payoutMonth = m; showPayout(); };
window.payoutSetSetter = (n) => { state._payoutSetter = n; showPayout(); };
window.payoutSetYear = (y) => { state._payoutYear = y; showPayout(); };

async function loadPayoutHistory() {
  const el = document.getElementById('payout-history');
  if (!el) return;
  try {
    const resp = await invokeEdgeFunction('paypal-payout', { action: 'list' });
    // History is shared across setters; rows without a name predate Marcell and are Ioannis's.
    const who = payoutSetter().name;
    if (resp.ok && resp.payments) resp.payments = resp.payments.filter(p => (p.employee_name || 'Ioannis') === who);
    if (!resp.ok || !resp.payments?.length) { el.innerHTML = '<div style="color:var(--text-muted)">No payments recorded yet.</div>'; return; }
    el.innerHTML = `<table style="width:100%;border-collapse:collapse">
      <thead><tr style="border-bottom:1px solid var(--border)">
        <th style="text-align:left;padding:4px 6px">Date</th>
        <th style="text-align:left;padding:4px 6px">Amount</th>
        <th style="text-align:left;padding:4px 6px">Method</th>
        <th style="text-align:left;padding:4px 6px">Status</th>
        <th style="text-align:left;padding:4px 6px">Notes</th>
      </tr></thead>
      <tbody>${resp.payments.map(p => `<tr style="border-bottom:1px solid #f3f4f6">
        <td style="padding:4px 6px">${p.payment_date}</td>
        <td style="padding:4px 6px;font-weight:600">$${Number(p.total).toFixed(2)}</td>
        <td style="padding:4px 6px">${esc(p.payment_method)}</td>
        <td style="padding:4px 6px"><span style="padding:1px 6px;border-radius:4px;font-size:10px;font-weight:600;background:${p.status === 'Paid' ? '#dcfce7;color:#16a34a' : p.status === 'Sent' ? '#dbeafe;color:#2563eb' : '#fef3c7;color:#d97706'}">${esc(p.status)}</span></td>
        <td style="padding:4px 6px;color:var(--text-muted)">${esc(p.notes || '')}</td>
      </tr>`).join('')}</tbody>
    </table>`;
  } catch { el.innerHTML = '<div style="color:#dc2626">Failed to load history.</div>'; }
}

window.payoutSendPayPal = async (goodLeads, month, year) => {
  const btn = document.getElementById('payout-send-btn');
  const amount = parseFloat(document.getElementById('payout-amount')?.value || '0');
  const note = document.getElementById('payout-note')?.value || '';
  if (!amount || amount <= 0) { showToast('Enter a valid amount', 'error'); return; }

  const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const setter = payoutSetter();
  // Never send without a loaded plan, its rates and a payout address.
  if (payPlansState() !== 'ready' || !planFor(setter.name) || !setter.paypal || getPayoutData(month, year).grandTotal == null) return;
  if (!confirm(`Send $${amount.toFixed(2)} to ${setter.name} (${setter.paypal}) via PayPal?`)) return;

  btn.disabled = true;
  btn.textContent = 'Creating payment...';
  try {
    const createResp = await invokeEdgeFunction('paypal-payout', {
      action: 'create',
      employee_name: setter.name,
      base_amount: (setter.biweeklyBase ?? 0) * 2,
      booked_meetings: goodLeads,
      rate_per_meeting: setterRates(setter, goodLeads).email,
      subtotal: amount,
      total: amount,
      payment_date: new Date().toISOString().split('T')[0],
      payment_method: 'AH paypal',
      notes: note || `${months[month-1]} ${year} leads`,
    });
    if (!createResp.ok) throw new Error(createResp.error || 'Failed to create record');

    btn.textContent = 'Sending via PayPal...';
    const sendResp = await invokeEdgeFunction('paypal-payout', {
      action: 'send',
      paymentId: createResp.payment.id,
      recipientEmail: setter.paypal,
      amount: amount.toFixed(2),
      note: note || `THT Payment - ${months[month-1]} ${year}`,
    });
    if (!sendResp.ok) throw new Error(sendResp.error || 'PayPal send failed');

    showToast(`$${amount.toFixed(2)} sent to ${setter.paypal}`, 'success');
    btn.textContent = 'Sent ✓';
    btn.style.background = '#059669';
    loadPayoutHistory();
  } catch (err) {
    showToast(`Payout failed: ${err.message}`, 'error');
    btn.disabled = false;
    btn.textContent = `Send via PayPal → ${setter.paypal}`;
  }
};
