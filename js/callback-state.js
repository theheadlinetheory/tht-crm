// ═══════════════════════════════════════════════════════════
// CALLBACK STATE — one change to one call, and who has a caller right now
// ═══════════════════════════════════════════════════════════
// Import-free so node can test it (scripts/test-callback-state.mjs).

const newestFirst = (a, b) => String(b.called_at).localeCompare(String(a.called_at)) || (Number(b.call_id) - Number(a.call_id));

/**
 * Land one realtime event on the loaded list: only the row it concerns changes. since = the oldest called_at the
 * list holds. Returns a new array, newest call first.
 */
export function applyCallEvent(rows, payload, since) {
  const type = payload && payload.eventType;
  const row = type === 'DELETE' ? payload.old : payload && payload.new;
  if (!row || row.call_id == null) return rows;
  const id = String(row.call_id);
  const rest = (rows || []).filter(r => String(r.call_id) !== id);
  if (type === 'DELETE' || Date.parse(row.called_at) < Date.parse(since)) return rest;
  rest.push(row);
  return rest.sort(newestFirst);
}

/** The live claim on a caller's open calls: { id, name, email, until } or null. A lapsed claim is no claim. */
export function liveClaim(calls, now = Date.now()) {
  let best = null;
  for (const c of calls || []) {
    if (c.status !== 'open' || !c.claimed_by) continue;
    const until = Date.parse(c.claim_expires_at);
    if (!(until > now)) continue;
    if (!best || until > best.until) best = { id: c.claimed_by, name: c.claimed_by_name || c.claimed_by_email || 'Someone', email: String(c.claimed_by_email || '').toLowerCase(), until };
  }
  return best;
}
