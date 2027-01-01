// ═══════════════════════════════════════════════════════════
// CLIENT-INFO — Client data, thread IDs, lookup functions
// ═══════════════════════════════════════════════════════════
import { state, store, pendingWrites } from './app.js?v=20270101130000';
import { CLIENT_PALETTE } from './config.js?v=20270101130000';
import { str, uid } from './utils.js?v=20270101130000';
import { sbCreateClient, sbUpdateClient, camelToSnake } from './api.js?v=20270101130000';
import { clientById, clientByName, clientOfCampaign, isLabelStage } from './client-identity.js?v=20270101130000';
import { answeredQuestions } from './client-acquisition.js?v=20270101130000';

// ─── Derive campaign keyword from client name ───
const SKIP_PREFIXES = /^(the|a|an)\s+/i;
const STRIP_SUFFIXES = /[,.]?\s+(inc\.?|llc|corp\.?|co\.?|ltd\.?|company|services|landscaping|lawn\s+care|landscape|property\s+services|construction)\.?$/i;

function deriveKeyword(name) {
  let s = (name || '').trim();
  s = s.replace(STRIP_SUFFIXES, '');
  s = s.replace(SKIP_PREFIXES, '');
  // Keep internal punctuation, trim only edge punctuation, so the keyword stays a
  // faithful substring of the campaign name. "Woody's" → "woody's" (a substring of
  // "woody's landcare…"), NOT "woodys" (matches nothing). Stripping punctuation out
  // entirely broke apostrophe/ampersand names; truncating at it over-shortens
  // ("O'Brien" → "o", which matches everything).
  return (s.split(/\s/)[0] || name.split(/\s/)[0] || '').toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
}

// ─── Client lookup (single source of truth: state.clients) ───

// The whole name (now, or before a rename), never a part of it: a part once answered with another client's phone and email.
const findClientByName = (name) => clientByName(state.clients, name);

/** The client called this (now or before a rename), and its id: what a request to the server names the client by. */
export const clientNamed = findClientByName;
export const clientIdOf = (name) => str(findClientByName(name)?.id);

export function getClientThreadId(name){ return findClientByName(name)?.gmailThreadId || ''; }
export const CLIENT_THREAD_IDS = new Proxy({}, { get: (_, p) => typeof p==='string' ? getClientThreadId(p) : undefined });

export function lookupClientInfo(name){
  const c = findClientByName(name);
  if(!c) return null;
  return {
    primaryContact: [str(c.contactFirstName).trim(), str(c.contactLastName).trim()].filter(Boolean).join(' '),
    primaryEmail: str(c.notifyEmail).trim(),
    phone: str(c.clientPhone).trim(),
    location: str(c.location).trim(),
    timeZone: str(c.timeZone).trim(),
    serviceAreaCities: str(c.serviceAreaCities).trim(),
    forwardName: str(c.forwardName).trim(),
    forwardEmail: str(c.notifyEmail).trim(),
    calendlyUrl: str(c.calendlyUrl).trim(),
    website: str(c.website).trim(),
    services: Array.isArray(c.services) ? c.services : [],
    billingModel: str(c.billingModel || 'per_lead'),
    warmCallNotes: [],
  };
}

export function isRetainerClient(deal){
  if(!deal) return false;
  const mc = findClientForDeal(deal);
  return !!mc && str(mc.billingModel) === 'retainer';
}

export function getWarmCallQA(clientName){
  const c=findClientByName(clientName);
  if(!c) return [];
  return answeredQuestions(c).filter(q=>q.answered).map(q=>({q:q.q,a:q.a}));
}

// A keyword only counts when it lands on a word boundary. A bare `includes` let
// GM Landscaping's 2-char keyword "gm" match INSIDE "non GMaps", so every lead
// from "Timesavers … non GMaps Housing leads Tampa FL" and "LawnValue … non
// GMaps Leads Nashville TN" auto-assigned to GM Landscaping.
function keywordHitsCampaign(campaign, kw){
  let i=campaign.indexOf(kw);
  while(i!==-1){
    const before=i>0?campaign[i-1]:' ';
    const after=campaign[i+kw.length]||' ';
    if(!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true;
    i=campaign.indexOf(kw,i+1);
  }
  return false;
}

export function findClientForDeal(deal){
  if(!deal) return null;
  if(!deal.pipeline || deal.pipeline==='Client'){
    // The column first: a card that was just dragged belongs there before the database has answered with the new id.
    // Columns carry the client's name as it is now (client-identity.js), so this is the same answer as the id.
    const own = (!isLabelStage(deal.stage) && clientByName(state.clients, deal.stage))
      || clientById(state.clients, deal.clientId)
      // A cold-call callback card sits in the Callbacks column; the client it was called for is on the card.
      || clientByName(state.clients, deal.coldCallClient);
    if(own) return own;
  }
  // The campaign keyword only decides WHICH client a client lead belongs to. It must
  // never turn an acquisition lead into a client lead: a one-word client keyword
  // ("light", for Light DMV) hits our own "Holiday light installer … acquisition"
  // campaign, and every Jingle-Bulbs-style prospect on it then renders as a RETAINER
  // CLIENT — forward-to-client button, service-area check, client SOP cadence and all.
  // Switching Pipeline on the deal card could not undo it, because the card saved the
  // field while every derived behaviour kept reading the campaign name. Pipeline wins.
  if(deal.pipeline && deal.pipeline!=='Client') return null;
  const linked=clientOfCampaign(state.clients, deal.slCampaignId);
  if(linked) return linked;
  const cn=str(deal.campaignName).toLowerCase();
  if(!cn) return null;
  // Longest matching keyword wins — NOT whichever client comes first. state.clients
  // is loaded with a plain select('*') and has no stable order, so first-match-wins
  // made an ambiguous campaign resolve to a different client run to run.
  let best=null, bestLen=0;
  for(const c of state.clients){
    const keywords=(str(c.campaignKeywords)+','+str(c.campaignName)).toLowerCase().split(',').map(k=>k.trim()).filter(k=>k);
    for(const kw of keywords){
      if(kw.length>bestLen && keywordHitsCampaign(cn,kw)){ best=c; bestLen=kw.length; }
    }
  }
  return best;
}

export function buildServiceAreaUrl(mapUrl, address){
  if(!mapUrl || !address) return mapUrl||'';
  try {
    const u = new URL(mapUrl);
    if(u.hostname.includes('google.com/maps')){
      return 'https://www.google.com/maps/search/' + encodeURIComponent(address);
    }
    u.searchParams.set('q', address);
    return u.toString();
  } catch(e){
    return mapUrl;
  }
}

export async function addClient(name, extra={}){
  const c={
    id:uid(),name,
    color:CLIENT_PALETTE[state.clients.length%CLIENT_PALETTE.length],
    calendlyUrl:extra.calendlyUrl||'',
    campaignName:extra.campaignName||deriveKeyword(name),
    campaignKeywords:extra.campaignKeywords||deriveKeyword(name),
    contactFirstName:extra.contactFirstName||'',
    notifyEmails:extra.notifyEmails||'',
    serviceAreaUrl:extra.serviceAreaUrl||'',
    enableForward:extra.notifyEmails?'TRUE':'FALSE',
    enableCalendly:extra.calendlyUrl?'TRUE':'FALSE',
    enableCopyInfo:'FALSE',
    enableTracker:'TRUE',
    leadCost:''
  };
  store.addClient(c);
  pendingWrites.value++;
  try {
    const resp = await sbCreateClient(camelToSnake(c));
    if(resp && resp.id) c.id = resp.id;
  } finally {
    pendingWrites.value--;
  }
}

// ─── Timezone Derivation ───
export function deriveTimezone(location) {
  const l = (location || '').toUpperCase();
  const eastern = /\b(NY|NJ|CT|MA|PA|FL|GA|NC|SC|VA|MD|DE|ME|NH|VT|RI|OH|MI|IN|WV|DC)\b/;
  const central = /\b(TX|IL|MN|WI|MO|LA|AR|MS|AL|TN|KY|IA|KS|NE|ND|SD|OK)\b/;
  const mountain = /\b(CO|AZ|NM|UT|MT|WY|ID)\b/;
  const pacific = /\b(CA|WA|OR|NV)\b/;
  if (eastern.test(l)) return 'EST';
  if (central.test(l)) return 'CST';
  if (mountain.test(l)) return 'MST';
  if (pacific.test(l)) return 'PST';
  const lo = l.toLowerCase();
  if (/\b(sydney|melbourne|brisbane|canberra|gold coast|hobart)\b/.test(lo)) return 'AEST';
  if (/\b(adelaide|darwin)\b/.test(lo)) return 'ACST';
  if (/\b(perth)\b/.test(lo)) return 'AWST';
  if (/\b(toronto|ottawa|montreal|quebec)\b/.test(lo)) return 'EST';
  if (/\b(winnipeg)\b/.test(lo)) return 'CST';
  if (/\b(calgary|edmonton)\b/.test(lo)) return 'MST';
  if (/\b(vancouver|victoria)\b/.test(lo)) return 'PST';
  if (/\b(london|manchester|birmingham|leeds|glasgow|bristol|liverpool|edinburgh)\b/.test(lo)) return 'GMT';
  if (/\b(auckland|wellington|christchurch)\b/.test(lo)) return 'NZST';
  return '';
}

// ─── Create Client Record (structured, no side-effects) ───
// Single clients-row create used by the Won modal. No GHL / dropdown /
// Client Info sheet / SmartLead writes — the modal orchestrates those.
// Returns the client object with its server id.
export async function createClientRecord(fields) {
  const c = {
    id: uid(),
    color: CLIENT_PALETTE[state.clients.length % CLIENT_PALETTE.length],
    calendlyUrl: '',
    serviceAreaUrl: '',
    enableAutoForward: 'FALSE',
    enableCalendly: 'FALSE',
    enableCopyInfo: 'FALSE',
    enableTracker: 'TRUE',
    ...fields,
  };
  if (!c.enableForward) c.enableForward = c.notifyEmail ? 'TRUE' : 'FALSE';
  if (!c.campaignName) c.campaignName = deriveKeyword(c.name);
  if (!c.campaignKeywords) c.campaignKeywords = deriveKeyword(c.name);
  store.addClient(c);
  pendingWrites.value++;
  try {
    const resp = await sbCreateClient(camelToSnake(c));
    if (resp && resp.id) c.id = resp.id;
  } finally {
    pendingWrites.value--;
  }
  return c;
}

window.createClientRecord = createClientRecord;

// ─── Reactivate Client Record (returning client) ───
// clients.name is UNIQUE, so a returning client can never get a second row — the
// insert fails on clients_name_key and the Won modal's first step can only fail
// (High Southern Scapes, 2026-12-11: "Create anyway" died, "Link to existing"
// archived the deal but left them inactive with nothing set up). Instead the Won
// modal brings the OLD row back: same id, so their past leads, billing, Lead
// Tracker sheet, Drive folder and portal stay attached and are reused.
// Admin-only by way of the modal; clients_money_guard reverts status/billing on
// any non-admin update, so this needs an admin session to stick.
// Billing fields describe the NEW deal, so a blank one clears the old value
// (else a stale launch date / prepaid term would drive invoicing). Every other
// blank field keeps what the old row knew.
const REACTIVATE_ALWAYS = new Set(['launchDate', 'prepaidMonths', 'initialTermLength', 'initialTermUnit',
  'agreementType', 'monthlyRetainer', 'leadCost', 'setupFeeTotal', 'setupFeeDeposit', 'setupFeeSpreadCount', 'setupFeeLeadsBilled']);
export async function reactivateClientRecord(existing, fields) {
  const upd = {};
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'id' || k === 'name') continue; // the name stays the old row's — it is the unique key
    if (REACTIVATE_ALWAYS.has(k)) { upd[k] = (v === '' || v == null) ? null : v; continue; }
    if (v === '' || v == null) continue;
    upd[k] = v;
  }
  if (fields.billingModel === 'per_lead' && !('setupFeeTotal' in fields)) {
    // no split this time — don't let the old deal's split keep adding to new meetings
    Object.assign(upd, { setupFeeTotal: 0, setupFeeDeposit: 0, setupFeeSpreadCount: 0, setupFeeLeadsBilled: 0 });
  }
  upd.status = 'active';
  // Blank keywords → the full name, not deriveKeyword's first word: "High Southern Scapes" → "high" would
  // claim any campaign with "high" in it (the Light DMV hijack, 2026-09-17). Campaigns are named
  // "<Client Name> #N - …", so the full name always matches theirs and nobody else's.
  const kw = str(existing.name).trim().toLowerCase();
  if (!str(existing.campaignName)) upd.campaignName = kw;
  if (!str(existing.campaignKeywords)) upd.campaignKeywords = kw;
  const row = { ...camelToSnake(upd), ended_on: null, ended_by: null, end_reason: null, end_notes: null };
  pendingWrites.value++;
  try {
    await sbUpdateClient(existing.id, row);
  } finally {
    pendingWrites.value--;
  }
  Object.assign(existing, upd, { endedOn: null, endedBy: null, endReason: null, endNotes: null });
  return existing;
}

// Expose to inline HTML handlers
window.findClientForDeal = findClientForDeal;
