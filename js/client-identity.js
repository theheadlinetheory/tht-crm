// ═══════════════════════════════════════════════════════════
// CLIENT-IDENTITY — which client a row belongs to: by id, the name is only what is shown
// ═══════════════════════════════════════════════════════════
// Import-free so node can test it (scripts/test-client-identity.mjs).
//
// Every row that names a client also carries the client's id (clientId, kept by the database). Two rules here:
//
//   1. adopt…(): the moment rows arrive, the name on them becomes the client's name as it is NOW, looked up by id.
//      Names are unique, so after that "same name" and "same id" are the same question everywhere on the site, and a
//      renamed client keeps its cards, billing rows and meetings. Nothing is written back.
//   2. clientOf() / rowIsClients(): what decides money or a message asks for the id.
//
// The name alone still decides for a row without an id (a name nobody could place). That is counted in byNameSeen and
// written to the console once per place, so the places that still depend on it can be seen.

/** Lower case, trimmed, runs of white space are one space. The same rule as the database's client_name_key(). */
export const clientNameKey = (name) => String(name ?? '').replace(/[\s\u00a0]+/g, ' ').trim().toLowerCase();

const idOf = (v) => String(v ?? '').trim();
// Columns of the client board that are no client.
const LABEL_STAGES = new Set(['', 'client not distributed', 'cold call callback']);
export const isLabelStage = (stage) => LABEL_STAGES.has(clientNameKey(stage));

export const byNameSeen = {};
function noteByName(where) {
  byNameSeen[where] = (byNameSeen[where] || 0) + 1;
  if (byNameSeen[where] === 1) console.warn('[client-by-name] ' + where);
}

export function clientById(clients, id) {
  const want = idOf(id);
  return want ? (clients || []).find(c => idOf(c.id) === want) || null : null;
}

/** The client called exactly this now; else the one that used to be called this (formerNames, attachLinks). */
export function clientByName(clients, name) {
  const key = clientNameKey(name);
  if (!key) return null;
  const list = clients || [];
  return list.find(c => clientNameKey(c.name) === key)
    || list.find(c => (c.formerNames || []).includes(key)) || null;
}

/**
 * For counts on a screen only, never for money or a message: old rows without an id carry the start of a client's name
 * (or more than the name). Answers only where exactly one client fits; null otherwise. clients: names, or clients, whose
 * former names count too, so a count does not drop when a client is renamed.
 */
export function looseClientName(name, clients) {
  const key = clientNameKey(name);
  if (!key) return null;
  const known = c => (typeof c === 'string' ? [c] : [c.name, ...(c.formerNames || [])]);
  const fits = (clients || []).filter(c => known(c).some(n => { const k = clientNameKey(n); return k && (k.startsWith(key) || key.startsWith(k)); }));
  if (fits.length !== 1) return null;
  noteByName('part of a name');
  return typeof fits[0] === 'string' ? fits[0] : fits[0].name;
}

/** The client of a billing row, meeting, pass-off…: by id; by its whole name only when the row has no id. */
export function clientOf(clients, row, where = 'row') {
  if (!row) return null;
  if (idOf(row.clientId)) return clientById(clients, row.clientId);
  const c = clientByName(clients, row.clientName);
  if (c) noteByName(where);
  return c;
}

/** Is this row this client's? An id on the row decides, whatever name it carries. */
export function rowIsClients(row, client, where = 'row') {
  if (!row || !client) return false;
  if (idOf(row.clientId) && idOf(client.id)) return idOf(row.clientId) === idOf(client.id);
  const same = clientByName([client], row.clientName) !== null;
  if (same) noteByName(where);
  return same;
}

/** Do two names mean the same client (one of them may be a former name)? */
export function sameClientName(clients, a, b) {
  const c = clientByName(clients, a);
  return c ? c === clientByName(clients, b) : clientNameKey(a) === clientNameKey(b);
}

/** The client a Smartlead campaign is linked to by its id, or null (campaignIds, attachLinks). */
export function clientOfCampaign(clients, slCampaignId) {
  const want = idOf(slCampaignId);
  return want ? (clients || []).find(c => (c.campaignIds || []).includes(want)) || null : null;
}

/** Puts former names and linked campaigns on the clients. links: { aliases: [{alias, client_id}], campaigns: [{sl_campaign_id, client_id}] } */
export function attachLinks(clients, links) {
  const by = new Map((clients || []).map(c => [idOf(c.id), c]));
  // Not enumerable: these never travel with the client into a save.
  const own = (c, k, value) => Object.defineProperty(c, k, { value, writable: true, configurable: true, enumerable: false });
  for (const c of clients || []) { own(c, 'formerNames', []); own(c, 'campaignIds', []); own(c, 'knownName', c.name); }
  for (const a of links?.aliases || []) by.get(idOf(a.client_id))?.formerNames.push(a.alias);
  for (const l of links?.campaigns || []) by.get(idOf(l.client_id))?.campaignIds.push(idOf(l.sl_campaign_id));
  return clients;
}

/** Rows with a clientName (lead tracker, pass-offs, appointments, …), in place. Also snake_case rows read directly. */
export function adoptRows(rows, clients) {
  const by = new Map((clients || []).map(c => [idOf(c.id), c]));
  for (const r of rows || []) {
    const id = idOf(r.clientId ?? r.client_id);
    const c = id ? by.get(id) : null;
    const key = 'clientName' in r ? 'clientName' : 'client_name' in r ? 'client_name' : null;
    if (c && key) r[key] = c.name;
  }
  return rows;
}

// The column a card is stored in, where that is an older name than the one shown: a move is checked against what the
// database holds (deals.js), which is one of these.
const stored = new Map();
export const storedStages = (dealId, shown) => {
  const s = stored.get(String(dealId));
  return s && s.shown === shown ? [shown, s.stored] : [shown];
};

/** The column to show for a stored stage of this card: the stored id decides, the name only without one. */
export function stageNow(clients, stage, clientId) {
  return isLabelStage(stage) ? stage : clientNameNow(clients, clientId, stage);
}

/** What a stored row's client is called now: by its id; without one by the name on the row, else that name as it is. */
export function clientNameNow(clients, clientId, name) {
  return (clientById(clients, clientId) || clientByName(clients, name))?.name ?? name;
}

/** The client of a card on the client board: its id, else its column, else the client it was cold-called for. */
export function clientOfCard(clients, card) {
  if (!card || (card.pipeline && card.pipeline !== 'Client')) return null;
  return clientById(clients, card.clientId)
    || (isLabelStage(card.stage) ? null : clientByName(clients, card.stage))
    || clientByName(clients, card.coldCallClient);
}

/**
 * The id a card has once it stands in this column. A card that is moved on screen takes it together with the column:
 * the database does the same when the move is saved, and until then the old id would pull the card back.
 */
export function clientIdAt(clients, card, stage) {
  if (card.pipeline && card.pipeline !== 'Client') return card.clientId ?? null;
  return (clientByName(clients, stage) || clientByName(clients, card.coldCallClient))?.id ?? null;
}

/** Cards, in place: the column and the cold-call client get the client's name as it is now. */
export function adoptDeals(deals, clients) {
  const now = new Set((clients || []).map(c => c.name));
  const byId = new Map((clients || []).map(c => [idOf(c.id), c]));
  for (const d of deals || []) {
    const own = d.pipeline === 'Client' ? byId.get(idOf(d.clientId)) : null;
    if (d.pipeline === 'Client' && d.stage && !(own ? own.name === d.stage : now.has(d.stage))) {
      const was = d.stage, shown = stageNow(clients, was, d.clientId);
      if (shown !== was) {
        stored.set(String(d.id), { shown, stored: was });
        d.stage = shown;
        if (clientNameKey(d.coldCallClient) === clientNameKey(was)) d.coldCallClient = shown;
      }
    }
    // In a column that is no client, the card's id is the client it was cold-called for.
    if (d.coldCallClient && own && isLabelStage(d.stage)) d.coldCallClient = own.name;
    else if (d.coldCallClient && !now.has(d.coldCallClient)) d.coldCallClient = clientByName(clients, d.coldCallClient)?.name ?? d.coldCallClient;
    if (d.bookedFor && !now.has(d.bookedFor)) d.bookedFor = clientByName(clients, d.bookedFor)?.name ?? d.bookedFor;
  }
  return deals;
}

const onNames = [];
/** For a tab that keeps names of its own (an open filter, a loaded list): fn(now) runs after every adoptAll; now(name) is the name as it is now. */
export const keepNames = (fn) => { onNames.push(fn); };

/** Everything in state after a load, or after a client's name changed. */
export function adoptAll(state) {
  adoptDeals(state.deals, state.clients);
  for (const list of [state.trackerEntries, state.passOffs, state.appointments]) adoptRows(list, state.clients);
  if (state.archiveData) adoptArchive(state.archiveData, state.clients);
  // A list narrowed to one client stays on that client when its name changes.
  const now = (name) => (name ? clientByName(state.clients, name)?.name ?? name : name);
  for (const f of [state.trackerFilters, state.passOffsFilters]) if (f && f.client) f.client = now(f.client);
  for (const k of ['archiveFilterClient', 'dashboardChartClient']) if (state[k]) state[k] = now(state[k]);
  for (const fn of onNames) fn(now);
}

/** Archive lines: the snapshot keeps the name of its time; show and filter by the client as it is called now. */
export function adoptArchive(rows, clients) {
  for (const r of rows || []) {
    const own = String(r.pipeline || '').toLowerCase() === 'client', id = own ? r.clientId ?? r.client_id : null;
    for (const k of ['clientName', 'client_name']) if (r[k]) r[k] = stageNow(clients, r[k], id);
    if (own && r.stage) r.stage = stageNow(clients, r.stage, id);
  }
  return rows;
}

/** A list or a map of settings that is kept by client name (caps, pins, order), with the names as they are now. */
export function adoptNames(value, clients) {
  const fix = (n) => (typeof n === 'string' ? clientByName(clients, n)?.name ?? n : n);
  if (Array.isArray(value)) return [...new Set(value.map(fix))];
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) { const n = fix(k); if (n === k || !(n in value)) out[n] = v; }
  return out;
}
