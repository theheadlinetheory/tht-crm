// ═══════════════════════════════════════════════════════════
// ACQUISITION CHANNEL — which outreach channel a deal came from
// ═══════════════════════════════════════════════════════════
// Derived from deals.lead_source. Everything without a source predates
// multi-channel outreach and came from SmartLead, so it counts as Email.
//
// 'unknown' (Tim, 2026-12-23): calendly-webhook stamps it on a booker it found on none of our lists, instead of
// guessing AEO/GEO. The card shows a grey "?" — click it to pick the channel. 'referral' is its own channel now:
// the webhook sets it when the booker answers "How did you hear about us?" with Referral.
import { svgIcon, esc, jsArg } from './utils.js?v=20261223162054';
import { state, pendingWrites } from './app.js?v=20261223162054';
import { sbUpdateDeal, showToast } from './api.js?v=20261223162054';

export const ACQUISITION_CHANNELS = ['Email', 'Cold Calling', 'SMS', 'LinkedIn', 'AEO/GEO', 'Referral', 'Reactivation', 'Unassigned', 'Other'];

const SOURCE_TO_CHANNEL = {
  '': 'Email',
  smartlead: 'Email',
  aimfox: 'LinkedIn',
  cold_call: 'Cold Calling',
  sms: 'SMS',
  aeo: 'AEO/GEO', // inbound from AI search / website (AEO/GEO work)
  referral: 'Referral', // someone sent them to us (Tim, 2026-12-23)
  reactivation: 'Reactivation', // a former client we went back to — a new deal in the funnel (Aidan, 2026-12-15)
  unknown: 'Unassigned', // booked us, on none of our lists — a human picks the channel
  other: 'Other',
};

// The choices a person can set (deal modal Channel field + the "?" picker): [lead_source, label].
export const CHANNEL_SOURCE_OPTIONS = [
  ['smartlead', 'Email'], ['aimfox', 'LinkedIn'], ['sms', 'SMS'], ['cold_call', 'Cold call'],
  ['aeo', 'AEO/GEO (AI search / website)'], ['referral', 'Referral'], ['reactivation', 'Reactivation (former client)'],
  ['other', 'Other / inbound'],
];

export function dealChannel(deal) {
  return SOURCE_TO_CHANNEL[deal.leadSource || ''] || 'Other';
}

// Pill shown before the company name on acquisition cards. Channels without
// an entry (Other) show nothing.
const PILL = 'display:inline-flex;align-items:center;margin-right:4px;font-size:9px;font-weight:800;color:#fff;padding:1px 4px;border-radius:3px;vertical-align:middle;font-family:Arial,sans-serif;line-height:11px';
const CHANNEL_BADGES = {
  Email: { title: 'Email lead (SmartLead)', bg: '#7c3aed', content: () => svgIcon('mail', 10, '#fff') },
  'Cold Calling': { title: 'Cold call lead (JustCall)', bg: '#0891b2', content: () => svgIcon('phone', 10, '#fff') },
  LinkedIn: { title: 'LinkedIn lead (Aimfox)', bg: '#0a66c2', content: () => 'in' },
  SMS: { title: 'SMS lead (GoHighLevel)', bg: '#16a34a', content: () => svgIcon('message-circle', 10, '#fff') },
  'AEO/GEO': { title: 'AEO/GEO lead (AI search / website inbound)', bg: '#ea580c', content: () => svgIcon('globe', 10, '#fff') },
  Referral: { title: 'Referral', bg: '#db2777', content: () => 'REF' },
  Unassigned: { title: 'Channel unknown — on none of our lists. Click to set it', bg: '#6b7280', content: () => '?' },
};

export function channelCardBadge(deal) {
  const ch = dealChannel(deal);
  const b = CHANNEL_BADGES[ch];
  if (!b) return '';
  const pick = ch === 'Unassigned' ? ` onclick="event.stopPropagation();event.preventDefault();openChannelPicker(${jsArg(deal.id)},this)" role="button"` : '';
  return `<span title="${b.title}"${pick} style="${PILL};background:${b.bg}${pick ? ';cursor:pointer' : ''}">${b.content()}</span>`;
}

// ─── "?" picker: a small menu under the pill; picking saves lead_source ───
function closeChannelPicker() {
  document.getElementById('channel-picker')?.remove();
  document.removeEventListener('mousedown', outsideClose, true);
}
function outsideClose(e) {
  if (!e.target.closest('#channel-picker')) closeChannelPicker();
}

window.openChannelPicker = function (dealId, anchor) {
  closeChannelPicker();
  const r = anchor.getBoundingClientRect();
  const menu = document.createElement('div');
  menu.id = 'channel-picker';
  menu.style.cssText = `position:fixed;top:${r.bottom + 4}px;left:${r.left}px;z-index:10000;background:#fff;border:1px solid #e5e7eb;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.15);padding:4px;min-width:190px;font-size:12px`;
  menu.innerHTML = '<div style="padding:4px 8px;font-size:10px;font-weight:700;color:#6b7280;text-transform:uppercase">Where did this lead come from?</div>'
    + CHANNEL_SOURCE_OPTIONS.map(([v, l]) => `<div onclick="setDealChannel(${jsArg(dealId)},'${v}')" style="padding:6px 8px;border-radius:5px;cursor:pointer" onmouseover="this.style.background='#f3f4f6'" onmouseout="this.style.background=''">${esc(l)}</div>`).join('');
  document.body.appendChild(menu);
  setTimeout(() => document.addEventListener('mousedown', outsideClose, true), 0);
};

window.setDealChannel = function (dealId, source) {
  closeChannelPicker();
  const deal = state.deals.find(d => String(d.id) === String(dealId));
  if (!deal) return;
  const before = deal.leadSource;
  deal.leadSource = source;
  window.render?.();
  pendingWrites.value++;
  sbUpdateDeal(dealId, { lead_source: source })
    .catch(() => { deal.leadSource = before; window.render?.(); showToast?.('Could not save the channel — try again', 'error'); })
    .finally(() => { pendingWrites.value--; });
};
