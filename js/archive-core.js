// ═══════════════════════════════════════════════════════════
// ARCHIVE CORE — the decisions behind archive / restore, with no DOM,
// so node can test them (scripts/test-archive-core.mjs).
// ═══════════════════════════════════════════════════════════
// An archive row keeps a copy of the lead in archive.original_data. Two shapes are stored:
//   • legacy: a JSON *string* holding this app's camelCase copy of the card
//   • current: a real JSON object, the deals row with its column names (snake_case)
// Every reader goes through parseSnapshot / snapshotToCard so both keep working.

import { ONE_CALL_CARD } from './write-safety.js?v=20270101205435';

/** archive.original_data → a plain object, or null when it holds nothing usable. Never throws. */
export function parseSnapshot(raw) {
  let v = raw;
  try {
    // A string is JSON text; decoded once it may still be a string (stored double-encoded).
    for (let i = 0; i < 2 && typeof v === 'string'; i++) v = JSON.parse(v);
  } catch { return null; }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

const filled = (v) => v != null && String(v).trim() !== '';

/**
 * True when a snapshot actually holds a lead. An archive row without one is the bulk-archive bug:
 * restoring it used to delete the real deal and then had nothing to put back.
 */
export function snapshotHasLead(snapshot) {
  const s = parseSnapshot(snapshot);
  return !!s && filled(s.id) && ['company', 'contact', 'email', 'phone'].some((k) => filled(s[k]));
}

/**
 * The snapshot to store when the caller's copy has no lead in it: the card read from the database, plus
 * whatever archive-only keys the caller did supply (archiveStatus, clientName). An empty value never
 * overwrites a real one (the broken copies carried pipeline:'').
 */
export function completeSnapshot(card, partial) {
  const extra = Object.fromEntries(Object.entries(parseSnapshot(partial) || {}).filter(([, v]) => filled(v)));
  return { ...(card || {}), ...extra, id: (card && card.id) || extra.id };
}

// snake_case → camelCase, the way this app names most card fields (sl_lead_id → slLeadId).
const camel = (k) => k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
// The two card fields whose app name is not derived from the column name.
const SPECIAL = { created_at: 'createdDate', updated_at: 'lastUpdated' };

/**
 * A snapshot as a card this app can read, whichever shape was stored. A current snapshot has column names;
 * the app reads most of them in camelCase and a few as they are, so every column-named key ALSO gets its
 * camelCase name (nothing is removed, an existing key is never overwritten). null when there is no snapshot.
 */
export function snapshotToCard(raw) {
  const s = parseSnapshot(raw);
  if (!s) return null;
  const card = { ...s };
  for (const [k, v] of Object.entries(s)) {
    for (const alias of [SPECIAL[k], k.includes('_') ? camel(k) : null]) {
      if (alias && !(alias in card)) card[alias] = v;
    }
  }
  return card;
}

/** What the old two-step archive passed as its JSON snapshot → the two values the server call needs. */
export function legacyArchiveArgs(originalData) {
  const s = parseSnapshot(originalData) || {};
  return { status: filled(s.archiveStatus) ? String(s.archiveStatus) : 'Deleted/Lost', clientName: filled(s.clientName) ? String(s.clientName) : null };
}

// ─── Reading what the server said ───
// archive_deal / archive_deals / restore_deal answer with { ok, result, … } (tht-crm-backend, migration
// 20261227300010). These turn an answer into "did it happen, and what do we tell the person".

const ARCHIVE_WHY = {
  not_found: 'this lead no longer exists, or it is not one you can archive',
  conflict: 'someone else changed this card a moment ago. Reopen it and try again',
  forbidden: 'your login cannot archive leads',
};

/**
 * { ok, already, result, message } for one archive_deal answer. ok = the lead IS archived now, AS ASKED.
 * "Already archived" as something else (a colleague got there first with another status) is not ok: the follow-ups
 * of the requested status must not run. result is then 'archived_differently' — the lead is off the board, so the
 * caller must not put the card back.
 */
export function archiveOutcome(res) {
  if (!res || typeof res !== 'object') return { ok: false, already: false, result: 'no_answer', message: 'the server gave no answer' };
  const result = String(res.result || '');
  if (res.ok === true && result === 'already_archived' && res.same_status === false) {
    const by = filled(res.archived_by) ? ` by ${res.archived_by}` : '';
    return { ok: false, already: true, result: 'archived_differently',
      message: `it was already archived as "${res.archive_status || 'unknown'}"${by}, so nothing was changed to "${res.requested_status}". Change its status in the Archive tab if that is wrong` };
  }
  if (res.ok === true && (result === 'archived' || result === 'already_archived')) {
    return { ok: true, already: result === 'already_archived', result, message: '' };
  }
  return { ok: false, already: false, result: result || 'error', message: ARCHIVE_WHY[result] || String(res.message || result || 'the server refused') };
}

/**
 * One archive call that notices a colleague's edit. expected = the card's updated_at as this tab knows it, or null.
 * On 'conflict' the person is asked; yes repeats the call without the check. call(expected) → the server's answer.
 */
export async function archiveWithVersion(call, expected, confirmChanged) {
  const res = await call(expected || null);
  if (expected && res && res.result === 'conflict' && confirmChanged && confirmChanged()) return call(null);
  return res;
}

/** A card's lastUpdated, only when it is the database's full timestamp (local edits write a bare date). */
export function knownVersion(lastUpdated) {
  return /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(String(lastUpdated || '')) ? String(lastUpdated) : null;
}

/**
 * A write that must not make this tab look out of date afterwards (clearing the unread flags on opening a card).
 * It is tried against the version the tab holds (seen), so the new version is adopted only when nothing else had
 * changed the card; otherwise it is written plainly and the old version kept, so archiving still asks.
 * writeIfUnchanged(seen) → the new updated_at, or null when the row is no longer at that version.
 */
export async function writeKeepingVersion({ seen, writeIfUnchanged, write, saw }) {
  let version = null;
  if (seen) { try { version = await writeIfUnchanged(seen); } catch { version = null; } }
  if (version) saw(version); else await write();
}

/** When the archived lead was delivered to the client (the stored stamp), or '' if it never was. */
export function deliveredOn(snapshot) {
  const c = snapshotToCard(snapshot) || {};
  return String([c.forwardedAt, c.pushedToClientSheet, c.pushedToTracker].find(filled) || '');
}

/**
 * One archive_deals answer, against the ids that were sent:
 * { ok, archivedIds, failed: [{ id, message }], otherwise: [{ id, message }], message }.
 *   archivedIds  archived as asked
 *   otherwise    already archived as something else: off the board, but the follow-ups must not run
 *   failed       still on the board. An id the server did not answer for counts as failed — a card must never be
 *                taken off the board on the strength of an answer that is not there.
 * ok = every lead is archived (nothing to put back).
 */
export function bulkArchiveOutcome(res, ids) {
  const want = [...new Set((ids || []).map(String))];
  const byId = new Map();
  for (const r of (res && Array.isArray(res.results) ? res.results : [])) if (r && r.deal_id != null) byId.set(String(r.deal_id), r);
  const archivedIds = [], failed = [], otherwise = [];
  const whole = res && res.ok === false && !byId.size ? archiveOutcome(res).message : '';
  for (const id of want) {
    const out = byId.has(id) ? archiveOutcome(byId.get(id)) : { ok: false, message: whole || 'the server gave no answer for this lead' };
    if (out.ok) archivedIds.push(id);
    else (out.result === 'archived_differently' ? otherwise : failed).push({ id, message: out.message });
  }
  const n = failed.length, m = otherwise.length, of = `of ${want.length} lead${want.length === 1 ? '' : 's'}`;
  const said = [];
  if (n) said.push(`${n} ${of} could not be archived and ${n === 1 ? 'is' : 'are'} back on the board: ${failed[0].message}`);
  if (m) said.push(`${m} ${of} ${m === 1 ? 'was' : 'were'} already archived as something else and ${m === 1 ? 'was' : 'were'} left as ${m === 1 ? 'it was' : 'they were'}: ${otherwise[0].message}`);
  return { ok: n === 0, archivedIds, failed, otherwise, message: said.join('. ') };
}

const RESTORE_WHY = {
  not_found: 'this archived lead no longer exists, or it is not one you can restore',
  forbidden: 'your login cannot restore leads',
  empty_snapshot: 'this archive entry holds no card data, so there is nothing to restore',
};

/** { ok, already, result, message, note } for one restore_deal answer. ok = the lead IS live now. */
export function restoreOutcome(res) {
  if (!res || typeof res !== 'object') return { ok: false, already: false, result: 'no_answer', message: 'the server gave no answer', note: '' };
  const result = String(res.result || '');
  if (res.ok === true && (result === 'restored' || result === 'already_live')) {
    // The server moves a card whose column no board shows, and re-creates an old one at the first column: say so.
    const was = res.source === 'snapshot' ? res.snapshot_stage : res.moved ? res.stage_was : '';
    const notes = [];
    if (filled(was) && was !== res.stage) notes.push(`It was in "${was}" when it was archived; it is back in "${res.stage}".`);
    const lost = res.appointments && Array.isArray(res.appointments.not_restored) ? res.appointments.not_restored.length : 0;
    if (lost) notes.push('Its calendar appointment could not be put back: check the booking and book it again if needed.');
    return { ok: true, already: result === 'already_live', result, message: '', note: notes.join(' ') };
  }
  if (result === 'conflict') {
    if (res.constraint === 'deals_live_cold_call_phone_uniq') return { ok: false, already: false, result, note: '', message: ONE_CALL_CARD + '. The archived copy was left as it is' };
    return { ok: false, already: false, result, note: '',
      message: 'another live card already holds this lead (same email)' + (filled(res.existing_deal_id) ? ` — card ${res.existing_deal_id}` : '') + '. The archived copy was left as it is' };
  }
  return { ok: false, already: false, result: result || 'error', note: '', message: RESTORE_WHY[result] || String(res.message || result || 'the server refused') };
}

/**
 * What Archive → Restore asks the server to change while it brings a card back (restore_deal's p_set): the delivery
 * stamps are cleared, as Restore always did, so the lead can be delivered again. No stage is sent: the server keeps
 * the column the deal row holds, and moves it itself when no board shows that column (the archive list's stage can
 * differ from the row's, so the browser must not decide).
 */
export const restoreClears = () => ({ forwarded_at: null, pushed_to_tracker: null, pushed_to_client_sheet: null });

/** archiveOutcome, or an Error carrying .result when the lead was NOT archived. */
export function requireArchived(res) {
  const out = archiveOutcome(res);
  if (!out.ok) throw Object.assign(new Error(out.message), { result: out.result, archiveFailed: true });
  return out;
}

/** restoreOutcome, or an Error carrying .result when the lead was NOT restored. */
export function requireRestored(res) {
  const out = restoreOutcome(res);
  if (!out.ok) throw Object.assign(new Error(out.message), { result: out.result, restoreFailed: true });
  return out;
}

/**
 * The order of one archive, with everything it touches passed in (deals.js deleteDeal supplies the real parts):
 *   takeOffBoard()   the card leaves the screen at once
 *   archive()        the single server call; resolves only when the lead IS archived, rejects otherwise
 *   putBack()        on rejection the card returns, and the rejection is passed on to the caller
 *   afterArchived()  follow-ups (Won timeline mark, Renewal card, tracker removal) run ONLY for a real archive
 * Resolves what archive() resolved. A caller that awaits this can never take a failure for success.
 */
export async function archiveCard({ takeOffBoard, archive, putBack, afterArchived }) {
  takeOffBoard();
  let out;
  try { out = await archive(); }
  catch (e) { putBack(e); throw e; }
  if (afterArchived) afterArchived(out);
  return out;
}
