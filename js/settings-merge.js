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
  'PGRST202': 'the settings save function is not available yet (crm_settings_merge)',
};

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

  const { data, error } = await client.rpc('crm_settings_merge', { p_key: key, p_patch, p_remove: [...p_remove] });
  if (error) {
    const code = String(error.code || '');
    throw Object.assign(new Error(WHY[code] || error.message || 'the setting was not saved'), { code });
  }
  // The function returns the merged object. Anything else means we cannot say the save happened.
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('the server did not confirm the save');
  return data;
}
