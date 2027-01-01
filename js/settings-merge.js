// ═══════════════════════════════════════════════════════════
// SETTINGS MERGE — change some keys of one shared setting without rewriting the rest
// ═══════════════════════════════════════════════════════════
// A shared setting (crm_settings: campaign assignments, the booking-text switches, the cold-calling manager
// settings) is one JSON object per key. Saving it whole from a tab's copy put back whatever that tab last saw,
// so two people saving at once lost one change. crm_settings_merge (tht-crm-backend, migration
// 20261227300020) locks the row on the server, changes only the keys it is given and returns the new value.
// Import-free: the Supabase client is passed in, so node can test this (scripts/test-settings-merge.mjs).

const WHY = {
  '42501': 'your login cannot change this setting',
  'PGRST202': 'the settings save function is not available yet',
};
async function call(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (error) {
    const code = String(error.code || '');
    throw Object.assign(new Error(WHY[code] || error.message || 'the setting was not saved'), { code });
  }
  return data;
}

/**
 * Set and/or remove top-level keys of one setting.
 *   client  the Supabase client (anything with rpc(name, args) → { data, error })
 *   key     the crm_settings key, e.g. 'campaign_assignments'
 *   patch   { name: value, … } keys to set. A nested object or array replaces the old one whole.
 *           An undefined value means "remove this key".
 *   remove  [name, …] keys to delete
 * Resolves the WHOLE new value as the server now holds it (including colleagues' changes), or null when there
 * was nothing to change. Throws, with words a person can read, when the save did not happen.
 */
export async function mergeSetting(client, key, patch, remove) {
  if (!key || typeof key !== 'string') throw new Error('no setting was named');
  const p_patch = {};
  const p_remove = new Set((remove || []).map(String));
  for (const [k, v] of Object.entries(patch || {})) {
    if (v === undefined) p_remove.add(k); else p_patch[k] = v;
  }
  for (const k of p_remove) delete p_patch[k];
  if (!Object.keys(p_patch).length && !p_remove.size) return null;

  const data = await call(client, 'crm_settings_merge', { p_key: key, p_patch, p_remove: [...p_remove] });
  // The function returns the merged object. Anything else means we cannot say the save happened.
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('the server did not confirm the save');
  return data;
}

/** Add and/or remove single entries of a setting that is a list. Resolves the whole list as the server now holds it. */
export async function changeList(client, key, { add = [], remove = [] }) {
  const data = await call(client, 'crm_settings_list_change', { p_key: key, p_add: add, p_remove: remove });
  if (!Array.isArray(data)) throw new Error('the server did not confirm the save');
  return data;
}

/**
 * Replace a setting that only makes sense as a whole (an order, a text, an edited template), but only while it still is
 * what this person was looking at. expected = that value, null when there was none.
 * Resolves { saved, value }: saved false = a colleague changed it in between, nothing was written, value is theirs.
 */
export function replaceSetting(client, key, value, expected) {
  const before = inFlight.get(key);
  const run = (async () => {
    // Two quick saves from this tab: the second waits, and expects what the first one wrote.
    const first = before && await before.catch(() => null);
    const data = await call(client, 'crm_settings_replace', { p_key: key, p_value: value, p_expected: (first && first.saved ? first.value : expected) ?? null });
    if (!data || typeof data.saved !== 'boolean') throw new Error('the server did not confirm the save');
    return data;
  })();
  inFlight.set(key, run);
  const done = () => { if (inFlight.get(key) === run) inFlight.delete(key); };
  run.then(done, done);
  return run;
}
const inFlight = new Map(); // key → this tab's save that has not been answered yet

/** The same for a setting stored as plain text: saved only while its updated_at is the one that was read. Resolves the new updated_at, or null when it was not. */
export async function replaceText(client, key, text, readAt) {
  const row = { value: text, updated_at: new Date().toISOString() };
  const q = readAt
    ? client.from('crm_settings').update(row).eq('key', key).eq('updated_at', readAt).select('updated_at')
    : client.from('crm_settings').upsert({ key, ...row }, { onConflict: 'key', ignoreDuplicates: true }).select('updated_at');
  const { data, error } = await q;
  if (error) throw Object.assign(new Error(WHY[String(error.code || '')] || error.message), { code: error.code });
  return data && data.length ? data[0].updated_at : null;
}
