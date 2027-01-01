// The GoHighLevel key of a client in Settings: save a new one or remove it. The key is kept on the server and is never
// sent back to a browser, so the field is empty and only says whether there is one (ghlKeyOnFile). It has its own
// buttons: it is not part of the client's auto-save.
import { state } from './app.js?v=20270101205556';
import { supabase, showToast } from './api.js?v=20270101205556';
import { esc, str } from './utils.js?v=20270101205556';
import { registerActions } from './delegate.js?v=20270101205556';

const input = 'width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px';
const note = c => (c.ghlKeyOnFile ? 'A key is saved. It is not shown.' : 'No key saved.');
const buttons = c => `<button class="btn btn-ghost" data-action="ghlKeySave" data-id="${esc(c.id)}" style="font-size:11px;padding:3px 10px">${c.ghlKeyOnFile ? 'Replace key' : 'Save key'}</button>
  ${c.ghlKeyOnFile ? `<button class="btn btn-ghost" data-action="ghlKeyRemove" data-id="${esc(c.id)}" style="font-size:11px;padding:3px 10px">Remove</button>` : ''}
  <span style="font-size:10px;color:var(--text-muted)">${note(c)}</span>`;

export const renderGhlKeyField = c => `<div style="margin-bottom:6px">
  <label style="font-size:10px;font-weight:600;color:var(--text-muted)">GHL API Key</label>
  <input type="password" autocomplete="new-password" id="ghl-key-${esc(c.id)}" placeholder="${c.ghlKeyOnFile ? 'Paste a new key to replace the saved one' : 'pit-...'}" style="${input}">
  <div id="ghl-key-row-${esc(c.id)}" style="display:flex;gap:6px;align-items:center;margin-top:4px">${buttons(c)}</div>
</div>`;

async function store(id, key) {
  const { data, error } = await supabase.rpc('set_client_ghl_key', { p_client_id: String(id), p_key: key });
  if (error) throw error;
  if (!data || !data.ok) throw new Error('Nothing was changed: the client was not found.');
  const c = state.clients.find(x => str(x.id) === str(id));
  if (c) c.ghlKeyOnFile = data.on_file === true;
  const box = document.getElementById('ghl-key-' + id), row = document.getElementById('ghl-key-row-' + id);
  if (box) box.value = '';
  if (row && c) row.innerHTML = buttons(c);
}

registerActions({
  async ghlKeySave(el) {
    const key = str(document.getElementById('ghl-key-' + el.dataset.id)?.value).trim();
    if (!key) { showToast('Paste the key first', 'error'); return; }
    el.disabled = true;
    try { await store(el.dataset.id, key); showToast('GoHighLevel key saved', 'success'); }
    catch (e) { showToast('Key not saved: ' + (e.message || e), 'error'); }
    finally { el.disabled = false; }
  },
  async ghlKeyRemove(el) {
    if (!window.confirm('Remove the saved GoHighLevel key? Leads of this client are then no longer pushed to GoHighLevel.')) return;
    el.disabled = true;
    try { await store(el.dataset.id, ''); showToast('GoHighLevel key removed', 'success'); }
    catch (e) { showToast('Key not removed: ' + (e.message || e), 'error'); }
    finally { el.disabled = false; }
  },
});
