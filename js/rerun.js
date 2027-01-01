// ═══════════════════════════════════════════════════════════
// NURTURE — Two-bucket nurture pipeline (Not Now + Service Area Taken)
// ═══════════════════════════════════════════════════════════
import { dealIndustry, INDUSTRIES } from './deal-industry.js?v=20270101210000';
import { state, store, pendingWrites } from './app.js?v=20270101210000';
import { render } from './render.js?v=20270101210000';
import { sbGetRerunQueue, sbAddToRerun, sbUpdateRerunItem, sbUpdateRerunStatus, sbUpdateDeal, sbUpdateActivity, archiveDealNow, camelToSnake, normalizeRow, invokeEdgeFunction } from './api.js?v=20270101210000';
import { esc, getToday, fmtDate, svgIcon } from './utils.js?v=20270101210000';
import { registerActions } from './delegate.js?v=20270101210000';
import { statCard, filterSelect, modalWrap, modalHeader, modalFooter } from './html-helpers.js?v=20270101210000';
import { NURTURE_NOT_NOW_SEQUENCE, ACQUISITION_STAGES, MANUAL_OUTREACH_OWNER } from './config.js?v=20270101210000';
import { isAdmin, getOwnerNameForDeal, getOwnerColor, loadAssignableUsers } from './auth.js?v=20270101210000';
import { dealHadDemo } from './demo-tracker.js?v=20270101210000';
import { loadJourneys, journeyFor } from './archive-journey.js?v=20270101210000';
import { assignReactivationSequence } from './activities.js?v=20270101210000';
import { renderManualReactivation } from './nurture-manual.js?v=20270101210000';
import { requestTrackerRemoval } from './tracker-removal.js?v=20270101210000';
import { readKept, writeKept, dropKept } from './kept-data.js?v=20270101210000';
import { ARCHIVE_PAGE, archivePage } from './archive-page.js?v=20270101210000';

// ─── Data Loading ───

export async function loadNurtureData() {
  state.rerunLoading = true;
  render();
  try {
    const queue = await sbGetRerunQueue();
    if (Array.isArray(queue)) state.rerunQueue = queue.map(normalizeRow);
  } catch (e) { console.warn('Failed to load nurture data:', e); }
  state.rerunLoading = false;
  render();
}

// A lead who sat through a full demo and said "not right now" is a different
// animal from one who said it to a cold email, and by the time they resurface
// months later nothing on the row remembers which. Hence the chip.
export function demoHeldChip(dealId) {
  if (!dealHadDemo(dealId)) return '';
  return `<span title="Sat through a full demo — much higher intent than an email &quot;not now&quot;" style="display:inline-block;padding:1px 5px;border-radius:3px;font-size:9px;font-weight:700;letter-spacing:.03em;background:#ede9fe;color:#6d28d9;border:1px solid #c4b5fd;vertical-align:middle;margin-left:5px">DEMO HELD</span>`;
}

// ─── Drawing ───

// Each long table draws a page at a time (as the Archive does), each with its own size, kept in state.nurtureShown.
// Counts and exports use the whole list.
export function nurturePage(table, list) {
  return archivePage(list, '', state.nurtureShown[table]);
}

export function nurtureMoreHtml(table, { rows, total, more }) {
  if (!more) return '';
  return `<div style="padding:10px;text-align:center;font-size:12px;color:var(--text-muted)">Showing ${rows.length} of ${total}.
    <button class="btn btn-ghost" data-action="nurtureShowMore" data-table="${table}" style="font-size:12px;padding:4px 12px;margin-left:4px">Show ${more} more</button></div>`;
}

const firstPages = () => { state.nurtureShown = {}; };

// While a list is being built, deals are looked up in one Map instead of searching state.deals for every row.
let _dealMap = null;
export function dealById(id) {
  return _dealMap ? _dealMap.get(String(id)) : state.deals.find(d => String(d.id) === String(id));
}
function withDealMap(build) {
  const outer = _dealMap;
  _dealMap ||= new Map(state.deals.map(d => [String(d.id), d]));
  try { return build(); } finally { _dealMap = outer; }
}

// ─── Filter / Helper Functions ───

export function getNurtureItems(bucket) {
  return state.rerunQueue.filter(r =>
    (r.status || '').toLowerCase() === 'active' &&
    (r.bucket || '').toLowerCase() === bucket.toLowerCase()
  );
}

/** The Nurture industry filter: the deal's own vertical, else its campaign name. True when no filter is set. */
export function matchesNurtureIndustry(dealId, campaignName) {
  if (!state.nurtureFilterIndustry) return true;
  const deal = dealById(dealId);
  return dealIndustry({ vertical: deal?.vertical, campaignName: deal?.campaignName || campaignName }) === state.nurtureFilterIndustry;
}

export function getFilteredNurtureItems() {
  let items = state.rerunQueue.filter(r => (r.status || '').toLowerCase() === 'active' && matchesNurtureIndustry(r.dealId, r.campaignName));
  if (state.nurtureFilterBucket) {
    items = items.filter(r => (r.bucket || '').toLowerCase() === state.nurtureFilterBucket.toLowerCase());
  }
  if (state.nurtureFilterCampaign) {
    items = items.filter(r => r.campaignName === state.nurtureFilterCampaign);
  }
  return items;
}

export function getNurtureCampaigns() {
  const campaigns = new Set();
  state.rerunQueue.forEach(r => {
    if ((r.status || '').toLowerCase() === 'active' && r.campaignName) {
      campaigns.add(r.campaignName);
    }
  });
  return [...campaigns].sort();
}

export function getDueNurtureItems() {
  const today = getToday();
  return getNurtureItems('not_now').filter(r => r.followUpDate && r.followUpDate <= today);
}

// Manual follow-up (whoever owns it): held a disco, held or missed a demo, or
// owned by MANUAL_OUTREACH_OWNER. Everything else in Not Now is the automation
// pool — kept in the queue, dated or not, for the reactivation campaign.
// The disco/demo history comes from the pipeline_leads ledger, loaded once.
let _journeysRequested = false;
function ensureJourneysLoaded() {
  if (_journeysRequested) return;
  _journeysRequested = true;
  loadJourneys(true).then(render);
}

function hadDemoOrNoShow(dealId) {
  return state.demoEntries.some(e => String(e.dealId) === String(dealId) && /^(Showed|No-Show)/.test(e.showStatus || ''));
}

export function needsManualOutreach(item) {
  ensureJourneysLoaded();
  if (hadDemoOrNoShow(item.dealId) || journeyFor(item.dealId).hadMeeting) return true;
  const deal = dealById(item.dealId);
  return !!deal && getOwnerNameForDeal(deal) === MANUAL_OUTREACH_OWNER;
}

function getManualDueItems() {
  return getDueNurtureItems().filter(needsManualOutreach);
}

function getAutomationPool() {
  return getNurtureItems('not_now').filter(r => !needsManualOutreach(r));
}

// ─── Core Functions ───

export async function updateNurtureStatus(id, newStatus) {
  const item = state.rerunQueue.find(r => r.id === id);
  if (item) item.status = newStatus;
  render();
  pendingWrites.value++;
  try { await sbUpdateRerunStatus(id, newStatus); }
  finally { pendingWrites.value--; }
}

export async function addToNurture(dealId, bucket, followUpDate, note, blockedByClient) {
  const deal = state.deals.find(d => String(d.id) === String(dealId));
  if (!deal) return null;

  // Check for existing nurture entry for this deal
  const existing = state.rerunQueue.find(r => String(r.dealId) === String(dealId) && (r.status || '').toLowerCase() === 'active');
  if (existing) {
    // Update existing entry
    existing.bucket = bucket;
    existing.followUpDate = followUpDate || '';
    existing.notes = note || '';
    existing.blockedByClient = blockedByClient || '';
    existing.status = 'active';
    render();
    pendingWrites.value++;
    try {
      await sbUpdateRerunItem(existing.id, camelToSnake({
        bucket,
        followUpDate: followUpDate || null,
        notes: note || '',
        blockedByClient: blockedByClient || null,
        status: 'active'
      }));
    } finally { pendingWrites.value--; }
    return existing;
  }

  // Create new entry
  const data = {
    dealId: deal.id,
    dealName: deal.company || deal.contact || 'Unknown',
    email: deal.email || '',
    location: deal.location || '',
    state: deal.state || '',
    city: deal.city || '',
    campaignName: deal.campaignName || '',
    stage: deal.stage || '',
    bucket,
    followUpDate: followUpDate || null,
    notes: note || '',
    blockedByClient: blockedByClient || null,
    status: 'active'
  };

  pendingWrites.value++;
  try {
    const resp = await sbAddToRerun(camelToSnake(data));
    if (resp && resp.id) {
      const newItem = { ...data, id: resp.id, queuedAt: new Date().toISOString() };
      store.addRerunItem(newItem, { silent: true });
      return newItem;
    }
  } finally { pendingWrites.value--; }
  return null;
}

export function createNurtureSequence(dealId, followUpDate) {
  if (!window.addActivity) return;
  const deal = state.deals.find(d => String(d.id) === String(dealId));
  const contactName = deal?.contact || deal?.company || '';
  const baseDate = followUpDate ? new Date(followUpDate + 'T00:00:00') : new Date();
  for (const step of NURTURE_NOT_NOW_SEQUENCE) {
    const dueDate = new Date(baseDate);
    dueDate.setDate(dueDate.getDate() + step.dayOffset);
    const dueDateStr = dueDate.getFullYear() + '-' +
      String(dueDate.getMonth() + 1).padStart(2, '0') + '-' +
      String(dueDate.getDate()).padStart(2, '0');
    window.addActivity(dealId, {
      type: step.type,
      subject: contactName ? `${step.subject} with ${contactName}` : step.subject,
      dueDate: dueDateStr,
      dayLabel: 'Nurture'
    });
  }
}

export function clearDealActivities(dealId) {
  const activities = (state.activities || []).filter(a => String(a.dealId) === String(dealId) && !a.done);
  const now = new Date().toISOString();
  for (const act of activities) {
    act.done = true;
    act.completedAt = now;
    pendingWrites.value++;
    sbUpdateActivity(act.id, camelToSnake({ done: true, completedAt: now }))
      .catch(e => console.error('Failed to clear activity:', e))
      .finally(() => { pendingWrites.value--; });
  }
}

// ─── CSV Export ───

export function exportNurtureForSmartlead() {
  if (!isAdmin()) return;
  const items = getNurtureItems('service_area_taken');
  if (!items.length) { alert('No Service Area Taken items to export.'); return; }
  downloadNurtureCsv(items, 'nurture_sat_smartlead.csv');
}

// Not Now leads with no disco/demo history and not owned by the manual owner —
// the list the automated reactivation sequence takes over.
export function exportAutomationPool() {
  if (!isAdmin()) return;
  const items = getAutomationPool();
  if (!items.length) { alert('No leads in the automation pool.'); return; }
  downloadNurtureCsv(items, 'nurture_automation_pool.csv');
}

function downloadNurtureCsv(items, filename) {
  const headers = ['email', 'first_name', 'last_name', 'company_name', 'website', 'location', 'custom1', 'custom2'];
  const rows = items.map(r => {
    const nameParts = (r.dealName || '').split(' ');
    return [
      r.email || '', nameParts[0] || '', nameParts.slice(1).join(' ') || '',
      r.dealName || '', '', r.location || '', r.campaignName || '', r.stage || ''
    ];
  });

  let csv = headers.join(',') + '\n';
  for (const row of rows) {
    csv += row.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',') + '\n';
  }

  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// ─── Urgency Badge Helper ───

export function getUrgencyBadge(followUpDate, today) {
  if (!followUpDate) return { label: '', color: '#6b7280', bg: '#f3f4f6' };
  const followUp = followUpDate;
  if (followUp > today) {
    return { label: 'Upcoming', color: '#16a34a', bg: '#f0fdf4' };
  }
  if (followUp === today) {
    return { label: 'Due today', color: '#d97706', bg: '#fffbeb' };
  }
  const diffDays = Math.floor((new Date(today) - new Date(followUp)) / 86400000);
  if (diffDays <= 3) return { label: `${diffDays}d overdue`, color: '#ea580c', bg: '#fff7ed' };
  return { label: `${diffDays}d overdue`, color: '#dc2626', bg: '#fef2f2' };
}

// ─── Blocked-by Client (Service Area Taken) ───

// Which client's service area is blocking this lead. Editable inline so the
// existing backlog can be filled in while working the list. When that client
// is inactive the area has freed up, so the lead is reactivatable now — that
// is the whole point of recording it.
function blockedByCell(r) {
  const current = r.blockedByClient || '';
  const client = state.clients.find(c => String(c.name) === String(current));
  const churned = client && String(client.status) === 'inactive';
  const opts = [...state.clients]
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .map(c => `<option value="${esc(c.name)}" ${current === c.name ? 'selected' : ''}>${esc(c.name)}${String(c.status) === 'inactive' ? ' (churned)' : ''}</option>`)
    .join('');
  const badge = churned
    ? `<div style="font-size:9px;font-weight:700;color:#dc2626;margin-top:2px">AREA FREED — reactivate</div>`
    : '';
  return `<select data-action="setBlockedByClient" data-id="${esc(r.id)}"
    style="font-size:11px;padding:2px 4px;border:1px solid var(--border);border-radius:4px;font-family:var(--font);max-width:150px;${churned ? 'border-color:#dc2626;color:#dc2626;font-weight:600' : ''}">
    <option value="">— not set —</option>${opts}</select>${badge}`;
}

export function setBlockedByClient(rerunId, clientName) {
  const item = state.rerunQueue.find(r => String(r.id) === String(rerunId));
  if (!item) return;
  item.blockedByClient = clientName;
  render();
  pendingWrites.value++;
  sbUpdateRerunItem(rerunId, camelToSnake({ blockedByClient: clientName || null }))
    .catch(e => console.error('Set blocked-by client failed:', e))
    .finally(() => { pendingWrites.value--; });
}

// ─── Owner Chip ───

// Colour-coded owner selector for a nurture row. Reuses the same ownerOverride
// field and colour source as the deal modal, so a person looks identical here
// and everywhere else in the CRM. Falls back to read-only text while the
// assignable-user list is still loading.
export function ownerChip(deal, dealId) {
  if (!deal) return '';
  const name = getOwnerNameForDeal(deal);
  const style = getOwnerColor(name);
  // getOwnerColor returns { label, bg, fg } — not { color, border }.
  const css = style
    ? `background:${style.bg};color:${style.fg};border:1px solid ${style.fg}33`
    : 'background:#f3f4f6;color:#6b7280;border:1px solid #e5e7eb';

  if (!state.assignableUsers.length) {
    return `<span style="font-size:10px;font-weight:600;padding:2px 6px;border-radius:4px;flex-shrink:0;${css}">${esc(name || 'Unassigned')}</span>`;
  }

  const opts = state.assignableUsers
    .map(u => `<option value="${esc(u.name)}" ${name === u.name ? 'selected' : ''}>${esc(u.name)}</option>`)
    .join('');
  return `<select data-action="setNurtureOwner" data-deal-id="${esc(dealId)}" title="Owner"
    style="font-size:10px;font-weight:600;padding:2px 4px;border-radius:4px;flex-shrink:0;cursor:pointer;font-family:var(--font);${css}">
    <option value="" ${!name ? 'selected' : ''}>Unassigned</option>${opts}</select>`;
}

// Mirrors changeDealOwner in deal-modal.js — same field, same write path.
export function setNurtureOwner(dealId, ownerName) {
  const deal = state.deals.find(d => String(d.id) === String(dealId));
  if (!deal) return;
  deal.ownerOverride = ownerName;
  render();
  pendingWrites.value++;
  sbUpdateDeal(dealId, camelToSnake({ ownerOverride: ownerName }))
    .catch(e => console.error('Set nurture owner failed:', e))
    .finally(() => { pendingWrites.value--; });
}

// ─── Due Today Dropdown (Acquisition Pipeline) ───

// Which due items this browser has already seen in the open dropdown. Only
// drives the "new" highlight on the chip, so losing it just re-lights the chip.
const NURTURE_SEEN_KEY = 'nurtureSeenDueIds';

function readSeenDueIds() {
  try { return new Set(JSON.parse(readKept(NURTURE_SEEN_KEY) || '[]')); }
  catch { return new Set(); }
}

function markDueIdsSeen(items) {
  try { writeKept(NURTURE_SEEN_KEY, JSON.stringify(items.map(r => String(r.id)))); }
  catch { /* storage blocked — chip just stays lit */ }
}

// Compact chip for the top alert strip. A click opens Nurture → Manual (the
// dropdown copy of that list was removed 2026-11-15; renderNurtureDropdown now
// returns '' — restore by reverting that commit).
export function renderDueTodayBanner() {
  const dueItems = withDealMap(getManualDueItems);
  if (!dueItems.length) return '';
  const seen = readSeenDueIds();
  const unseen = dueItems.filter(r => !seen.has(String(r.id))).length;
  const lit = unseen > 0;
  const css = lit
    ? 'background:#f59e0b;color:#fff;border:1px solid #d97706;box-shadow:0 0 0 3px #fde68a'
    : 'background:#fffbeb;color:#92400e;border:1px solid #fde68a';
  return `<button class="btn" data-action="openNurtureFromChip" title="Open Nurture → Manual"
    style="font-size:11px;font-weight:700;padding:3px 10px;border-radius:12px;white-space:nowrap;display:inline-flex;align-items:center;gap:4px;${css}">
    ${svgIcon('bell', 11)} Nurture due (${dueItems.length})${lit ? ` · ${unseen} new` : ''}</button>`;
}

export function renderNurtureDropdown() {
  return ''; // removed 2026-11-15: the chip opens the Nurture tab instead
  if (!state._nurtureDropdownOpen) return '';
  const dueItems = getManualDueItems();
  if (!dueItems.length) return '';

  // The owner picker needs assignableUsers, which loads lazily. The dropdown can
  // render before any deal modal has opened, so pull the list here too. Until
  // it arrives the chip falls back to plain text (see ownerChip above).
  if (state.assignableUsers.length === 0 && !state._loadingAssignableUsers) {
    state._loadingAssignableUsers = true;
    loadAssignableUsers().then(() => { state._loadingAssignableUsers = false; render(); })
      .catch(() => { state._loadingAssignableUsers = false; });
  }

  const today = getToday();
  let h = `<div style="position:relative;z-index:60"><div class="nurture-banner" style="position:absolute;top:4px;left:16px;width:min(820px,calc(100vw - 32px));max-height:60vh;overflow-y:auto;padding:10px 14px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.15)">
    <div style="display:flex;align-items:center;justify-content:space-between;font-weight:700;font-size:12px;margin-bottom:6px;color:#92400e">
      <span>${svgIcon('bell', 12)} Nurture Follow-ups Due — manual outreach (${dueItems.length})</span>
      <span style="display:flex;gap:4px">
        <button class="btn btn-ghost" data-action="openManualReactivation" style="font-size:11px;padding:1px 8px">Open Manual tab</button>
        <button class="btn btn-ghost" data-action="toggleNurtureDropdown" style="font-size:11px;padding:1px 8px">Close</button>
      </span>
    </div>`;

  for (const item of dueItems) {
    const { label: urgencyLabel, color: urgencyColor } = getUrgencyBadge(item.followUpDate, today);

    const dealActivities = state.activities.filter(a =>
      String(a.dealId) === String(item.dealId) && !a.done && (a.dayLabel || '').toLowerCase() === 'nurture'
    );
    const nextTask = dealActivities.length > 0
      ? `${dealActivities[0].type}: ${dealActivities[0].subject}`
      : 'Re-engagement follow-up';

    const deal = state.deals.find(d => String(d.id) === String(item.dealId));
    const phone = deal?.phone || deal?.mobilePhone || '';

    h += `<div style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid #fde68a">
      <span style="font-size:10px;font-weight:700;color:${urgencyColor};min-width:60px">${esc(urgencyLabel)}</span>
      <span style="font-weight:600;font-size:11px;min-width:120px;cursor:pointer" data-action="openNurtureDeal" data-id="${esc(item.dealId)}">${esc(item.dealName || 'Unknown')}${demoHeldChip(item.dealId)}</span>
      <span style="font-size:10px;color:var(--text-muted);flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(nextTask)}</span>
      ${ownerChip(deal, item.dealId)}
      <div style="display:flex;gap:3px;flex-shrink:0">
        ${phone ? `<a href="tel:${esc(phone)}" class="btn" style="font-size:10px;padding:2px 6px;background:#eff6ff;color:#2563eb;border:1px solid #bfdbfe;text-decoration:none;display:inline-flex;align-items:center;gap:2px" title="Call ${esc(phone)}">${svgIcon('phone', 10)} Call</a>` : ''}
        <button class="btn" style="font-size:10px;padding:2px 6px;background:#ecfdf5;color:#059669;border:1px solid #a7f3d0;display:inline-flex;align-items:center;gap:2px" data-action="completeNurtureActivity" data-deal-id="${esc(item.dealId)}" title="Complete">${svgIcon('check', 10)} Done</button>
        <button class="btn" style="font-size:10px;padding:2px 6px;background:#fef3c7;color:#d97706;border:1px solid #fde68a;display:inline-flex;align-items:center;gap:2px" data-action="snoozeNurtureDeal" data-id="${esc(item.id)}" data-deal-id="${esc(item.dealId)}" title="Snooze">${svgIcon('clock', 10)} Snooze</button>
        <button class="btn" style="font-size:10px;padding:2px 6px;background:#ede9fe;color:#7c3aed;border:1px solid #c4b5fd;display:inline-flex;align-items:center;gap:2px" data-action="reactivateNurtureDeal" data-id="${esc(item.id)}" data-deal-id="${esc(item.dealId)}" title="Re-activate">${svgIcon('refresh', 10)} Reactivate</button>
      </div>
    </div>`;
  }

  h += `</div></div>`;
  return h;
}

// ─── Main Nurture Tab ───

// Reactivation is split in two: leads a person works by hand (Manual) and
// leads the SmartLead sequence takes over (Automated). needsManualOutreach()
// decides which side a lead is on, so it only ever shows up in one.
function nurtureSubTabBar(view) {
  const btn = (id, label) => `<button data-action="switchNurtureView" data-view="${id}" style="padding:4px 14px;font-size:11px;font-weight:600;font-family:var(--font);cursor:pointer;border:1px solid ${view === id ? 'var(--purple)' : 'var(--border)'};border-radius:6px;background:${view === id ? '#f3e8ff' : '#fff'};color:${view === id ? 'var(--purple)' : 'var(--text-muted)'}">${label}</button>`;
  return `<div style="display:flex;gap:6px;margin-bottom:12px;align-items:center">${btn('manual', 'Manual')}${btn('automated', 'Automated')}
    <span style="margin-left:auto">${filterSelect('nurtureFilterIndustry', 'All industries', INDUSTRIES, state.nurtureFilterIndustry)}</span></div>`;
}

export function renderNurtureTab() {
  return withDealMap(buildNurtureTab);
}

function buildNurtureTab() {
  const view = state.nurtureSubTab === 'automated' ? 'automated' : 'manual';
  let h = `<div class="rerun-container">${nurtureSubTabBar(view)}`;
  h += view === 'manual' ? renderManualReactivation() : renderAutomatedNurture();
  h += `</div>`;

  // Modals
  if (state._nurtureEntryDealId) {
    h += renderNurtureEntryModal(state._nurtureEntryDealId);
  }
  if (state._showReactivateModal) {
    h += renderReactivateModal(state._reactivateNurtureId, state._reactivateDealId);
  }
  if (state._showSnoozeModal) {
    h += renderSnoozeModal(state._snoozeNurtureId, state._snoozeDealId);
  }

  return h;
}

function renderAutomatedNurture() {
  const notNowItems = getFilteredNurtureItems().filter(r => (r.bucket || '').toLowerCase() === 'not_now' && !needsManualOutreach(r));
  const satItems = getFilteredNurtureItems().filter(r => (r.bucket || '').toLowerCase() === 'service_area_taken');
  const campaigns = getNurtureCampaigns();

  let h = `<div class="rerun-stat-cards">
      ${statCard('Automation Pool', getAutomationPool().length, '#6b7280')}
      ${statCard('Service Area Taken', getNurtureItems('service_area_taken').length, '#f97316')}
    </div>

    <div class="rerun-filters">
      ${filterSelect('nurtureFilterCampaign', 'All Campaigns', campaigns, state.nurtureFilterCampaign)}
      ${filterSelect('nurtureFilterBucket', 'All Buckets', ['not_now', 'service_area_taken'], state.nurtureFilterBucket)}
      <span style="font-size:11px;color:var(--text-muted);margin-left:auto">${notNowItems.length + satItems.length} active items</span>
    </div>`;

  if (state.rerunLoading) {
    h += `<div class="rerun-empty">Loading nurture data...</div>`;
  } else {
    // ── Not Now Section ──
    h += `<div style="margin-top:20px">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
        <h4 style="font-size:13px;font-weight:700;color:var(--text-primary);margin:0">Not Now — automation pool (${notNowItems.length})</h4>
        ${isAdmin() ? `<button class="btn btn-ghost" style="font-size:10px;padding:2px 10px;background:#f3f4f6;color:#374151;border:1px solid #d1d5db" data-action="exportAutomationPool">${svgIcon('upload', 10)} Export automation pool</button>` : ''}
      </div>`;

    if (notNowItems.length === 0) {
      h += `<div class="rerun-empty" style="padding:16px">No &ldquo;Not Now&rdquo; items.</div>`;
    } else {
      h += `<table class="rerun-table">
        <thead><tr>
          <th>Company</th><th>Contact</th><th>Campaign / Market</th><th>Follow-up Date</th><th>Status</th><th>Note</th><th title="Set to Aidan Hutchinson to move a lead to Manual">Owner</th><th></th>
        </tr></thead><tbody>`;

      const today = getToday();
      const page = nurturePage('pool', notNowItems);
      for (const r of page.rows) {
        const followUp = r.followUpDate || '';
        const badge = getUrgencyBadge(followUp, today);
        const statusLabel = badge.label || 'Scheduled';
        const statusColor = badge.label ? badge.color : '#6b7280';

        h += `<tr>
          <td style="font-weight:600;cursor:pointer" data-action="openNurtureDeal" data-id="${esc(r.dealId)}">${esc(r.dealName || r.company || '')}${demoHeldChip(r.dealId)}</td>
          <td style="color:var(--text-muted)">${esc(r.email || '')}</td>
          <td>${esc(r.campaignName || '')}</td>
          <td style="font-weight:600">${esc(followUp ? fmtDate(followUp) : '-')}</td>
          <td><span style="font-size:11px;font-weight:600;color:${statusColor}">${statusLabel}</span></td>
          <td style="color:var(--text-muted);font-size:11px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.notes || '')}">${esc(r.notes || '')}</td>
          <td>${ownerChip(dealById(r.dealId), r.dealId)}</td>
          <td style="white-space:nowrap">
            <button class="btn" style="font-size:10px;padding:2px 8px;background:#ede9fe;color:#7c3aed;border:1px solid #c4b5fd" data-action="reactivateNurtureDeal" data-id="${esc(r.id)}" data-deal-id="${esc(r.dealId)}">Re-activate</button>
            <button class="btn" style="font-size:10px;padding:2px 8px;background:#fef3c7;color:#d97706;border:1px solid #fde68a" data-action="snoozeNurtureDeal" data-id="${esc(r.id)}" data-deal-id="${esc(r.dealId)}">Snooze</button>
            <button class="btn" style="font-size:10px;padding:2px 8px;background:#fef2f2;color:#dc2626;border:1px solid #fecaca" data-action="archiveNurtureDeal" data-id="${esc(r.id)}" data-deal-id="${esc(r.dealId)}">Archive</button>
          </td>
        </tr>`;
      }
      h += `</tbody></table>${nurtureMoreHtml('pool', page)}`;
    }
    h += `</div>`;

    // ── Service Area Taken Section ──
    h += `<div style="margin-top:24px">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
        <h4 style="font-size:13px;font-weight:700;color:var(--text-primary);margin:0">Service Area Taken (${satItems.length})</h4>
        ${isAdmin() ? `<button class="btn btn-ghost" style="font-size:10px;padding:2px 10px;background:#ecfdf5;color:var(--purple);border:1px solid #a7f3d0" data-action="exportNurtureSmartlead">${svgIcon('upload', 10)} Export for SmartLead</button>` : ''}
      </div>`;

    if (satItems.length === 0) {
      h += `<div class="rerun-empty" style="padding:16px">No &ldquo;Service Area Taken&rdquo; items.</div>`;
    } else {
      const allSelected = state.satSelectAll || (satItems.length > 0 && satItems.every(r => state.satSelected.has(r.id)));

      h += `<table class="rerun-table">
        <thead><tr>
          <th style="width:30px"><input type="checkbox" data-action="toggleAllSAT" ${allSelected ? 'checked' : ''}></th>
          <th>Company</th><th>Contact</th><th>Blocked by</th><th>Date Added</th><th>Note</th><th></th>
        </tr></thead><tbody>`;

      const page = nurturePage('taken', satItems);
      for (const r of page.rows) {
        const checked = state.satSelected.has(r.id);
        h += `<tr>
          <td><input type="checkbox" data-action="toggleSATSelect" data-id="${esc(r.id)}" ${checked ? 'checked' : ''}></td>
          <td style="font-weight:600;cursor:pointer" data-action="openNurtureDeal" data-id="${esc(r.dealId)}">${esc(r.dealName || r.company || '')}${demoHeldChip(r.dealId)}</td>
          <td style="color:var(--text-muted)">${esc(r.email || '')}</td>
          <td>${blockedByCell(r)}</td>
          <td style="color:var(--text-muted)">${esc(r.queuedAt ? fmtDate(r.queuedAt.split('T')[0]) : '-')}</td>
          <td style="color:var(--text-muted);font-size:11px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.notes || '')}">${esc(r.notes || '')}</td>
          <td style="white-space:nowrap">
            <button class="btn" style="font-size:10px;padding:2px 8px;background:#ede9fe;color:#7c3aed;border:1px solid #c4b5fd" data-action="reactivateNurtureDeal" data-id="${esc(r.id)}" data-deal-id="${esc(r.dealId)}">Re-activate</button>
            <button class="btn" style="font-size:10px;padding:2px 8px;background:#fef2f2;color:#dc2626;border:1px solid #fecaca" data-action="archiveNurtureDeal" data-id="${esc(r.id)}" data-deal-id="${esc(r.dealId)}">Archive</button>
          </td>
        </tr>`;
      }
      h += `</tbody></table>${nurtureMoreHtml('taken', page)}`;

      // Bulk action bar
      if (state.satSelected.size > 0) {
        h += `<div style="margin-top:8px;padding:8px 12px;background:#f5f3ff;border:1px solid #c4b5fd;border-radius:6px;display:flex;align-items:center;gap:10px">
          <span style="font-size:11px;font-weight:600;color:#7c3aed">${state.satSelected.size} selected</span>
          <button class="btn" style="font-size:10px;padding:3px 10px;background:#7c3aed;color:#fff;border:none;border-radius:4px" data-action="bulkReactivateSAT">Re-activate Selected</button>
        </div>`;
      }
    }
    h += `</div>`;
  }

  return h;
}

// ─── Nurture Entry Modal ───

// The modal lives inside #app, so every background re-render (realtime, the
// 2-min sync, the visibilitychange re-sync) rebuilds its fields from default
// markup — wiping a typed note and snapping a picked date back to +90d. The
// three fields are therefore held in state, not in the DOM, and mirrored to
// localStorage so a reload mid-entry doesn't lose the draft either.
const NURTURE_DRAFT_KEY = 'tht_nurture_draft';
const NURTURE_DRAFT_MAX_AGE = 7 * 86400000;

function nurtureDraftId() {
  return state._nurtureEntryBulk ? 'bulk' : String(state._nurtureEntryDealId || '');
}

function readNurtureDraft() {
  try {
    const raw = JSON.parse(readKept(NURTURE_DRAFT_KEY) || 'null');
    if (!raw || raw.id !== nurtureDraftId()) return null;
    if (Date.now() - (raw.savedAt || 0) > NURTURE_DRAFT_MAX_AGE) return null;
    return raw;
  } catch { return null; }
}

function writeNurtureDraft() {
  try {
    writeKept(NURTURE_DRAFT_KEY, JSON.stringify({
      id: nurtureDraftId(),
      savedAt: Date.now(),
      bucket: state._nurtureEntryBucket || null,
      date: state._nurtureEntryDate || null,
      note: state._nurtureEntryNote || null,
      blockedBy: state._nurtureEntryBlockedBy || null,
    }));
  } catch { /* private mode / quota — the in-memory state still holds */ }
}

export function clearNurtureDraft() {
  state._nurtureEntryBucket = null;
  state._nurtureEntryDate = null;
  state._nurtureEntryNote = null;
  state._nurtureEntryBlockedBy = null;
  dropKept(NURTURE_DRAFT_KEY);
}

function closeNurtureEntry() {
  state._nurtureEntryDealId = null;
  state._nurtureEntryFromDemo = false;
  state._nurtureEntryBulk = false;
  state._bulkNurtureIds = null;
  clearNurtureDraft();
}

// Called when the modal opens: rehydrate anything a reload left behind.
function restoreNurtureDraft() {
  const draft = readNurtureDraft();
  if (!draft) return;
  if (state._nurtureEntryBucket == null) state._nurtureEntryBucket = draft.bucket;
  if (state._nurtureEntryDate == null) state._nurtureEntryDate = draft.date;
  if (state._nurtureEntryNote == null) state._nurtureEntryNote = draft.note;
  if (state._nurtureEntryBlockedBy == null) state._nurtureEntryBlockedBy = draft.blockedBy;
}

export function renderNurtureEntryModal(dealId) {
  // The modal is opened from five places (deal modal, drag-to-Nurture, demo
  // tracker, disco outcome, bulk action); this is the one point they all pass
  // through, so it's where a draft left by a reload gets rehydrated. Idempotent
  // — it only fills fields the user hasn't already set this session.
  restoreNurtureDraft();
  const deal = state.deals.find(d => String(d.id) === String(dealId));
  const isBulk = !!state._nurtureEntryBulk;
  const bulkCount = isBulk ? (state._bulkNurtureIds || []).length : 0;
  const dealName = isBulk ? `${bulkCount} deal${bulkCount !== 1 ? 's' : ''}` : (deal ? (deal.company || deal.contact || 'Unknown') : 'Unknown');
  const defaultDate = new Date(Date.now() + 90 * 86400000);
  const defaultDateStr = defaultDate.getFullYear() + '-' +
    String(defaultDate.getMonth() + 1).padStart(2, '0') + '-' +
    String(defaultDate.getDate()).padStart(2, '0');
  const selectedBucket = state._nurtureEntryBucket || 'not_now';
  const showDate = selectedBucket === 'not_now';
  // Values come from state, never from whatever the last render left in the DOM.
  const dateValue = state._nurtureEntryDate || defaultDateStr;
  const noteValue = state._nurtureEntryNote || '';
  const blockedValue = state._nurtureEntryBlockedBy || '';
  // Opened straight off a "Not Right Now" demo outcome, so the answers are known.
  const fromDemo = !!state._nurtureEntryFromDemo;
  // The Reason dropdown was removed 2026-09-04 (Lars): the sales pipeline now
  // captures why a lead leaves through the stage-aware removal picker.

  let body = modalHeader('Move to Nurture', 'closeNurtureModal');
  body += `<div class="modal-body">
    <p style="font-size:12px;color:var(--text-muted);margin-bottom:14px">Moving <strong>${esc(dealName)}</strong> to the Nurture pipeline.</p>
    ${fromDemo ? `<div style="display:flex;gap:8px;align-items:flex-start;padding:9px 11px;margin-bottom:14px;background:#f5f3ff;border:1px solid #ddd6fe;border-radius:7px">
      <span style="font-size:9px;font-weight:700;letter-spacing:.03em;background:#ede9fe;color:#6d28d9;border:1px solid #c4b5fd;border-radius:3px;padding:1px 5px;white-space:nowrap;margin-top:1px">DEMO HELD</span>
      <span style="font-size:11px;color:#5b21b6;line-height:1.4">They sat through the whole demo before saying not right now — treat this as a warm follow-up, not a cold one.</span>
    </div>` : ''}

    <div style="margin-bottom:12px">
      <label style="font-size:11px;font-weight:600;display:block;margin-bottom:4px">Bucket</label>
      <select data-action="nurtureBucketChange" style="width:100%;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
        <option value="not_now" ${selectedBucket === 'not_now' ? 'selected' : ''}>Not Now</option>
        <option value="service_area_taken" ${selectedBucket === 'service_area_taken' ? 'selected' : ''}>Service Area Taken</option>
      </select>
    </div>

    <div id="nurture-blocked-row" style="margin-bottom:12px;${showDate ? 'display:none' : ''}">
      <label style="font-size:11px;font-weight:600;display:block;margin-bottom:4px">Blocked by</label>
      <select id="nurture-blocked-by" data-action="nurtureBlockedByChange" style="width:100%;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
        <option value="" ${blockedValue === '' ? 'selected' : ''}>Which client's area? (optional)</option>
        ${[...state.clients].sort((a,b)=>String(a.name).localeCompare(String(b.name))).map(c=>`<option value="${esc(c.name)}" ${blockedValue === c.name ? 'selected' : ''}>${esc(c.name)}${String(c.status)==='inactive'?' (churned)':''}</option>`).join('')}
      </select>
      <div style="font-size:10px;color:var(--text-muted);margin-top:4px">Recording this is what lets the lead resurface when that client leaves.</div>
    </div>

    <div id="nurture-date-row" style="margin-bottom:12px;${showDate ? '' : 'display:none'}">
      <label style="font-size:11px;font-weight:600;display:block;margin-bottom:4px">Follow-up Date</label>
      <input type="date" id="nurture-follow-up-date" data-action="nurtureDateChange" value="${esc(dateValue)}" style="width:100%;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
    </div>

    <div style="margin-bottom:12px">
      <label style="font-size:11px;font-weight:600;display:block;margin-bottom:4px">Notes</label>
      <input type="text" id="nurture-note" data-action="nurtureNoteChange" placeholder="Additional notes..." value="${esc(noteValue)}" style="width:100%;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
    </div>
  </div>`;
  body += modalFooter('closeNurtureModal', 'confirmNurtureEntry', 'Move to Nurture');
  return modalWrap(body, { closeAction: 'dismissNurtureModal', width: '460px' });
}

// ─── Reactivate Modal ───

export function renderReactivateModal(nurtureId, dealId) {
  // In bulk: how many it acts on, because some of them may not be drawn.
  const n = nurtureId === '__bulk__' ? state.rerunQueue.filter(r => state.satSelected.has(r.id)).length : 1;
  let body = modalHeader('Re-activate Deal', 'closeReactivateModal');
  body += `<div class="modal-body">
    <p style="font-size:12px;color:var(--text-muted);margin-bottom:14px">Choose which Acquisition stage to return ${n > 1 ? `these ${n} leads` : 'this deal'} to. <strong>Reactivating</strong> also adds the Day 1–3 reactivation tasks, starting today.</p>
    <div style="margin-bottom:12px">
      <label style="font-size:11px;font-weight:600;display:block;margin-bottom:4px">Stage</label>
      <select id="reactivate-stage" style="width:100%;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
        ${ACQUISITION_STAGES.map(s => `<option value="${esc(s.id)}"${s.id==='Reactivating'?' selected':''}>${esc(s.label)}</option>`).join('')}
      </select>
    </div>
  </div>`;
  body += modalFooter('closeReactivateModal', 'confirmReactivate', 'Re-activate');
  return modalWrap(body, { closeAction: 'dismissReactivateModal', width: '460px' });
}

// ─── Snooze Modal ───

export function renderSnoozeModal(nurtureId, dealId) {
  const defaultDate = new Date(Date.now() + 90 * 86400000);
  const defaultDateStr = defaultDate.getFullYear() + '-' +
    String(defaultDate.getMonth() + 1).padStart(2, '0') + '-' +
    String(defaultDate.getDate()).padStart(2, '0');

  let body = modalHeader('Snooze Follow-up', 'closeSnoozeModal');
  body += `<div class="modal-body">
    <p style="font-size:12px;color:var(--text-muted);margin-bottom:14px">Set a new follow-up date for this nurture item.</p>
    <div style="margin-bottom:12px">
      <label style="font-size:11px;font-weight:600;display:block;margin-bottom:4px">New Follow-up Date</label>
      <input type="date" id="snooze-date" value="${defaultDateStr}" style="width:100%;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">
    </div>
  </div>`;
  body += modalFooter('closeSnoozeModal', 'confirmSnooze', 'Snooze');
  return modalWrap(body, { closeAction: 'dismissSnoozeModal', width: '400px' });
}

// ─── Re-activate ───

// The one path back into the sales pipeline (single, bulk and the due
// dropdown all land here). Landing in Reactivating starts the Day 1–3
// reactivation cadence, so the deal never sits there with no tasks.
async function reactivateDeal(nurtureId, dealId, stage) {
  const deal = state.deals.find(d => String(d.id) === String(dealId));
  if (deal) {
    deal.pipeline = 'Acquisition';
    deal.stage = stage;
    pendingWrites.value++;
    sbUpdateDeal(dealId, camelToSnake({ pipeline: 'Acquisition', stage }))
      .catch(e => console.error('Failed to re-activate deal:', e))
      .finally(() => { pendingWrites.value--; });
  }
  clearDealActivities(dealId);
  if (deal && stage === 'Reactivating') assignReactivationSequence(dealId);
  await updateNurtureStatus(nurtureId, 'reactivated');
}

// ─── Event Delegation Handlers ───

registerActions({
  // Blocked-by client picker on the Service Area Taken table
  setBlockedByClient(el) {
    setBlockedByClient(el.dataset.id, el.value);
  },

  // Owner picker on the nurture banner (fires on change, not click)
  setNurtureOwner(el) {
    setNurtureOwner(el.dataset.dealId, el.value);
  },

  // Filters
  nurtureFilterCampaign(el) {
    firstPages();
    state.nurtureFilterCampaign = el.value;
    render();
  },
  nurtureFilterBucket(el) {
    firstPages();
    state.nurtureFilterBucket = el.value;
    render();
  },
  nurtureFilterIndustry(el) {
    firstPages();
    state.nurtureFilterIndustry = el.value;
    render();
  },

  // Bucket change in entry modal
  nurtureBucketChange(el) {
    state._nurtureEntryBucket = el.value;
    writeNurtureDraft();
    const dateRow = document.getElementById('nurture-date-row');
    if (dateRow) dateRow.style.display = el.value === 'not_now' ? '' : 'none';
    const blockedRow = document.getElementById('nurture-blocked-row');
    if (blockedRow) blockedRow.style.display = el.value === 'service_area_taken' ? '' : 'none';
  },

  // Entry-modal fields — saved on every keystroke, never re-rendered.
  nurtureDateChange(el) {
    state._nurtureEntryDate = el.value;
    writeNurtureDraft();
  },
  nurtureNoteChange(el) {
    state._nurtureEntryNote = el.value;
    writeNurtureDraft();
  },
  nurtureBlockedByChange(el) {
    state._nurtureEntryBlockedBy = el.value;
    writeNurtureDraft();
  },

  // Nurture entry modal
  closeNurtureModal() {
    closeNurtureEntry();
    render();
  },
  dismissNurtureModal(el, e) {
    if (e.target === el) {
      closeNurtureEntry();
      render();
    }
  },
  async confirmNurtureEntry() {
    const dealId = state._nurtureEntryDealId;
    if (!dealId) return;

    // State is the source of truth — the DOM may have been rebuilt by a
    // background render since the user typed. Fall back to the live field only
    // for the date, whose default is generated at render time.
    const bucket = state._nurtureEntryBucket || 'not_now';
    const dateEl = document.getElementById('nurture-follow-up-date');
    const followUpDate = bucket === 'not_now' ? (state._nurtureEntryDate || (dateEl ? dateEl.value : '')) : '';
    const reason = '';
    const blockedByClient = bucket === 'service_area_taken' ? (state._nurtureEntryBlockedBy || '') : '';
    const noteText = state._nurtureEntryNote || '';
    // Lead the note with it so the reason is legible in the table's note column
    // and in anything exported out of the queue, not just in the chip.
    const fromDemo = !!state._nurtureEntryFromDemo;
    const note = [fromDemo ? 'Demo held' : '', reason, noteText].filter(Boolean).join(' — ');

    // Close modal
    const isBulk = !!state._nurtureEntryBulk;
    const bulkIds = isBulk ? (state._bulkNurtureIds || []) : [dealId];
    closeNurtureEntry();

    const nurtureStage = bucket === 'not_now' ? 'Not Now' : 'Service Area Taken';

    for (const id of bulkIds) {
      const deal = state.deals.find(d => String(d.id) === String(id));
      if (deal) {
        deal.pipeline = 'Nurture';
        deal.stage = nurtureStage;

        pendingWrites.value++;
        sbUpdateDeal(id, camelToSnake({ pipeline: 'Nurture', stage: nurtureStage }))
          .catch(e => console.error('Failed to update deal pipeline:', e))
          .finally(() => { pendingWrites.value--; });
      }

      clearDealActivities(id);
      await addToNurture(id, bucket, followUpDate, note, blockedByClient);

      if (bucket === 'not_now' && followUpDate) {
        createNurtureSequence(id, followUpDate);
      }
    }

    render();
  },

  // Opening the dropdown marks everything currently due as seen, which is what
  // turns the chip's "new" highlight off until another lead comes due.
  // The chip: mark what is due as seen (turns the "new" highlight off) and open the Manual list.
  openNurtureFromChip() {
    markDueIdsSeen(getManualDueItems());
    firstPages();
    state.nurtureSubTab = 'manual';
    if (window.switchAcqSubTab) window.switchAcqSubTab('nurture');
  },

  toggleNurtureDropdown() {
    state._nurtureDropdownOpen = !state._nurtureDropdownOpen;
    if (state._nurtureDropdownOpen) markDueIdsSeen(getManualDueItems());
    render();
  },

  // Open deal modal
  openNurtureDeal(el) {
    if (window.openDeal) window.openDeal(el.dataset.id);
  },

  // Complete nurture activity
  completeNurtureActivity(el) {
    const dealId = el.dataset.dealId;
    const activities = state.activities.filter(a =>
      String(a.dealId) === String(dealId) && !a.done && (a.dayLabel || '').toLowerCase() === 'nurture'
    );
    if (activities.length > 0 && window.toggleActivity) {
      window.toggleActivity(activities[0].id);
    }
  },

  // Re-activate flow
  reactivateNurtureDeal(el) {
    state._showReactivateModal = true;
    state._reactivateNurtureId = el.dataset.id;
    state._reactivateDealId = el.dataset.dealId;
    render();
  },
  closeReactivateModal() {
    state._showReactivateModal = false;
    state._reactivateNurtureId = null;
    state._reactivateDealId = null;
    render();
  },
  dismissReactivateModal(el, e) {
    if (e.target === el) {
      state._showReactivateModal = false;
      state._reactivateNurtureId = null;
      state._reactivateDealId = null;
      render();
    }
  },
  async confirmReactivate() {
    const nurtureId = state._reactivateNurtureId;
    const dealId = state._reactivateDealId;
    if (!nurtureId || !dealId) return;

    const stageEl = document.getElementById('reactivate-stage');
    const stage = stageEl ? stageEl.value : 'Reactivating';

    state._showReactivateModal = false;
    state._reactivateNurtureId = null;
    state._reactivateDealId = null;

    if (nurtureId === '__bulk__') {
      const selected = [...state.satSelected].map(id => state.rerunQueue.find(r => r.id === id)).filter(Boolean);
      state.satSelected.clear();
      state.satSelectAll = false;
      selected.forEach(item => reactivateDeal(item.id, item.dealId, stage));
      render();
      return;
    }
    await reactivateDeal(nurtureId, dealId, stage);
  },

  // Snooze flow
  snoozeNurtureDeal(el) {
    state._showSnoozeModal = true;
    state._snoozeNurtureId = el.dataset.id;
    state._snoozeDealId = el.dataset.dealId;
    render();
  },
  closeSnoozeModal() {
    state._showSnoozeModal = false;
    state._snoozeNurtureId = null;
    state._snoozeDealId = null;
    render();
  },
  dismissSnoozeModal(el, e) {
    if (e.target === el) {
      state._showSnoozeModal = false;
      state._snoozeNurtureId = null;
      state._snoozeDealId = null;
      render();
    }
  },
  async confirmSnooze() {
    const nurtureId = state._snoozeNurtureId;
    const dealId = state._snoozeDealId;
    if (!nurtureId || !dealId) return;

    const dateEl = document.getElementById('snooze-date');
    const newDate = dateEl ? dateEl.value : '';
    if (!newDate) { alert('Please select a date.'); return; }

    state._showSnoozeModal = false;
    state._snoozeNurtureId = null;
    state._snoozeDealId = null;

    // Clear existing nurture activities
    clearDealActivities(dealId);

    // Update follow-up date in nurture queue
    const item = state.rerunQueue.find(r => r.id === nurtureId);
    if (item) {
      item.followUpDate = newDate;
      render();

      pendingWrites.value++;
      sbUpdateRerunItem(nurtureId, camelToSnake({ followUpDate: newDate }))
        .catch(e => console.error('Failed to snooze:', e))
        .finally(() => { pendingWrites.value--; });
    }

    // Create new nurture sequence from new date
    createNurtureSequence(dealId, newDate);
    render();
  },

  // Archive
  async archiveNurtureDeal(el) {
    const nurtureId = el.dataset.id;
    const dealId = el.dataset.dealId;
    if (!confirm('Archive this deal? It will be removed from the nurture queue.')) return;

    // Update nurture status
    await updateNurtureStatus(nurtureId, 'archived');

    // Archive the deal
    const deal = state.deals.find(d => String(d.id) === String(dealId));
    if (deal) {
      pendingWrites.value++;
      try {
        // One server call; it throws (after saying why) when the deal was not archived, and then the card stays.
        await archiveDealNow(deal.id, 'Deleted/Lost');
        requestTrackerRemoval(invokeEdgeFunction, deal.id, 'Deleted/Lost');
        store.removeDeal(deal.id, { silent: true });
      } catch (e) { console.error('Failed to archive deal:', e); }
      finally { pendingWrites.value--; }
    }

    render();
  },

  // SAT bulk selection
  toggleSATSelect(el) {
    const id = el.dataset.id;
    if (el.checked) {
      state.satSelected.add(id);
    } else {
      state.satSelected.delete(id);
      state.satSelectAll = false;
    }
    render();
  },
  toggleAllSAT(el) {
    const satItems = getFilteredNurtureItems().filter(r => (r.bucket || '').toLowerCase() === 'service_area_taken');
    if (el.checked) {
      state.satSelectAll = true;
      satItems.forEach(r => state.satSelected.add(r.id));
    } else {
      state.satSelectAll = false;
      state.satSelected.clear();
    }
    render();
  },
  bulkReactivateSAT() {
    if (state.satSelected.size === 0) return;
    // Open reactivate modal for bulk — use first selected as representative
    const firstId = [...state.satSelected][0];
    const item = state.rerunQueue.find(r => r.id === firstId);
    if (item) {
      state._showReactivateModal = true;
      state._reactivateNurtureId = '__bulk__';
      state._reactivateDealId = item.dealId;
      render();
    }
  },

  nurtureShowMore(el) {
    const table = el.dataset.table;
    state.nurtureShown = { ...state.nurtureShown, [table]: Math.max(ARCHIVE_PAGE, state.nurtureShown[table] || 0) + ARCHIVE_PAGE };
    render();
  },

  switchNurtureView(el) {
    firstPages();
    state.nurtureSubTab = el.dataset.view;
    render();
  },
  openManualReactivation() {
    state._nurtureDropdownOpen = false;
    firstPages();
    state.nurtureSubTab = 'manual';
    if (window.switchAcqSubTab) window.switchAcqSubTab('nurture');
  },

  exportAutomationPool() { exportAutomationPool(); },

  exportNurtureSmartlead() {
    exportNurtureForSmartlead();
  },
});

// ─── Window Exports ───
window.loadRerunData = loadNurtureData;
window.loadNurtureData = loadNurtureData;
