// ═══════════════════════════════════════════════════════════
// ARCHIVE CORE — the decisions behind archive / restore, with no DOM and no imports,
// so node can test them (scripts/test-archive-core.mjs).
// ═══════════════════════════════════════════════════════════
// An archive row keeps a copy of the lead in archive.original_data. Two shapes are stored:
//   • legacy: a JSON *string* holding this app's camelCase copy of the card
//   • current: a real JSON object, the deals row with its column names (snake_case)
// Every reader goes through parseSnapshot / snapshotToCard so both keep working.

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
