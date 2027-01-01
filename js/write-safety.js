// ═══════════════════════════════════════════════════════════
// WRITE SAFETY — a save that changed nothing is a failed save, and a failed save is undone on screen
// ═══════════════════════════════════════════════════════════
// Import-free so node can test it (scripts/test-write-safety.mjs).
//
// The database answers an update or delete that matched no row (no permission, or the row was archived or removed
// meanwhile) without an error. Every write here asks for the rows back and counts them.

export class NotSavedError extends Error {
  constructor(message = 'Nothing was changed: no permission, or the record is no longer there') {
    super(message);
    this.name = 'NotSavedError';
    this.notSaved = true; // retrying the same write would change nothing either
  }
}

/** The database allows one live cold-call card per client and number; what to tell the person it refused. */
export const ONE_CALL_CARD = 'this client already has a live cold-call card with this number, and there can be only one. Work on that card, or archive it first';

/** Why a save was refused, in plain words where the database only names its rule; else the error's own words. */
export function refusalWords(err) {
  const said = [err?.message, err?.details].join(' ');
  if (said.includes('deals_live_cold_call_phone_uniq')) return ONE_CALL_CARD[0].toUpperCase() + ONE_CALL_CARD.slice(1) + '.';
  return (err && err.message) || String(err || 'unknown error');
}

/** For a supabase write that ended in .select(): throws on an error or when fewer than `min` rows came back. */
export function requireRows(result, min = 1) {
  if (result.error) throw result.error;
  if (!result.data || result.data.length < min) throw new NotSavedError();
  return result.data;
}

/**
 * The same check for callers that read `{ error }`: runs query.select(col) and reports zero rows as the error.
 *   const { error } = await checked(supabase.from('t').update(x).eq('id', id));
 */
export async function checked(query, col = 'id') {
  const result = await query.select(col);
  if (!result.error && !(result.data && result.data.length)) return { ...result, error: new NotSavedError() };
  return result;
}

/**
 * Show a change at once, write it, and put it back if the write fails.
 *   apply()    changes what is on screen
 *   write()    the save; rejecting (or a NotSavedError) means it did not happen
 *   rollback() undoes apply(), and must leave alone anything changed again since
 *   onFail(e)  tells the user
 * Resolves true when saved, false when not.
 */
export async function optimistic({ apply, write, rollback, onFail = () => {} }) {
  apply();
  try {
    await write();
    return true;
  } catch (e) {
    rollback();
    onFail(e);
    return false;
  }
}

/** How long to keep trying to read a card back after the answer to its save was lost. */
export const CONFIRM_WAITS_MS = [0, 1000, 3000, 8000, 15000];

/**
 * Move a card only if it is still where this screen shows it, so two people moving one card cannot overwrite
 * each other.
 *   update(id, from, to) → the row's new updated_at, or null when no live card at `from` matched
 *   read(id)             → { stage, updatedAt, live } or null
 * A thrown update says nothing about whether the move landed, so the card is read back: in `to` it was saved, still
 * in `from` it is sent once more.
 * Resolves { updatedAt }, plus elsewhere: true when someone else had already made this move. Throws when the card
 * did not move (NotSavedError with .stage = where the card really is), or when that cannot be found out
 * (.unconfirmed).
 */
export async function moveCard({ id, from, to, update, read, waits = CONFIRM_WAITS_MS, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  let failure = null;
  const send = async () => {
    try { return await update(id, from, to); } catch (e) { failure = e; return null; }
  };
  const readBack = async () => {
    for (const ms of waits) {
      if (ms) await sleep(ms);
      try { return await read(id); } catch (_) { /* still no connection */ }
    }
    const e = new NotSavedError('The connection dropped and the CRM could not check whether the card moved. Reload before moving it again.');
    e.unconfirmed = true;
    throw e;
  };
  const isAt = (row, stage) => !!(row && row.live && row.stage === stage);

  let at = await send();
  if (at) return { updatedAt: at };
  const answerLost = !!failure;
  let row = await readBack();
  if (answerLost && isAt(row, from)) {
    at = await send();
    if (at) return { updatedAt: at };
    row = await readBack();
    if (isAt(row, from)) throw failure; // two tries, and it has not moved
  }
  if (isAt(row, to)) return answerLost ? { updatedAt: row.updatedAt } : { updatedAt: row.updatedAt, elsewhere: true };
  const e = new NotSavedError(!row ? 'The card is no longer there, or your login cannot see it'
    : !row.live ? 'The card has been archived'
    : row.stage !== from ? `Someone else already moved it to "${row.stage}"` : undefined);
  if (row && row.live) {
    e.stage = row.stage;
    if (row.stage !== from) e.reportAs = 'Someone else already moved it'; // a column can carry a client's name
  }
  throw e;
}

/** Tasks under one key run one after another, in the order asked. onIdle(key) runs when none is left. */
export function createKeyedQueue(onIdle = () => {}) {
  const tails = new Map();
  return function run(key, task) {
    const result = (tails.get(key) || Promise.resolve()).then(task);
    const tail = result.catch(() => {}).then(() => {
      if (tails.get(key) === tail) { tails.delete(key); onIdle(key); }
    });
    tails.set(key, tail);
    return result;
  };
}

/** A Set whose members lapse: used to hide a record only while its delete or change can still be in flight. */
export class ExpiringSet extends Set {
  constructor(ttlMs, now = Date.now) {
    super();
    this.ttlMs = ttlMs;
    this.now = now;
    this.until = new Map();
  }
  add(v) { this.until.set(v, this.now() + this.ttlMs); return super.add(v); }
  delete(v) { this.until.delete(v); return super.delete(v); }
  clear() { this.until.clear(); super.clear(); }
  has(v) {
    if (!super.has(v)) return false;
    if (this.until.get(v) > this.now()) return true;
    this.delete(v);
    return false;
  }
  get size() { this.prune(); return super.size; }
  prune() { for (const [v, t] of this.until) if (!(t > this.now())) this.delete(v); }
  [Symbol.iterator]() { this.prune(); return super.values(); }
}
