// ═══════════════════════════════════════════════════════════
// KEPT DATA — what this browser stores between visits has an owner, a date and an end
// ═══════════════════════════════════════════════════════════
// Every stored item that holds more than a view preference goes through here. An item is readable only for the login
// that stored it and only until its end date; what is past its date is removed when the app opens.
//   kind 'work'  — unsaved work (drafts): survives signing out. When somebody else signs in it is set aside and comes
//                  back for its owner.
//   kind 'cache' — can be fetched again: removed at sign-out, and when somebody else signs in.
// The items themselves keep the format they always had; owner and dates are in one separate index, so a page still on
// the previous version reads them as before. An item without an entry (stored before this existed) goes to the first
// login that opens it.
// View preferences (funnelPeriod, hiringView, column widths, …) are not listed: they hold no data.
// scripts/test-kept-data.mjs fails when a new key is neither listed here nor named there as a preference.

const DAY = 86400000;
export const KEPT = {
  tht_weekly_draft:          { kind: 'work', days: 14 },
  tht_nurture_draft:         { kind: 'work', days: 7 },
  tht_pendingActivities:     { kind: 'work', days: 30 },
  tht_analysis_runs:         { kind: 'cache', days: 45 },
  tht_analysis_monthly_runs: { kind: 'cache', days: 45 },
  tht_settings:              { kind: 'cache', days: 30 },
  tht_geocodeCache:          { kind: 'cache', days: 30 },
  tht_saChoice:              { kind: 'cache', days: 90 },
  nurtureSeenDueIds:         { kind: 'cache', days: 30 },
  funnelRecorded:            { kind: 'cache', days: 1 },
};
export const INDEX_KEY = 'tht_kept';
const MAPS_DB = 'tht-crm-maps', MAPS_DAYS = 90; // map-cache.js keeps the service areas in IndexedDB
const ASIDE = '@'; // `${key}@${owner}`: somebody else's unsaved work

let owner = null;
const openers = [];

const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* no storage */ } },
};
function index() {
  try { const i = JSON.parse(ls.get(INDEX_KEY) || '{}'); return i && typeof i === 'object' && !Array.isArray(i) ? i : {}; }
  catch { return {}; }
}
const saveIndex = i => ls.set(INDEX_KEY, JSON.stringify(i));
const spec = key => { const s = KEPT[key]; if (!s) throw new Error('Not a kept item: ' + key); return s; };
const past = e => !(Date.parse(e.until) > Date.now());
const entry = (key, at) => ({ owner, at: new Date(at).toISOString(), until: new Date(at + spec(key).days * DAY).toISOString() });

/**
 * Somebody signed in: remove what is past its date, set other people's work aside, bring back this login's own.
 * Returns true when this page was showing somebody else until now (what it holds in memory must go too).
 */
export function openKept(userId) {
  const before = owner;
  owner = String(userId);
  const i = index();
  const maps = i[MAPS_DB];
  if (maps && (maps.owner !== owner || past(maps))) { try { indexedDB.deleteDatabase(MAPS_DB); } catch { /* none */ } }
  i[MAPS_DB] = { owner, at: new Date().toISOString(), until: new Date(Date.now() + MAPS_DAYS * DAY).toISOString() };
  for (const k of Object.keys(i)) if (past(i[k])) { ls.del(k); delete i[k]; }
  for (const key of Object.keys(KEPT)) {
    if (i[key] && i[key].owner !== owner) {
      if (spec(key).kind === 'work') {
        const aside = key + ASIDE + i[key].owner, v = ls.get(key);
        if (v != null && ls.set(aside, v)) i[aside] = i[key];
      }
      ls.del(key); delete i[key];
    }
    const mine = key + ASIDE + owner;
    if (i[mine] && ls.get(key) == null) {
      const v = ls.get(mine);
      if (v != null && ls.set(key, v)) i[key] = i[mine];
      ls.del(mine); delete i[mine];
    }
    if (!i[key] && ls.get(key) != null) {
      // Stored before there was an index. The weekly draft had its own date beside it.
      const at = key === 'tht_weekly_draft' ? Date.parse(ls.get('tht_weekly_draft_at') || '') : NaN;
      i[key] = entry(key, Number.isNaN(at) ? Date.now() : at);
      if (past(i[key])) { ls.del(key); delete i[key]; }
    }
  }
  if (!i.tht_weekly_draft) ls.del('tht_weekly_draft_at');
  saveIndex(i);
  for (const fn of openers) fn();
  return !!before && before !== owner;
}

/** Signed out: caches go, unsaved work stays for its owner. */
export function closeKept() {
  const i = index();
  for (const key of Object.keys(KEPT)) if (spec(key).kind === 'cache') { ls.del(key); delete i[key]; }
  saveIndex(i);
  owner = null;
}

/** Run fn each time somebody signs in (now as well, if somebody already is). */
export function onKeptOpen(fn) { openers.push(fn); if (owner) fn(); }

/** The stored text, or null: nothing stored, somebody else's, or past its date. */
export function readKept(key) {
  spec(key);
  const e = index()[key];
  return e && owner && e.owner === owner && !past(e) ? ls.get(key) : null;
}
/** When it was stored and until when it is kept ({at, until}), or null. */
export function keptDates(key) {
  const e = readKept(key) == null ? null : index()[key];
  return e ? { at: e.at, until: e.until } : null;
}
/** Store text. False when nobody is signed in or the browser refuses. */
export function writeKept(key, text) {
  spec(key);
  if (!owner || !ls.set(key, text)) return false;
  const i = index(); i[key] = entry(key, Date.now());
  return saveIndex(i);
}
export function dropKept(key) {
  spec(key);
  ls.del(key);
  const i = index(); delete i[key]; saveIndex(i);
}
