// ═══════════════════════════════════════════════════════════
// INVOICE — Stripe invoice generation from Lead Tracker
// ═══════════════════════════════════════════════════════════
import { readStaff } from './staff.js?v=20270101205556';
import { clientRules } from './client-rules.js?v=20270101205556';
import { clientByName, clientOf, rowIsClients } from './client-identity.js?v=20270101205556';
import { state, pendingWrites } from './app.js?v=20270101205556';
import { invokeEdgeFunction } from './api.js?v=20270101205556';
import { esc, str, jsArg } from './utils.js?v=20270101205556';
import { render } from './render.js?v=20270101205556';
import { disputeNote } from './lead-dispute.js?v=20270101205556';
import { renderTimeline } from './invoice-timeline.js?v=20270101205556';
import { noPriceReason, unbillableIds, PRICE_LABEL } from './invoice-lines.js?v=20270101205556';

// ─── Month helpers ───
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

function getCurrentMonth() {
  const d = new Date();
  return `${MONTHS[d.getMonth()]}/${String(d.getFullYear()).slice(-2)}`;
}

// Billing runs at month end or in the first days of the next month, so early in
// a month the invoice being generated is for last month.
function getDefaultBillingMonth() {
  const d = new Date();
  if (d.getDate() >= 25) return getCurrentMonth();
  const last = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${MONTHS[last.getMonth()]}/${String(last.getFullYear()).slice(-2)}`;
}

function getAvailableMonths() {
  const months = new Set();
  for (const e of state.trackerEntries) {
    const bm = billingMonth(e);
    if (bm) months.add(bm);
  }
  return [...months].sort((a, b) => parseMonth(a) - parseMonth(b));
}

function parseMonth(m) {
  const parts = m.split('/');
  if (parts.length !== 2) return 0;
  const mi = MONTHS.indexOf(parts[0]);
  let y = parseInt(parts[1], 10);
  if (y < 100) y += 2000;
  return y * 100 + (mi >= 0 ? mi : 0);
}

function formatMonthDisplay(m) {
  const parts = m.split('/');
  if (parts.length !== 2) return m;
  let y = parseInt(parts[1], 10);
  if (y < 100) y += 2000;
  return `${parts[0]} ${y}`;
}

// ─── Billing month: appointment month if set, otherwise push month ───
function billingMonth(entry) {
  const appt = str(entry.apptDate || entry.appt_date).trim();
  if (appt) {
    const parts = appt.split('/');
    if (parts.length >= 2) {
      const mi = parseInt(parts[0], 10) - 1;
      let y = parseInt(parts.length >= 3 ? parts[2] : parts[1], 10);
      if (y < 100) y += 2000;
      if (mi >= 0 && mi < 12) return `${MONTHS[mi]}/${String(y).slice(-2)}`;
    }
  }
  return str(entry.month).trim();
}

// The client behind a name on this screen (also one renamed while the window is open).
const clientNamed = (name) => clientByName(state.clients, name);

// Whose row it is, is decided by the client's id on the row (client-identity.js); the name only for a row without one.
function isRowOf(name) {
  const client = clientNamed(name);
  return client ? (e) => rowIsClients(e, client, 'invoice') : (e) => str(e.clientName) === name;
}

// ─── Get billable entries for a client/month ───
function getBillableEntries(client, month) {
  const theirs = isRowOf(client);
  return state.trackerEntries.filter(e =>
    theirs(e) &&
    billingMonth(e) === month &&
    str(e.callbackStatus).toLowerCase() !== 'called back' &&
    !str(e.stripeInvoiceId)
  );
}

function getExistingInvoices(client, month) {
  const byInvoice = {};
  const theirs = isRowOf(client);
  for (const e of state.trackerEntries) {
    if (!theirs(e) || billingMonth(e) !== month || !str(e.stripeInvoiceId)) continue;
    const invId = str(e.stripeInvoiceId);
    if (!byInvoice[invId]) byInvoice[invId] = { invoiceId: invId, entries: [], paidStatus: '' };
    byInvoice[invId].entries.push(e);
    if (str(e.paidStatus)) byInvoice[invId].paidStatus = str(e.paidStatus);
  }
  return Object.values(byInvoice);
}

// Invoices created in Stripe whose email never went out. Lives in the tracker
// rows, so closing the modal or reloading the page can't lose the queue.
function getUnsentInvoices(month) {
  const byInvoice = {};
  for (const e of state.trackerEntries) {
    const invoiceId = str(e.stripeInvoiceId);
    if (!invoiceId || str(e.invoiceEmailedAt) || billingMonth(e) !== month) continue;
    if (str(e.paidStatus).toLowerCase() === 'paid') continue;
    if (!byInvoice[invoiceId]) byInvoice[invoiceId] = { invoiceId, clientName: str(e.clientName), entries: [] };
    byInvoice[invoiceId].entries.push(e);
  }
  return Object.values(byInvoice).sort((a, b) => a.clientName.localeCompare(b.clientName));
}

function markEmailed(invoiceId) {
  const now = new Date().toISOString();
  for (const e of state.trackerEntries) {
    if (str(e.stripeInvoiceId) === invoiceId) e.invoiceEmailedAt = now;
  }
}

// The server answers a repeat of an invoice email with "already sent" and sends nothing, unless the request says it
// is a deliberate resend. So every send of an already-emailed invoice says so.
function wasEmailed(invoiceId) {
  return state.trackerEntries.some(e => str(e.stripeInvoiceId) === invoiceId && !!str(e.invoiceEmailedAt));
}

function notSentAgain(clientName, result) {
  const to = result.sentTo ? ` to ${result.sentTo}` : '';
  alert(`Nothing new was sent. This invoice email for ${clientName} had already gone out${to}. Press Send again to send it a second time.`);
}

// "It may or may not have arrived" (an earlier attempt did not finish cleanly): only a person says send again.
async function sendInvoiceRequest(payload) {
  try {
    return await invokeEdgeFunction('send-email', payload);
  } catch (e) {
    if (e.body?.code !== 'send_unsure' || !confirm(`${e.message}\n\nSend it again?`)) throw e;
    return invokeEdgeFunction('send-email', { ...payload, retryUnsure: true });
  }
}

function isRetainerClient(clientName) {
  return billingModelOf(clientName) === 'retainer';
}

// Rows without a price start unticked and cannot be ticked: the server refuses them (invoice-lines.js).
function billingModelOf(clientName) {
  return str(clientNamed(clientName)?.billingModel);
}

function unbillable(clientName, entries) {
  return unbillableIds(entries, billingModelOf(clientName));
}

function priceCell(entry, clientName, cost, currency) {
  const why = noPriceReason(entry.leadCost, billingModelOf(clientName));
  if (!why) return formatDollars(cost, currency);
  return `<span style="font-size:11px;color:${why === 'free' ? 'var(--text-muted)' : '#dc2626'}">${PRICE_LABEL[why]}</span>`;
}

const invoiceClientId = (clientName) => clientNamed(clientName)?.id || '';

function getClientCurrency(clientName) {
  const client = clientNamed(clientName);
  return str(client?.retainerCurrency).toLowerCase() || 'usd';
}

// ─── Parse lead cost to cents ───
function parseCostCents(costStr) {
  const n = parseFloat(str(costStr).replace(/[^0-9.]/g, ''));
  return isNaN(n) ? 0 : Math.round(n * 100);
}

function formatDollars(cents, currency = 'usd') {
  return `${currency === 'cad' ? 'CA$' : '$'}${(cents / 100).toFixed(2)}`;
}

// A batch can mix currencies, which must never be added together.
function formatTotals(items) {
  const byCurrency = {};
  for (const { clientName, total } of items) {
    const currency = getClientCurrency(clientName);
    byCurrency[currency] = (byCurrency[currency] || 0) + total;
  }
  return Object.entries(byCurrency).map(([currency, cents]) => formatDollars(cents, currency)).join(' + ') || formatDollars(0);
}

function getClientPaymentTerms(clientName) {
  const client = clientNamed(clientName);
  return str(client?.paymentTerms) || 'Net 7';
}

// ─── Timeline stepper ───
const TIMELINE_STEPS = [
  { key: 'draft', label: 'Draft' },
  { key: 'finalized', label: 'Finalized' },
  { key: 'emailed', label: 'Emailed' },
];

function getTimelineState(step) {
  if (step === 'done' || step === 'sending') return { draft: 'done', finalized: 'pending', emailed: 'pending' };
  if (step === 'finalizing') return { draft: 'done', finalized: 'active', emailed: 'pending' };
  if (step === 'emailPreview' || step === 'emailSending') return { draft: 'done', finalized: 'done', emailed: 'active' };
  if (step === 'emailSent') return { draft: 'done', finalized: 'done', emailed: 'done' };
  return null;
}

// ─── Render the invoice modal ───
export function renderInvoiceModal() {
  const m = state.invoiceModal;
  if (!m) return '';

  // No click-outside-to-close: a stray click must not abandon a billing run.
  let html = `<div class="modal-overlay">
    <div class="invoice-modal">`;

  html += renderTimeline(TIMELINE_STEPS, getTimelineState(m.step));

  if (m.step === 'select') {
    html += renderSelectStep(m);
  } else if (m.step === 'preview') {
    html += renderPreviewStep(m);
  } else if (m.step === 'sending') {
    html += renderLoadingStep('Creating Invoice...', 'Creating draft in Stripe. This may take a moment.');
  } else if (m.step === 'done') {
    html += renderDoneStep(m);
  } else if (m.step === 'finalizing') {
    html += renderLoadingStep('Finalizing Invoice...', 'Finalizing in Stripe to generate payment link.');
  } else if (m.step === 'emailPreview') {
    html += renderEmailPreviewStep(m);
  } else if (m.step === 'emailSending') {
    html += renderLoadingStep('Sending Email...', 'Sending invoice email to client.');
  } else if (m.step === 'emailSent') {
    html += renderEmailSentStep(m);
  } else if (m.step === 'bulkSummary') {
    html += renderBulkSummaryStep(m);
  } else if (m.step === 'bulkLineItems') {
    html += renderBulkLineItemsStep(m);
  } else if (m.step === 'bulkConfirm') {
    html += renderBulkConfirmStep(m);
  } else if (m.step === 'bulkCreating') {
    html += renderLoadingStep(m.bulkResuming ? 'Loading Invoices...' : 'Creating Invoices...', `Processing ${(m.bulkProgress || 0) + 1} of ${m.bulkIncluded.length} — ${esc(m.bulkIncluded[m.bulkProgress || 0]?.clientName || '')}...`);
  } else if (m.step === 'bulkReview') {
    html += renderBulkReviewStep(m);
  } else if (m.step === 'bulkDone') {
    html += renderBulkDoneStep(m);
  }

  html += `</div></div>`;
  return html;
}

function renderSelectStep(m) {
  const clients = [...new Set(state.trackerEntries.map(e => str(e.clientName)))].filter(c => c && !isRetainerClient(c)).sort();
  const months = getAvailableMonths();
  const currentMonth = getCurrentMonth();

  return `
    <div class="invoice-header">
      <h3 style="margin:0;font-size:16px">Generate Invoice</h3>
      <button class="btn btn-ghost" onclick="closeInvoiceModal()" style="padding:4px 8px">✕</button>
    </div>
    <div class="invoice-body">
      <label style="display:block;margin-bottom:12px">
        <span style="font-size:12px;font-weight:600;color:var(--text-muted);display:block;margin-bottom:4px">Client</span>
        <select id="invoice-client" style="width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font)">
          <option value="">Select client...</option>
          ${clients.map(c => `<option value="${esc(c)}" ${m.client === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
      </label>
      <label style="display:block;margin-bottom:20px">
        <span style="font-size:12px;font-weight:600;color:var(--text-muted);display:block;margin-bottom:4px">Month</span>
        <select id="invoice-month" style="width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font)">
          ${months.map(mo => `<option value="${esc(mo)}" ${(m.month || currentMonth) === mo ? 'selected' : ''}>${esc(mo)}</option>`).join('')}
        </select>
      </label>
      <button class="btn btn-primary" style="width:100%" onclick="invoicePreview()">Next — Preview Line Items</button>
      <div style="text-align:center;margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
        <button class="btn btn-ghost" style="width:100%;font-weight:600" onclick="invoiceBulkStart()">⚡ Bill All Clients</button>
      </div>
    </div>`;
}

function renderExistingInvoiceCard(inv) {
  const status = inv.paidStatus.toLowerCase();
  const currency = getClientCurrency(str(inv.entries[0]?.clientName));
  const total = inv.entries.reduce((s, e) => s + parseCostCents(e.leadCost), 0);
  const emailed = inv.entries.some(e => str(e.invoiceEmailedAt));
  const statusColor = status === 'paid' ? '#059669' : status === 'sent' ? '#4f46e5' : '#d97706';
  const statusLabel = status === 'paid' ? 'Paid' : status === 'sent' ? (emailed ? 'Emailed' : 'Finalized, not emailed') : 'Draft';

  let leadList = inv.entries.map(e =>
    `<div style="display:flex;justify-content:space-between;padding:3px 0;font-size:12px">
      <span>${esc(str(e.leadName))}</span>
      <span style="color:var(--text-muted)">${formatDollars(parseCostCents(e.leadCost), currency)}</span>
    </div>`
  ).join('');

  let actions = '';
  if (status === 'draft') {
    actions = `<button class="btn btn-primary" style="width:100%;margin-top:8px" onclick="invoiceResumeFlow('${inv.invoiceId}','finalize')">Finalize & Send Email</button>`;
  } else if (status === 'sent') {
    actions = `<div style="display:flex;gap:8px;margin-top:8px">
      <button class="btn btn-primary" style="flex:2" onclick="invoiceResumeFlow('${inv.invoiceId}','email')">${emailed ? 'Send Again' : 'Send Email'}</button>
      <button class="btn btn-ghost" style="flex:1;color:#dc2626;border-color:#dc2626" onclick="invoiceVoid('${inv.invoiceId}')">Void</button>
    </div>`;
  } else if (status === 'paid') {
    actions = `<div style="text-align:center;padding:8px;color:#059669;font-size:12px;font-weight:600">Paid — No actions available</div>`;
  }

  return `<div style="border:1px solid var(--border);border-radius:6px;padding:12px;margin-bottom:12px;background:#fafafa">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
      <span style="font-size:12px;font-weight:600">${inv.entries.length} lead${inv.entries.length !== 1 ? 's' : ''} — ${formatDollars(total, currency)}</span>
      <span style="font-size:11px;font-weight:600;color:${statusColor};background:${statusColor}15;padding:2px 8px;border-radius:4px">${statusLabel}</span>
    </div>
    ${leadList}
    <div style="margin-top:6px">
      <a href="https://dashboard.stripe.com/invoices/${encodeURIComponent(inv.invoiceId)}" target="_blank" style="font-size:11px;color:var(--purple)">View in Stripe ↗</a>
    </div>
    ${actions}
  </div>`;
}

function getSetupFeeInfo(clientName) {
  const c = clientNamed(clientName);
  if (!c) return null;
  const total = Number(c.setupFeeTotal || 0);
  const deposit = Number(c.setupFeeDeposit || 0);
  const spread = Number(c.setupFeeSpreadCount || 0);
  const billed = Number(c.setupFeeLeadsBilled || 0);
  if (!spread || billed >= spread) return null;
  const remaining = total - deposit;
  const perLead = Math.round(remaining / spread * 100);
  return { perLead, left: spread - billed };
}

function getEffectiveCost(entry, surchargeInfo, surchargeIndex) {
  const base = parseCostCents(entry.leadCost);
  if (!surchargeInfo || surchargeIndex >= surchargeInfo.left) return base;
  const isCalledBack = str(entry.callbackStatus).toLowerCase() === 'called back';
  if (isCalledBack) return base;
  return base + surchargeInfo.perLead;
}

function getAllBillableClients(month) {
  const clientMap = {};
  for (const e of state.trackerEntries) {
    if (billingMonth(e) !== month) continue;
    if (str(e.callbackStatus).toLowerCase() === 'called back') continue;
    if (str(e.stripeInvoiceId)) continue;
    const client = clientOf(state.clients, e, 'invoice');
    const name = str(client?.name);
    if (!client || !client.leadCost || str(client.billingModel) === 'retainer') continue;
    if (!clientMap[name]) clientMap[name] = [];
    clientMap[name].push(e);
  }
  return Object.entries(clientMap).map(([name, entries]) => {
    const surchargeInfo = getSetupFeeInfo(name);
    let idx = 0, total = 0;
    for (const e of entries) {
      if (noPriceReason(e.leadCost, billingModelOf(name))) continue; // shown on the next screen, never billed
      total += getEffectiveCost(e, surchargeInfo, idx);
      if (surchargeInfo && idx < surchargeInfo.left) idx++;
    }
    return { clientName: name, entries, total };
  }).filter(c => c.entries.length > 0).sort((a, b) => a.clientName.localeCompare(b.clientName));
}

function renderPreviewStep(m) {
  const entries = m.entries;
  const excluded = m.excluded;
  const surchargeInfo = getSetupFeeInfo(m.client);
  let surchargeIdx = 0;
  const entryCosts = entries.map(e => {
    const isIncluded = !excluded.has(e.id);
    const isCalledBack = str(e.callbackStatus).toLowerCase() === 'called back';
    const cost = getEffectiveCost(e, surchargeInfo, surchargeIdx);
    if (isIncluded && surchargeInfo && !isCalledBack && surchargeIdx < surchargeInfo.left) surchargeIdx++;
    return cost;
  });
  const included = entries.filter(e => !excluded.has(e.id));
  const subtotal = entries.reduce((sum, e, i) => sum + (excluded.has(e.id) ? 0 : entryCosts[i]), 0);
  const existing = getExistingInvoices(m.client, m.month);
  const currency = getClientCurrency(m.client);

  let existingHtml = '';
  if (existing.length) {
    existingHtml = `<div style="margin-bottom:16px">
      <div style="font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:8px">EXISTING INVOICES</div>
      ${existing.map(inv => renderExistingInvoiceCard(inv)).join('')}
    </div>`;
  }

  let rows = '';
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const checked = !excluded.has(e.id);
    const cost = entryCosts[i];
    const baseCost = parseCostCents(e.leadCost);
    const hasSurcharge = cost > baseCost;
    rows += `<tr style="${checked ? '' : 'opacity:0.4;text-decoration:line-through'}">
      <td style="padding:6px 8px"><input type="checkbox" ${checked ? 'checked' : ''} ${noPriceReason(e.leadCost, billingModelOf(m.client)) ? 'disabled' : ''} onchange="invoiceToggleEntry('${e.id}')"></td>
      <td style="padding:6px 8px">${esc(str(e.leadName))}${disputeNote(e)}</td>
      <td style="padding:6px 8px;font-size:11px;color:var(--text-muted)">${esc(str(e.leadEmail))}</td>
      <td style="padding:6px 8px;text-align:right">${priceCell(e, m.client, cost, currency)}${checked && hasSurcharge ? `<div style="font-size:10px;color:#4f46e5">incl. ${formatDollars(cost - baseCost, currency)} setup</div>` : ''}</td>
    </tr>`;
  }

  const newLeadsSection = entries.length === 0
    ? (existing.length ? '' : '<div style="text-align:center;padding:20px;color:var(--text-muted)">No billable leads found for this client/month.</div>')
    : `<div style="font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:8px">${existing.length ? 'NEW UNBILLED LEADS' : ''}</div>
      <div style="max-height:300px;overflow-y:auto;border:1px solid var(--border);border-radius:6px;margin-bottom:12px">
        <table style="width:100%;border-collapse:collapse;font-size:12px">
          <thead><tr style="background:#f8fafc;position:sticky;top:0">
            <th style="padding:6px 8px;width:30px"></th>
            <th style="padding:6px 8px;text-align:left">Lead Name</th>
            <th style="padding:6px 8px;text-align:left">Email</th>
            <th style="padding:6px 8px;text-align:right">Unit Price</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div style="border-top:1px solid var(--border);padding-top:12px;font-size:13px">
        <div style="display:flex;justify-content:space-between;margin-bottom:4px">
          <span style="color:var(--text-muted)">Memo</span>
          <span>Lead generation services — ${esc(formatMonthDisplay(m.month))}</span>
        </div>
        <div style="display:flex;justify-content:space-between;margin-bottom:4px">
          <span style="color:var(--text-muted)">Payment Terms</span>
          <span>${esc(getClientPaymentTerms(m.client))}</span>
        </div>
        <div style="display:flex;justify-content:space-between;font-weight:700;font-size:15px;margin-top:8px">
          <span>Total</span>
          <span>${formatDollars(subtotal, currency)}</span>
        </div>
      </div>
      <button class="btn btn-primary" style="width:100%;margin-top:16px" onclick="invoiceCreateDraft()" ${included.length === 0 ? 'disabled' : ''}>
        Create Draft Invoice (${formatDollars(subtotal, currency)})
      </button>`;

  return `
    <div class="invoice-header">
      <h3 style="margin:0;font-size:16px">Invoice Preview — ${esc(m.client)}</h3>
      <button class="btn btn-ghost" onclick="closeInvoiceModal()" style="padding:4px 8px">✕</button>
    </div>
    <div class="invoice-body">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <span style="font-size:12px;color:var(--text-muted)">${esc(m.month)}</span>
        <button class="btn btn-ghost" style="font-size:11px;padding:2px 8px" onclick="invoiceBack()">← Back</button>
      </div>
      ${existingHtml}
      ${newLeadsSection}
    </div>`;
}

function renderLoadingStep(title, subtitle) {
  return `<div style="text-align:center;padding:40px">
    <div style="font-size:16px;font-weight:600;margin-bottom:12px">${title}</div>
    <div style="color:var(--text-muted);font-size:13px">${subtitle}</div>
  </div>`;
}

function getClientInfo(clientName) {
  const client = clientNamed(clientName);
  return {
    firstName: str(client?.invoiceContactFirstName).trim() || str(client?.contactFirstName) || clientName,
    email: str(client?.notifyEmail) || '',
    invoiceEmails: str(client?.invoiceEmails) || str(client?.notifyEmail) || '',
    paymentTerms: str(client?.paymentTerms) || 'Net 7',
    autoCharge: str(client?.autoCharge).toUpperCase() === 'TRUE',
  };
}

// Auto-charge clients gave us the OK and get charged in Stripe within a day or
// so of this going out, so their copy is a heads-up rather than a request to pay.
function defaultInvoiceBody(clientName, month) {
  const info = getClientInfo(clientName);
  const greeting = hasMultipleContacts(clientName) ? 'team' : (info.firstName || 'team');
  const headsUp = info.autoCharge
    ? " Since you gave us the OK to auto-bill, there's no need to respond. It will be charged to your payment method on file in the next day or so."
    : '';
  return `Hey ${greeting},\n\nInvoice for ${formatMonthDisplay(month)} is attached below.${headsUp}\n\nLooking forward to keeping the momentum going.`;
}

function renderDoneStep(m) {
  const r = m.result;
  return `
    <div class="invoice-header">
      <h3 style="margin:0;font-size:16px;color:#059669">Draft Created</h3>
      <button class="btn btn-ghost" onclick="closeInvoiceModal()" style="padding:4px 8px">✕</button>
    </div>
    <div class="invoice-body" style="text-align:center">
      <div style="font-size:40px;margin:12px 0">✓</div>
      <div style="font-size:14px;font-weight:600;margin-bottom:4px">Draft invoice created</div>
      <div style="font-size:13px;color:var(--text-muted);margin-bottom:16px">${r.lineItems} line items for ${esc(m.client)} — ${esc(r.paymentTerms || 'Net 7')}</div>
      <a href="https://dashboard.stripe.com/invoices/${encodeURIComponent(r.invoiceId)}" target="_blank" class="btn btn-ghost" style="margin-bottom:8px;display:inline-flex;align-items:center;gap:4px">
        Review in Stripe ↗
      </a>
      <br>
      <button class="btn btn-primary" style="margin-top:8px;width:100%" onclick="invoiceFinalizeAndEmail()">Finalize & Send Email</button>
      <button class="btn btn-ghost" style="margin-top:6px;width:100%" onclick="closeInvoiceModal()">Skip — Done</button>
    </div>`;
}

function hasMultipleContacts(clientName) {
  return !!clientRules(clientNamed(clientName)).second_invoice_contact;
}

function renderEmailPreviewStep(m) {
  const info = getClientInfo(m.client);
  const leadCount = m.entries.filter(e => !m.excluded.has(e.id)).length;
  const leadWord = leadCount === 1 ? 'lead' : 'leads';

  const defaultBody = defaultInvoiceBody(m.client, m.month);
  if (!m._emailInit) {
    m.emailTo = info.invoiceEmails;
    m.emailCc = readStaff(state.savedSettings, 'staff_invoice_cc').join(', ');
    m.emailBody = defaultBody;
    m._emailInit = true;
  }
  const toValue = m.emailTo;
  const ccValue = m.emailCc;
  const bodyValue = m.emailBody;
  const toEmails = toValue.split(',').map(e => e.trim()).filter(Boolean);
  const ccEmails = ccValue.split(',').map(e => e.trim()).filter(Boolean);
  const chipStyle = 'display:inline-flex;align-items:center;gap:3px;background:#eef2ff;border:1px solid #c7d2fe;border-radius:4px;padding:2px 6px 2px 8px;font-size:11px;color:#4338ca';
  const xBtn = (field, email) => `<span onclick="invoiceRemoveEmail('${field}',${jsArg(email)})" style="cursor:pointer;font-size:13px;color:#6366f1;font-weight:700;line-height:1">&times;</span>`;

  return `
    <div class="invoice-header">
      <h3 style="margin:0;font-size:16px">Email Preview</h3>
      <button class="btn btn-ghost" onclick="closeInvoiceModal()" style="padding:4px 8px">✕</button>
    </div>
    <div class="invoice-body">
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px;border:1px solid var(--border);border-radius:6px;padding:10px">
        <div style="margin-bottom:4px"><strong>From:</strong> ${esc(readStaff(state.savedSettings, 'staff_owner').email)}</div>
        <div style="margin-bottom:6px">
          <strong>To:</strong>
          <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:3px">
            ${toEmails.map(e => `<span style="${chipStyle}">${esc(e)} ${xBtn('to', e)}</span>`).join('')}
            <input id="invoice-add-to" type="text" placeholder="+ add" onkeydown="if(event.key==='Enter'){event.preventDefault();invoiceAddEmail('to')}"
              style="width:100px;padding:2px 6px;border:1px solid var(--border);border-radius:4px;font-size:11px;font-family:var(--font);background:var(--card);color:var(--text)">
          </div>
        </div>
        <div style="margin-bottom:6px">
          <strong>CC:</strong>
          <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:3px">
            ${ccEmails.map(e => `<span style="${chipStyle}">${esc(e)} ${xBtn('cc', e)}</span>`).join('')}
            <input id="invoice-add-cc" type="text" placeholder="+ add" onkeydown="if(event.key==='Enter'){event.preventDefault();invoiceAddEmail('cc')}"
              style="width:100px;padding:2px 6px;border:1px solid var(--border);border-radius:4px;font-size:11px;font-family:var(--font);background:var(--card);color:var(--text)">
          </div>
        </div>
        <div><strong>Subject:</strong> Invoice - Lead Generation Services - ${esc(formatMonthDisplay(m.month))}</div>
      </div>
      <textarea id="invoice-email-body" style="width:100%;min-height:140px;border:1px solid var(--border);border-radius:6px 6px 0 0;padding:12px;font-size:13px;line-height:1.6;font-family:var(--font);resize:vertical;border-bottom:none">${esc(bodyValue)}</textarea>
      <div style="border:1px solid var(--border);border-top:1px dashed var(--border);border-radius:0 0 6px 6px;padding:16px;background:#fafafa;font-size:13px;line-height:1.6">
        <div style="text-align:center;margin:0 0 16px">
          <span style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 28px;border-radius:6px;font-weight:600;font-size:13px">${info.autoCharge ? 'View Invoice' : 'View & Pay Invoice'}</span>
        </div>
        <div style="margin-top:12px;font-size:13px">Best,</div>
        <table cellpadding="0" cellspacing="0" border="0" style="font-family:Arial,sans-serif;color:#131820;margin-top:8px">
          <tr>
            <td style="padding-right:12px;text-align:center;vertical-align:middle">
              <img src="https://theheadlinetheory.com/assets/logo-Dt8p9qSb.png" width="80" alt="THT" style="display:block">
            </td>
            <td style="border-left:1px solid #67717d;padding:0"> </td>
            <td style="padding-left:12px;vertical-align:middle">
              <div style="font-size:15px;font-weight:bold">Aidan Hutchinson</div>
              <div style="font-size:12px;font-weight:bold;color:#1e8c4e;margin-bottom:4px">Co-Founder</div>
              <div style="font-size:11px;line-height:1.5">(415) 578-8464<br>${esc(readStaff(state.savedSettings, 'staff_owner').email)}<br>theheadlinetheory.com</div>
            </td>
          </tr>
        </table>
      </div>
      <div style="display:flex;gap:8px;margin-top:16px">
        <button class="btn btn-ghost" style="flex:1" onclick="invoiceBackToDone()">← Back</button>
        <button class="btn btn-primary" style="flex:2" onclick="invoiceSendEmail()">Send Email</button>
      </div>
    </div>`;
}

function renderEmailSentStep(m) {
  return `
    <div class="invoice-header">
      <h3 style="margin:0;font-size:16px;color:#059669">Invoice Sent</h3>
      <button class="btn btn-ghost" onclick="closeInvoiceModal()" style="padding:4px 8px">✕</button>
    </div>
    <div class="invoice-body" style="text-align:center">
      <div style="font-size:40px;margin:12px 0">✉️</div>
      <div style="font-size:14px;font-weight:600;margin-bottom:4px">Invoice email sent</div>
      <div style="font-size:13px;color:var(--text-muted);margin-bottom:16px">Sent to ${esc(m.emailSentTo || '')} from ${esc(readStaff(state.savedSettings, 'staff_owner').email)}</div>
      ${getClientInfo(m.client).autoCharge ? `<div style="font-size:13px;font-weight:600;color:#7c3aed;background:#f5f3ff;border:1px solid #ddd6fe;border-radius:6px;padding:8px 12px;margin-bottom:12px">💳 Auto-charge client: charge their payment method on file in Stripe. A reminder card is in #client-payments.</div>` : ''}
      <a href="https://dashboard.stripe.com/invoices/${encodeURIComponent(m.result?.invoiceId || '')}" target="_blank" class="btn btn-ghost" style="margin-bottom:8px;display:inline-flex;align-items:center;gap:4px">
        ${getClientInfo(m.client).autoCharge ? 'Charge in Stripe' : 'View in Stripe'} ↗
      </a>
      <div style="display:flex;gap:8px;margin-top:12px;justify-content:center">
        <button class="btn btn-ghost" onclick="invoiceSendAgain()">Send Again</button>
        <button class="btn btn-primary" onclick="closeInvoiceModal()">Done</button>
      </div>
    </div>`;
}

// ─── Bulk invoice rendering ───
function renderBulkSummaryStep(m) {
  const clients = m.bulkClients;
  const excluded = m.bulkExcluded;
  const included = clients.filter(c => !excluded.has(c.clientName));
  const totalLeads = included.reduce((sum, c) => sum + c.entries.length, 0);
  const unsent = m.bulkUnsent || [];
  const unsentBanner = unsent.length ? `
      <div style="border:1px solid #fcd34d;background:#fffbeb;border-radius:6px;padding:10px 12px;margin-bottom:12px;font-size:13px">
        <div style="font-weight:600;margin-bottom:2px">${unsent.length} invoice${unsent.length !== 1 ? 's' : ''} created but not emailed yet</div>
        <div style="color:var(--text-muted);font-size:12px;margin-bottom:8px">${unsent.map(u => esc(u.clientName)).join(', ')}</div>
        <button class="btn btn-primary" style="width:100%" onclick="invoiceBulkResume()">Pick Up Where You Left Off →</button>
      </div>` : '';

  const rows = clients.map(c => {
    const checked = !excluded.has(c.clientName);
    const surcharge = getSetupFeeInfo(c.clientName);
    const terms = getClientPaymentTerms(c.clientName);
    return `<tr style="${checked ? '' : 'opacity:0.35'}">
      <td style="padding:6px 8px"><input type="checkbox" ${checked ? 'checked' : ''} onchange="invoiceBulkToggle(${jsArg(c.clientName)})"></td>
      <td style="padding:6px 8px;font-weight:500;font-size:13px">${esc(c.clientName)}</td>
      <td style="padding:6px 8px;text-align:center">${c.entries.length}</td>
      <td style="padding:6px 8px;text-align:right;font-size:12px;color:var(--text-muted)">${terms}</td>
      <td style="padding:6px 8px;text-align:right;font-weight:600">${formatDollars(c.total, getClientCurrency(c.clientName))}${surcharge ? '<div style="font-size:10px;color:#4f46e5">+setup</div>' : ''}</td>
    </tr>`;
  }).join('');

  return `
    <div class="invoice-header">
      <h3 style="margin:0;font-size:16px">Bulk Invoice — ${esc(formatMonthDisplay(m.month))}</h3>
      <button class="btn btn-ghost" onclick="closeInvoiceModal()" style="padding:4px 8px">✕</button>
    </div>
    <div class="invoice-body">
      ${unsentBanner}
      ${!clients.length ? `<div style="text-align:center;padding:24px;color:var(--text-muted)">No unbilled leads for this month.</div>
      <button class="btn btn-ghost" style="width:100%" onclick="invoiceBack()">← Back</button>` : `
      <div style="max-height:400px;overflow-y:auto">
      <table style="width:100%;border-collapse:collapse">
        <thead><tr style="border-bottom:2px solid var(--border);position:sticky;top:0;background:var(--card)">
          <th style="padding:6px 8px;width:30px"><input type="checkbox" ${excluded.size === 0 ? 'checked' : ''} onchange="invoiceBulkToggleAll()"></th>
          <th style="padding:6px 8px;text-align:left;font-size:11px;color:var(--text-muted)">CLIENT</th>
          <th style="padding:6px 8px;text-align:center;font-size:11px;color:var(--text-muted)">LEADS</th>
          <th style="padding:6px 8px;text-align:right;font-size:11px;color:var(--text-muted)">TERMS</th>
          <th style="padding:6px 8px;text-align:right;font-size:11px;color:var(--text-muted)">TOTAL</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr style="border-top:2px solid var(--border);font-weight:700">
          <td></td>
          <td style="padding:8px">${included.length} client${included.length !== 1 ? 's' : ''}</td>
          <td style="padding:8px;text-align:center">${totalLeads}</td>
          <td></td>
          <td style="padding:8px;text-align:right">${formatTotals(included)}</td>
        </tr></tfoot>
      </table>
      </div>
      <div style="display:flex;gap:8px;margin-top:16px">
        <button class="btn btn-ghost" style="flex:1" onclick="invoiceBack()">← Back</button>
        <button class="btn btn-primary" style="flex:2" onclick="invoiceBulkReviewItems()" ${!included.length ? 'disabled' : ''}>Review Line Items →</button>
      </div>`}
    </div>`;
}

function renderBulkLineItemsStep(m) {
  const clients = m.bulkIncluded;
  const idx = m.bulkItemsIndex;
  if (idx >= clients.length) return '';
  const c = clients[idx];
  const excludedEntries = m.bulkEntryExcluded || new Set();
  const surchargeInfo = getSetupFeeInfo(c.clientName);
  let surchargeIdx = 0;
  const entryCosts = c.entries.map(e => {
    const isIncluded = !excludedEntries.has(e.id);
    const isCalledBack = str(e.callbackStatus).toLowerCase() === 'called back';
    const cost = getEffectiveCost(e, surchargeInfo, surchargeIdx);
    if (isIncluded && surchargeInfo && !isCalledBack && surchargeIdx < surchargeInfo.left) surchargeIdx++;
    return cost;
  });
  const includedEntries = c.entries.filter(e => !excludedEntries.has(e.id));
  const subtotal = c.entries.reduce((sum, e, i) => sum + (excludedEntries.has(e.id) ? 0 : entryCosts[i]), 0);
  const currency = getClientCurrency(c.clientName);

  const rows = c.entries.map((e, i) => {
    const checked = !excludedEntries.has(e.id);
    const cost = entryCosts[i];
    const baseCost = parseCostCents(e.leadCost);
    const hasSurcharge = cost > baseCost;
    return `<tr style="${checked ? '' : 'opacity:0.4;text-decoration:line-through'}">
      <td style="padding:5px 6px"><input type="checkbox" ${checked ? 'checked' : ''} ${noPriceReason(e.leadCost, billingModelOf(c.clientName)) ? 'disabled' : ''} onchange="invoiceBulkToggleEntry('${e.id}')"></td>
      <td style="padding:5px 6px;font-size:12px">${esc(str(e.leadName))}${disputeNote(e)}</td>
      <td style="padding:5px 6px;font-size:11px;color:var(--text-muted)">${esc(str(e.apptDate || e.appt_date || ''))}</td>
      <td style="padding:5px 6px;text-align:right;font-size:12px">${priceCell(e, c.clientName, cost, currency)}${checked && hasSurcharge ? '<div style="font-size:9px;color:#4f46e5">+setup</div>' : ''}</td>
    </tr>`;
  }).join('');

  return `
    <div class="invoice-header">
      <h3 style="margin:0;font-size:16px">${esc(c.clientName)}</h3>
      <span style="font-size:12px;color:var(--text-muted)">${idx + 1} of ${clients.length}</span>
      <button class="btn btn-ghost" onclick="closeInvoiceModal()" style="padding:4px 8px">✕</button>
    </div>
    <div class="invoice-body">
      <div style="max-height:300px;overflow-y:auto">
      <table style="width:100%;border-collapse:collapse">
        <thead><tr style="border-bottom:2px solid var(--border);position:sticky;top:0;background:var(--card)">
          <th style="padding:5px 6px;width:24px"></th>
          <th style="padding:5px 6px;text-align:left;font-size:11px;color:var(--text-muted)">LEAD</th>
          <th style="padding:5px 6px;text-align:left;font-size:11px;color:var(--text-muted)">APPT</th>
          <th style="padding:5px 6px;text-align:right;font-size:11px;color:var(--text-muted)">COST</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin:12px 0;padding:8px 0;border-top:2px solid var(--border)">
        <span style="font-weight:600">${includedEntries.length} lead${includedEntries.length !== 1 ? 's' : ''}</span>
        <span style="font-weight:700;font-size:16px">${formatDollars(subtotal, currency)}</span>
      </div>
      <div style="display:flex;gap:8px">
        <button class="btn btn-ghost" onclick="invoiceBulkBackClient()">← Back</button>
        <button class="btn btn-ghost" style="flex:1" onclick="invoiceBulkSkipClient()">Skip Client</button>
        <button class="btn btn-primary" style="flex:2" onclick="invoiceBulkApproveClient()" ${!includedEntries.length ? 'disabled' : ''}>Approve & Next →</button>
      </div>
      <div style="margin-top:8px;display:flex;justify-content:center">
        <div style="display:flex;gap:4px">${clients.map((_, i) => `<div style="width:8px;height:8px;border-radius:50%;background:${i < idx ? '#059669' : i === idx ? '#4f46e5' : '#e5e7eb'}"></div>`).join('')}</div>
      </div>
    </div>`;
}

function renderBulkConfirmStep(m) {
  const approved = m.bulkApproved;
  const rows = approved.map(c => `<tr>
      <td style="padding:6px 8px;font-size:13px">${esc(c.clientName)}</td>
      <td style="padding:6px 8px;text-align:center">${c.entries.length}</td>
      <td style="padding:6px 8px;text-align:right;font-weight:600">${formatDollars(c.total, getClientCurrency(c.clientName))}</td>
    </tr>`).join('');

  return `
    <div class="invoice-header">
      <h3 style="margin:0;font-size:16px">Ready to Create ${approved.length} Invoice${approved.length !== 1 ? 's' : ''}</h3>
      <button class="btn btn-ghost" onclick="closeInvoiceModal()" style="padding:4px 8px">✕</button>
    </div>
    <div class="invoice-body">
      <div style="font-size:13px;color:var(--text-muted);margin-bottom:12px">This creates and finalizes them in Stripe. No emails go out yet: you review each one next.</div>
      <table style="width:100%;border-collapse:collapse;margin-bottom:16px">
        <tbody>${rows}</tbody>
        <tfoot><tr style="border-top:2px solid var(--border);font-weight:700">
          <td style="padding:8px">Total</td>
          <td style="padding:8px;text-align:center">${approved.reduce((s, c) => s + c.entries.length, 0)}</td>
          <td style="padding:8px;text-align:right">${formatTotals(approved)}</td>
        </tr></tfoot>
      </table>
      <div style="display:flex;gap:8px">
        <button class="btn btn-ghost" style="flex:1" onclick="invoiceBulkBackClient()">← Back</button>
        <button class="btn btn-primary" style="flex:2" onclick="invoiceBulkCreateApproved()">Create Invoices →</button>
      </div>
    </div>`;
}

function renderBulkReviewStep(m) {
  const idx = m.bulkReviewIndex;
  const results = m.bulkResults.filter(r => !r.error);
  if (idx >= results.length) return '';
  const r = results[idx];
  const info = getClientInfo(r.clientName);
  const defaultBody = defaultInvoiceBody(r.clientName, m.month);

  if (!m._bulkEmailInit || m._bulkEmailClient !== r.clientName) {
    m.emailTo = info.invoiceEmails;
    m.emailCc = readStaff(state.savedSettings, 'staff_invoice_cc').join(', ');
    m.emailBody = defaultBody;
    m._bulkEmailInit = true;
    m._bulkEmailClient = r.clientName;
  }

  const toEmails = (m.emailTo || '').split(',').map(e => e.trim()).filter(Boolean);
  const ccEmails = (m.emailCc || '').split(',').map(e => e.trim()).filter(Boolean);
  const chipStyle = 'display:inline-flex;align-items:center;gap:3px;background:#eef2ff;border:1px solid #c7d2fe;border-radius:4px;padding:2px 6px 2px 8px;font-size:11px;color:#4338ca';
  const xBtn = (field, email) => `<span onclick="invoiceRemoveEmail('${field}',${jsArg(email)})" style="cursor:pointer;font-size:13px;color:#6366f1;font-weight:700;line-height:1">&times;</span>`;

  return `
    <div class="invoice-header">
      <h3 style="margin:0;font-size:16px">${esc(r.clientName)}</h3>
      <span style="font-size:12px;color:var(--text-muted)">${idx + 1} of ${results.length}</span>
      <button class="btn btn-ghost" onclick="closeInvoiceModal()" style="padding:4px 8px">✕</button>
    </div>
    <div class="invoice-body">
      <div style="display:flex;gap:12px;margin-bottom:12px">
        <div style="flex:1;padding:8px;background:#f0fdf4;border-radius:6px;text-align:center">
          <div style="font-size:20px;font-weight:700;color:#059669">${r.lineItems}</div>
          <div style="font-size:11px;color:var(--text-muted)">leads</div>
        </div>
        <div style="flex:1;padding:8px;background:#eef2ff;border-radius:6px;text-align:center">
          <div style="font-size:20px;font-weight:700;color:#4f46e5">${formatDollars(r.totalCents, getClientCurrency(r.clientName))}</div>
          <div style="font-size:11px;color:var(--text-muted)">total</div>
        </div>
        <div style="flex:1;padding:8px;background:#faf5ff;border-radius:6px;text-align:center">
          <div style="font-size:14px;font-weight:700;color:#7c3aed;margin-top:3px">${r.paymentTerms}</div>
          <div style="font-size:11px;color:var(--text-muted)">terms</div>
        </div>
      </div>
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px;border:1px solid var(--border);border-radius:6px;padding:10px">
        <div style="margin-bottom:4px"><strong>From:</strong> ${esc(readStaff(state.savedSettings, 'staff_owner').email)}</div>
        <div style="margin-bottom:6px">
          <strong>To:</strong>
          <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:3px">
            ${toEmails.map(e => `<span style="${chipStyle}">${esc(e)} ${xBtn('to', e)}</span>`).join('')}
            <input id="invoice-add-to" type="text" placeholder="+ add" onkeydown="if(event.key==='Enter'){event.preventDefault();invoiceAddEmail('to')}"
              style="width:100px;padding:2px 6px;border:1px solid var(--border);border-radius:4px;font-size:11px;font-family:var(--font);background:var(--card);color:var(--text)">
          </div>
        </div>
        <div style="margin-bottom:6px">
          <strong>CC:</strong>
          <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:3px">
            ${ccEmails.map(e => `<span style="${chipStyle}">${esc(e)} ${xBtn('cc', e)}</span>`).join('')}
            <input id="invoice-add-cc" type="text" placeholder="+ add" onkeydown="if(event.key==='Enter'){event.preventDefault();invoiceAddEmail('cc')}"
              style="width:100px;padding:2px 6px;border:1px solid var(--border);border-radius:4px;font-size:11px;font-family:var(--font);background:var(--card);color:var(--text)">
          </div>
        </div>
        <div><strong>Subject:</strong> Invoice - Lead Generation Services - ${esc(formatMonthDisplay(m.month))}</div>
      </div>
      ${r.emailSent ? '<div style="font-size:12px;font-weight:600;color:#059669;margin-bottom:8px">✓ Already sent</div>' : ''}
      <textarea id="invoice-email-body" style="width:100%;min-height:100px;border:1px solid var(--border);border-radius:6px;padding:12px;font-size:13px;line-height:1.6;font-family:var(--font);resize:vertical">${esc(m.emailBody || '')}</textarea>
      <div style="display:flex;gap:8px;margin-top:12px">
        ${idx > 0 ? `<button class="btn btn-ghost" onclick="invoiceBulkBackEmail()">← Back</button>` : ''}
        <button class="btn btn-ghost" style="flex:1" onclick="invoiceBulkSkipEmail()">${r.emailSent ? 'Next' : 'Skip'}</button>
        <button class="btn btn-primary" style="flex:2" onclick="invoiceBulkSendEmail()" ${m.bulkSending ? 'disabled' : ''}>${m.bulkSending ? 'Sending...' : r.emailSent ? 'Send Again' : 'Send & Next →'}</button>
      </div>
      <div style="margin-top:8px;display:flex;justify-content:center">
        <div style="display:flex;gap:4px">${results.map((_, i) => `<div style="width:8px;height:8px;border-radius:50%;background:${i < idx ? '#059669' : i === idx ? '#4f46e5' : '#e5e7eb'}"></div>`).join('')}</div>
      </div>
    </div>`;
}

function renderBulkDoneStep(m) {
  const results = m.bulkResults || [];
  const created = results.filter(r => !r.error);
  const sent = results.filter(r => r.emailSent);
  const skipped = created.filter(r => !r.emailSent);
  const failed = results.filter(r => r.error);

  const rows = results.map(r => {
    const statusColor = r.error ? '#dc2626' : r.emailSent ? '#059669' : '#d97706';
    const statusLabel = r.error ? 'Failed' : r.emailSent ? 'Sent' : 'Not emailed';
    const charge = r.emailSent && getClientInfo(r.clientName).autoCharge
      ? ` <a href="https://dashboard.stripe.com/invoices/${encodeURIComponent(r.invoiceId || '')}" target="_blank" style="font-size:11px;font-weight:600;color:#7c3aed">💳 Charge in Stripe ↗</a>`
      : '';
    return `<tr>
      <td style="padding:6px 8px;font-size:13px">${esc(r.clientName)}${charge}</td>
      <td style="padding:6px 8px;text-align:center">${r.error ? '—' : r.lineItems}</td>
      <td style="padding:6px 8px;text-align:right">${r.error ? '—' : formatDollars(r.totalCents, getClientCurrency(r.clientName))}</td>
      <td style="padding:6px 8px;text-align:right"><span style="font-size:11px;font-weight:600;color:${statusColor};background:${statusColor}15;padding:2px 8px;border-radius:4px">${statusLabel}</span></td>
    </tr>`;
  }).join('');

  return `
    <div class="invoice-header">
      <h3 style="margin:0;font-size:16px;color:#059669">Billing Complete</h3>
      <button class="btn btn-ghost" onclick="closeInvoiceModal()" style="padding:4px 8px">✕</button>
    </div>
    <div class="invoice-body">
      <div style="display:flex;gap:12px;margin-bottom:16px">
        <div style="flex:1;padding:10px;background:#f0fdf4;border-radius:6px;text-align:center">
          <div style="font-size:22px;font-weight:700;color:#059669">${sent.length}</div>
          <div style="font-size:11px;color:var(--text-muted)">sent</div>
        </div>
        <div style="flex:1;padding:10px;background:#fffbeb;border-radius:6px;text-align:center">
          <div style="font-size:22px;font-weight:700;color:#d97706">${skipped.length}</div>
          <div style="font-size:11px;color:var(--text-muted)">not emailed</div>
        </div>
        ${failed.length ? `<div style="flex:1;padding:10px;background:#fef2f2;border-radius:6px;text-align:center">
          <div style="font-size:22px;font-weight:700;color:#dc2626">${failed.length}</div>
          <div style="font-size:11px;color:var(--text-muted)">failed</div>
        </div>` : ''}
      </div>
      <table style="width:100%;border-collapse:collapse;margin-bottom:16px">
        <thead><tr style="border-bottom:2px solid var(--border)">
          <th style="padding:6px 8px;text-align:left;font-size:11px;color:var(--text-muted)">CLIENT</th>
          <th style="padding:6px 8px;text-align:center;font-size:11px;color:var(--text-muted)">LEADS</th>
          <th style="padding:6px 8px;text-align:right;font-size:11px;color:var(--text-muted)">TOTAL</th>
          <th style="padding:6px 8px;text-align:right;font-size:11px;color:var(--text-muted)">STATUS</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr style="border-top:2px solid var(--border);font-weight:700">
          <td style="padding:8px">${created.length} invoices</td>
          <td style="padding:8px;text-align:center">${created.reduce((s, r) => s + r.lineItems, 0)}</td>
          <td style="padding:8px;text-align:right">${formatTotals(created.map(r => ({ clientName: r.clientName, total: r.totalCents })))}</td>
          <td></td>
        </tr></tfoot>
      </table>
      ${failed.map(r => `<div style="font-size:12px;color:#dc2626;margin-bottom:8px">${esc(r.clientName)}: ${esc(r.error)}</div>`).join('')}
      ${skipped.length ? `<button class="btn btn-ghost" style="width:100%;margin-bottom:8px" onclick="invoiceBulkReviewUnsent()">← Back to Unsent Emails</button>` : ''}
      <button class="btn btn-primary" style="width:100%" onclick="closeInvoiceModal()">Done</button>
    </div>`;
}

// ─── Window handlers ───
window.openInvoiceModal = () => {
  const prefilledClient = state.trackerFilters.client || '';
  state.invoiceModal = {
    step: 'select',
    client: prefilledClient,
    month: getDefaultBillingMonth(),
    entries: [],
    excluded: new Set(),
    result: null,
  };
  if (!prefilledClient && getUnsentInvoices(state.invoiceModal.month).length) {
    window.invoiceBulkStart();
    return;
  }
  render();
};

window.closeInvoiceModal = () => {
  state.invoiceModal = null;
  render();
};

window.invoiceBack = () => {
  if (state.invoiceModal) {
    state.invoiceModal.step = 'select';
    render();
  }
};

window.invoicePreview = () => {
  const m = state.invoiceModal;
  if (!m) return;
  const client = document.getElementById('invoice-client')?.value || '';
  const month = document.getElementById('invoice-month')?.value || '';
  if (!client) { alert('Please select a client.'); return; }
  if (!month) { alert('Please select a month.'); return; }

  m.client = client;
  m.month = month;
  m.entries = getBillableEntries(client, month);
  m.excluded = unbillable(client, m.entries);
  m.step = 'preview';
  render();
};

window.invoiceToggleEntry = (id) => {
  const m = state.invoiceModal;
  if (!m) return;
  if (m.excluded.has(id)) m.excluded.delete(id);
  else m.excluded.add(id);
  render();
};

window.invoiceCreateDraft = async () => {
  const m = state.invoiceModal;
  if (!m) return;

  const included = m.entries.filter(e => !m.excluded.has(e.id));
  if (!included.length) return;

  if (!confirm(`Create draft invoice for ${m.client} — ${included.length} leads?`)) return;

  m.step = 'sending';
  render();

  try {
    const result = await invokeEdgeFunction('create-stripe-invoice', {
      clientId: invoiceClientId(m.client),
      clientName: m.client,
      month: m.month,
      entryIds: included.map(e => e.id),
    });

    for (const entry of included) {
      entry.paidStatus = 'Draft';
      entry.invoice = result.invoiceId || '';
      entry.stripeInvoiceId = result.invoiceId || '';
    }

    const included2 = m.entries.filter(e => !m.excluded.has(e.id));
    m.subtotal = included2.reduce((sum, e) => sum + parseCostCents(e.leadCost), 0);
    m.step = 'done';
    m.result = result;
    render();
  } catch (e) {
    alert('Invoice creation failed: ' + e.message);
    m.step = 'preview';
    render();
  }
};

window.invoiceFinalizeAndEmail = async () => {
  const m = state.invoiceModal;
  if (!m?.result?.invoiceId) return;

  m.step = 'finalizing';
  render();

  try {
    const finalized = await invokeEdgeFunction('finalize-stripe-invoice', {
      invoiceId: m.result.invoiceId,
    });

    for (const entry of m.entries.filter(e => !m.excluded.has(e.id))) {
      entry.paidStatus = 'Sent';
    }

    m.finalized = finalized;
    m.step = 'emailPreview';
    render();
  } catch (e) {
    alert('Finalization failed: ' + e.message);
    m.step = 'done';
    render();
  }
};

window.invoiceBackToDone = () => {
  const m = state.invoiceModal;
  if (!m) return;
  // Only a draft made in this session has a Draft Created screen to return to.
  if (m.result?.lineItems) {
    m.step = 'done';
  } else {
    m.entries = getBillableEntries(m.client, m.month);
    m.excluded = unbillable(m.client, m.entries);
    m.step = 'preview';
  }
  render();
};

window.invoiceSendAgain = () => {
  if (state.invoiceModal) {
    state.invoiceModal.step = 'emailPreview';
    render();
  }
};

window.invoiceRemoveEmail = (field, email) => {
  const m = state.invoiceModal;
  if (!m) return;
  const key = field === 'to' ? 'emailTo' : 'emailCc';
  const current = (m[key] || '').split(',').map(e => e.trim()).filter(Boolean);
  m[key] = current.filter(e => e !== email).join(', ');
  m.emailBody = document.getElementById('invoice-email-body')?.value || m.emailBody;
  render();
};

window.invoiceAddEmail = (field) => {
  const m = state.invoiceModal;
  if (!m) return;
  const input = document.getElementById(`invoice-add-${field}`);
  const val = (input?.value || '').trim();
  if (!val || !val.includes('@')) return;
  const key = field === 'to' ? 'emailTo' : 'emailCc';
  const current = (m[key] || '').split(',').map(e => e.trim()).filter(Boolean);
  if (!current.includes(val)) current.push(val);
  m[key] = current.join(', ');
  m.emailBody = document.getElementById('invoice-email-body')?.value || m.emailBody;
  render();
};

window.invoiceSendEmail = async () => {
  const m = state.invoiceModal;
  if (!m?.finalized) return;

  m.emailBody = document.getElementById('invoice-email-body')?.value || m.emailBody || '';
  const emailBody = m.emailBody;
  const emailTo = m.emailTo || '';
  const emailCc = m.emailCc || '';
  m.step = 'emailSending';
  render();

  try {
    const payload = {
      action: 'send_invoice_email',
      clientId: invoiceClientId(m.client),
      clientName: m.client,
      month: m.month,
      emailBody,
      paymentLink: m.finalized.hostedInvoiceUrl,
      invoiceId: m.result.invoiceId,
      amountDue: m.finalized.amountDue,
      currency: m.finalized.currency,
    };
    if (emailTo) payload.toOverride = emailTo;
    if (emailCc) payload.ccOverride = emailCc;
    if (wasEmailed(m.result.invoiceId)) payload.resend = true;

    const result = await sendInvoiceRequest(payload);

    markEmailed(m.result.invoiceId);
    if (result.alreadySent) {
      notSentAgain(m.client, result);
      m.step = 'emailPreview';
      render();
      return;
    }
    m.emailSentTo = result.sentTo || emailTo;
    m.step = 'emailSent';
    render();
  } catch (e) {
    alert('Email send failed: ' + e.message);
    m.step = 'emailPreview';
    render();
  }
};

window.invoiceResumeFlow = async (invoiceId, action) => {
  const entries = state.trackerEntries.filter(e => str(e.stripeInvoiceId) === invoiceId);
  const m = state.invoiceModal;
  if (!m) return;

  m.entries = entries;
  m.excluded = new Set();
  m.result = { invoiceId };
  m.subtotal = entries.reduce((s, e) => s + parseCostCents(e.leadCost), 0);
  m._emailInit = false;

  if (action === 'finalize') {
    m.step = 'finalizing';
    render();
    try {
      const finalized = await invokeEdgeFunction('finalize-stripe-invoice', { invoiceId });
      for (const e of entries) e.paidStatus = 'Sent';
      m.finalized = finalized;
      m.step = 'emailPreview';
      render();
    } catch (e) {
      alert('Finalization failed: ' + e.message);
      m.step = 'preview';
      render();
    }
  } else if (action === 'email') {
    m.step = 'finalizing';
    render();
    try {
      const finalized = await invokeEdgeFunction('finalize-stripe-invoice', { invoiceId });
      m.finalized = finalized;
      m.step = 'emailPreview';
      render();
    } catch (e) {
      alert('Failed to load invoice: ' + e.message);
      m.step = 'preview';
      render();
    }
  }
};

window.invoiceVoid = async (invoiceId) => {
  if (!confirm('Void this invoice? This cannot be undone. You will need to create a new invoice.')) return;
  const m = state.invoiceModal;

  try {
    await invokeEdgeFunction('finalize-stripe-invoice', { invoiceId, action: 'void' });
    for (const e of state.trackerEntries) {
      if (str(e.stripeInvoiceId) === invoiceId) {
        e.paidStatus = '';
        e.stripeInvoiceId = '';
        e.invoice = '';
        e.paymentLink = '';
        e.invoiceEmailedAt = '';
      }
    }
    if (m) { m.step = 'preview'; m.entries = getBillableEntries(m.client, m.month); m.excluded = unbillable(m.client, m.entries); }
    render();
  } catch (e) {
    alert('Void failed: ' + e.message);
  }
};

// ─── Bulk invoice handlers ───
window.invoiceBulkStart = () => {
  const m = state.invoiceModal;
  if (!m) return;
  const month = document.getElementById('invoice-month')?.value || m.month || getCurrentMonth();
  m.month = month;
  m.bulkClients = getAllBillableClients(month);
  m.bulkUnsent = getUnsentInvoices(month);
  m.bulkExcluded = new Set();
  m.step = 'bulkSummary';
  render();
};

window.invoiceBulkToggle = (clientName) => {
  const m = state.invoiceModal;
  if (!m) return;
  if (m.bulkExcluded.has(clientName)) m.bulkExcluded.delete(clientName);
  else m.bulkExcluded.add(clientName);
  render();
};

window.invoiceBulkToggleAll = () => {
  const m = state.invoiceModal;
  if (!m) return;
  if (m.bulkExcluded.size === 0) {
    m.bulkClients.forEach(c => m.bulkExcluded.add(c.clientName));
  } else {
    m.bulkExcluded.clear();
  }
  render();
};

window.invoiceBulkReviewItems = () => {
  const m = state.invoiceModal;
  if (!m) return;
  m.bulkIncluded = m.bulkClients.filter(c => !m.bulkExcluded.has(c.clientName));
  m.bulkApproved = [];
  m.bulkItemsIndex = 0;
  m.bulkEntryExcluded = new Set(m.bulkIncluded.flatMap(c => [...unbillable(c.clientName, c.entries)]));
  m.step = 'bulkLineItems';
  render();
};

window.invoiceBulkToggleEntry = (id) => {
  const m = state.invoiceModal;
  if (!m) return;
  if (!m.bulkEntryExcluded) m.bulkEntryExcluded = new Set();
  if (m.bulkEntryExcluded.has(id)) m.bulkEntryExcluded.delete(id);
  else m.bulkEntryExcluded.add(id);
  render();
};

window.invoiceBulkApproveClient = () => {
  const m = state.invoiceModal;
  if (!m) return;
  const c = m.bulkIncluded[m.bulkItemsIndex];
  const includedEntries = c.entries.filter(e => !(m.bulkEntryExcluded || new Set()).has(e.id));
  if (includedEntries.length) {
    const surchargeInfo = getSetupFeeInfo(c.clientName);
    let idx = 0, total = 0;
    for (const e of includedEntries) {
      total += getEffectiveCost(e, surchargeInfo, idx);
      if (surchargeInfo && idx < surchargeInfo.left) idx++;
    }
    m.bulkApproved.push({ clientName: c.clientName, entries: includedEntries, total });
  }
  bulkAdvanceClient(m);
};

window.invoiceBulkBackClient = () => {
  const m = state.invoiceModal;
  if (!m) return;
  m.bulkItemsIndex--;
  if (m.bulkItemsIndex < 0) {
    m.bulkItemsIndex = 0;
    m.step = 'bulkSummary';
  } else {
    const clientName = m.bulkIncluded[m.bulkItemsIndex].clientName;
    m.bulkApproved = m.bulkApproved.filter(c => c.clientName !== clientName);
    m.step = 'bulkLineItems';
  }
  render();
};

window.invoiceBulkSkipClient = () => {
  const m = state.invoiceModal;
  if (!m) return;
  bulkAdvanceClient(m);
};

function bulkAdvanceClient(m) {
  m.bulkItemsIndex++;
  if (m.bulkItemsIndex < m.bulkIncluded.length) {
    render();
    return;
  }
  m.step = m.bulkApproved.length ? 'bulkConfirm' : 'bulkDone';
  if (!m.bulkApproved.length) m.bulkResults = [];
  render();
}

async function finalizeForBulk(m, clientName, invoiceId, entries, lineItems, paymentTerms) {
  const finalized = await invokeEdgeFunction('finalize-stripe-invoice', { invoiceId });
  for (const entry of entries) entry.paidStatus = 'Sent';
  m.bulkResults.push({
    clientName,
    invoiceId,
    lineItems,
    totalCents: finalized.amountDue,
    currency: finalized.currency,
    paymentTerms,
    hostedInvoiceUrl: finalized.hostedInvoiceUrl,
  });
}

function startBulkReview(m) {
  m.bulkReviewIndex = 0;
  m._bulkEmailInit = false;
  const hasSuccess = m.bulkResults.some(r => !r.error);
  m.step = hasSuccess ? 'bulkReview' : 'bulkDone';
  render();
}

window.invoiceBulkResume = async () => {
  const m = state.invoiceModal;
  if (!m) return;
  const unsent = m.bulkUnsent;
  m.bulkIncluded = unsent;
  m.bulkResults = [];
  m.bulkProgress = 0;
  m.bulkResuming = true;
  m.step = 'bulkCreating';
  render();

  for (let i = 0; i < unsent.length; i++) {
    m.bulkProgress = i;
    render();
    const u = unsent[i];
    try {
      await finalizeForBulk(m, u.clientName, u.invoiceId, u.entries, u.entries.length, getClientPaymentTerms(u.clientName));
    } catch (e) {
      m.bulkResults.push({ clientName: u.clientName, error: e.message });
    }
  }

  m.bulkResuming = false;
  m.bulkUnsent = [];
  startBulkReview(m);
};

window.invoiceBulkCreateApproved = async () => {
  const m = state.invoiceModal;
  if (!m) return;
  const approved = m.bulkApproved;
  m.bulkIncluded = approved;
  m.bulkResults = [];
  m.bulkProgress = 0;
  m.step = 'bulkCreating';
  render();

  for (let i = 0; i < approved.length; i++) {
    m.bulkProgress = i;
    render();
    const c = approved[i];
    try {
      const result = await invokeEdgeFunction('create-stripe-invoice', {
        clientId: invoiceClientId(c.clientName),
        clientName: c.clientName,
        month: m.month,
        entryIds: c.entries.map(e => e.id),
      });
      for (const entry of c.entries) {
        entry.paidStatus = 'Draft';
        entry.invoice = result.invoiceId || '';
        entry.stripeInvoiceId = result.invoiceId || '';
      }
      await finalizeForBulk(m, c.clientName, result.invoiceId, c.entries, result.lineItems, result.paymentTerms || 'Net 7');
    } catch (e) {
      m.bulkResults.push({ clientName: c.clientName, error: e.message });
    }
  }

  startBulkReview(m);
};

function bulkAdvanceEmail(m) {
  const results = m.bulkResults.filter(r => !r.error);
  m.bulkReviewIndex++;
  m._bulkEmailInit = false;
  if (m.bulkReviewIndex >= results.length) {
    m.step = 'bulkDone';
  }
  render();
}

window.invoiceBulkBackEmail = () => {
  const m = state.invoiceModal;
  if (!m) return;
  m.bulkReviewIndex = Math.max(0, m.bulkReviewIndex - 1);
  m._bulkEmailInit = false;
  render();
};

window.invoiceBulkReviewUnsent = () => {
  const m = state.invoiceModal;
  if (!m) return;
  const results = m.bulkResults.filter(r => !r.error);
  m.bulkReviewIndex = Math.max(0, results.findIndex(r => !r.emailSent));
  m._bulkEmailInit = false;
  m.step = 'bulkReview';
  render();
};

window.invoiceBulkSendEmail = async () => {
  const m = state.invoiceModal;
  if (!m || m.bulkSending) return;
  const results = m.bulkResults.filter(r => !r.error);
  const r = results[m.bulkReviewIndex];
  if (!r) return;

  m.emailBody = document.getElementById('invoice-email-body')?.value || m.emailBody || '';
  m.bulkSending = true;
  render();

  try {
    const payload = {
      action: 'send_invoice_email',
      clientId: invoiceClientId(r.clientName),
      clientName: r.clientName,
      month: m.month,
      emailBody: m.emailBody,
      paymentLink: r.hostedInvoiceUrl,
      invoiceId: r.invoiceId,
      amountDue: r.totalCents,
      currency: r.currency,
    };
    if (m.emailTo) payload.toOverride = m.emailTo;
    if (m.emailCc) payload.ccOverride = m.emailCc;
    if (r.emailSent || wasEmailed(r.invoiceId)) payload.resend = true;
    const result = await sendInvoiceRequest(payload);
    r.emailSent = true;
    markEmailed(r.invoiceId);
    if (result.alreadySent) {
      notSentAgain(r.clientName, result);
      m.bulkSending = false;
      render();
      return;
    }
  } catch (e) {
    // Stay on this client so the send can be retried or fixed.
    alert(`Email failed for ${r.clientName}: ${e.message}`);
    m.bulkSending = false;
    render();
    return;
  }

  m.bulkSending = false;
  bulkAdvanceEmail(m);
};

window.invoiceBulkSkipEmail = () => {
  const m = state.invoiceModal;
  if (!m) return;
  bulkAdvanceEmail(m);
};
