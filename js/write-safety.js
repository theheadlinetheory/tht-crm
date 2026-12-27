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

/**
 * Move a card only if it is still where this screen shows it, so two people moving one card cannot overwrite
 * each other.
 *   update(id, from, to) → the row's new updated_at, or null when no live card at `from` matched
 *   read(id)             → { stage, updatedAt, live } or null
 * Resolves { updatedAt }. Throws NotSavedError (with .stage = where the card really is) when it did not move.
 */
export async function moveCard({ id, from, to, update, read }) {
  const at = await update(id, from, to);
  if (at) return { updatedAt: at };
  const row = await read(id);
  if (row && row.live && row.stage === to) return { updatedAt: row.updatedAt }; // already there
  const e = new NotSavedError(!row ? 'The card is no longer there, or your login cannot see it'
    : !row.live ? 'The card has been archived'
    : row.stage !== from ? `Someone else already moved it to "${row.stage}"` : undefined);
  if (row && row.live) e.stage = row.stage;
  throw e;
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
