// ═══════════════════════════════════════════════════════════
// COLD-CALL SDR ASSIGNMENTS — the one place that decides who calls which client, and how that changes
// ═══════════════════════════════════════════════════════════
// Import-free so node can test it (scripts/test-cold-call-assign.mjs). Stored whole in crm_settings
// cold_call_sdr_assign: lowercased SDR email → {mode:'all'|'zones'|'clients', zones:[...], clients:[...], by, at}.
// No entry (or an unknown mode) means NO clients: a new rep calls nobody until a manager picks their clients
// (Lars, 2026-12-18; it used to mean all clients). All clients is the explicit mode 'all'.
//
// Manager → SDR assignments and the rep picker on each "Clients this week" row both change it through these
// functions and one save, so the two can never disagree. A change is always "what happens to ONE rep's entry",
// so it can be replayed on the value just re-read from the database without undoing anyone else's edit.

const key = email => String(email || '').toLowerCase().trim();
const list = v => (Array.isArray(v) ? v : []);

/** A rep's stored entry as {mode, zones, clients}; anything missing or unknown reads as chosen clients with none chosen. */
export function normalizeAssignment(entry) {
  if (entry && entry.mode === 'all') return { mode: 'all', zones: [], clients: [] };
  if (!entry || !['zones', 'clients'].includes(entry.mode)) return { mode: 'clients', zones: [], clients: [] };
  return { mode: entry.mode, zones: list(entry.zones), clients: list(entry.clients) };
}

/** Does this assignment put the client ({name, zone}) in the rep's queue? */
export function coversClient(a, client) {
  if (a.mode === 'zones') return a.zones.includes(client.zone);
  if (a.mode === 'clients') return a.clients.includes(client.name);
  return true;
}

/** How one rep stands towards one client, for the row picker.
 *  editable: the tick can be changed here (the rep is on chosen clients). Otherwise the rep has (or lacks) the
 *  client through a rule, named in `via`: 'all' or 'zones'. */
export function repClientState(entry, client) {
  const a = normalizeAssignment(entry);
  return { assigned: coversClient(a, client), editable: a.mode === 'clients', via: a.mode };
}

/** Tick or untick one client for a rep on chosen clients. Any other mode is returned untouched: a rule-based rep
 *  is never changed by a tick. */
export function toggleChosenClient(entry, name, on) {
  const a = normalizeAssignment(entry);
  if (a.mode !== 'clients') return a;
  return { ...a, clients: on ? [...new Set([...a.clients, name])] : a.clients.filter(n => n !== name) };
}

/** Add or remove one value in a rep's zones or clients list (the chips in Manager → SDR assignments). */
export function toggleListValue(entry, field, value, on) {
  const a = normalizeAssignment(entry);
  return { ...a, [field]: on ? [...new Set([...a[field], value])] : a[field].filter(v => v !== value) };
}

/** Move a rep to chosen clients keeping exactly the clients they call now (`clients` = every cold-calling client
 *  as {name, zone}), so the switch by itself changes nobody's queue. Already on chosen clients: untouched. */
export function toChosenClients(entry, clients) {
  const a = normalizeAssignment(entry);
  if (a.mode === 'clients') return a;
  return { mode: 'clients', zones: a.zones, clients: clients.filter(c => coversClient(a, c)).map(c => c.name) };
}

/** Change a rep's mode from the SDR assignments dropdown. Switching to a list that is still empty starts from
 *  what they call now, so nobody silently loses or gains clients. */
export function switchMode(entry, mode, clients, noZone) {
  const prev = normalizeAssignment(entry);
  const now = clients.filter(c => coversClient(prev, c));
  const next = { mode: ['zones', 'clients'].includes(mode) ? mode : 'all', zones: prev.zones, clients: prev.clients };
  if (mode === 'zones' && !prev.zones.length) next.zones = [...new Set(now.map(c => c.zone))].filter(z => z !== noZone);
  if (mode === 'clients' && !prev.clients.length) next.clients = now.map(c => c.name);
  return next;
}

/** Apply one rep's change to the whole stored object. Every other rep's entry is carried over as it is, which is
 *  what makes it safe to run on a value another manager saved a moment ago. `stamp` = {by, at}. */
export function applyRepChange(all, email, change, stamp = {}) {
  const base = all && typeof all === 'object' && !Array.isArray(all) ? all : {};
  const k = key(email);
  return { ...base, [k]: { ...change(base[k]), ...stamp } };
}
