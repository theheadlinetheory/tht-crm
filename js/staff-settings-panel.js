// ═══════════════════════════════════════════════════════════
// STAFF SETTINGS PANEL — Settings › Staff, admins only
// ═══════════════════════════════════════════════════════════
// The database refuses a change by anyone but an admin and a value that would send to nobody, and only an admin can
// read the record of changes. Hiding the tab from others is a convenience, not the protection.
import { state, settingsTab } from './app.js?v=20270102004109';
import { supabase } from './supabase-client.js?v=20270102004109';
import { showToast } from './api.js?v=20270102004109';
import { isAdmin, currentUser } from './auth.js?v=20270102004109';
import { esc, jsArg } from './utils.js?v=20270102004109';
import { STAFF_KINDS, staffSaveProblem, staffText, staffFromText, readStaff } from './staff.js?v=20270102004109';

let rows = null;     // key -> the stored text, as read
let log = null;      // newest first; null = could not be read
let failed = '';
let drafts = {};     // key -> { text, base }: typed but not saved, and the stored text it was typed over

/** A new visit to Settings starts from what is stored. */
export function dropStaffEdits() { drafts = {}; }

export function editStaffSetting(key, text) {
  const base = drafts[key]?.base ?? rows?.[key];
  if (text === staffText(key, parse(base)) && base === rows?.[key]) delete drafts[key];
  else drafts[key] = { text, base };
}
window.editStaffSetting = editStaffSetting;

const parse = raw => { try { return JSON.parse(raw); } catch { return null; } };

// The list of founders is changed by those on it; the database holds the same rule.
const FOUNDERS = 'staff_call_review_readers';
const LOCKED = 'Only a founder can change this.';
const locked = key => key === FOUNDERS && !readStaff({ [key]: parse(rows?.[key]) }, key).includes(String(currentUser?.email || '').toLowerCase());

export async function loadStaffPanel(redraw) {
  const [settings, history] = await Promise.all([
    supabase.from('crm_settings').select('key, value').like('key', 'staff_%'),
    supabase.from('staff_settings_log').select('*').order('id', { ascending: false }).limit(50),
  ]);
  failed = settings.error ? settings.error.message : '';
  rows = settings.error ? null : Object.fromEntries((settings.data || []).map(r => [r.key, r.value]));
  log = history.error ? null : history.data || [];
  redraw();
}

const hint = { sender: 'Name, then address on the next line', email: 'One address', emails: 'One address per line', names: 'address = name, one per line', slack: 'One Slack id', slacks: 'One Slack id per line' };
const short = raw => { const v = parse(raw); return v == null ? String(raw ?? '') : typeof v === 'string' ? v : Array.isArray(v) ? v.join(', ') : Object.entries(v).map(([k, n]) => `${k}: ${n}`).join(', '); };

export function renderStaffSettings() {
  if (!isAdmin()) return '';
  let h = `<div class="settings-section"><h4>Staff</h4>
    <p style="font-size:11px;color:var(--text-muted);margin-bottom:12px">Who sends, who is copied, whose calendar is used and where alerts go. The server picks a change up within a minute.</p>`;
  if (failed) return h + `<div style="color:var(--red);font-size:12px">Could not read the settings: ${esc(failed)}</div></div>`;
  if (!rows) return h + '<div style="color:var(--text-muted);font-size:12px">Loading...</div></div>';
  if (!Object.keys(rows).length) return h + '<div style="color:var(--text-muted);font-size:12px">The staff settings are not in the database yet.</div></div>';
  for (const [key, [kind, label]] of Object.entries(STAFF_KINDS)) {
    if (!(key in rows)) continue;
    const readOnly = locked(key);
    const text = (readOnly ? null : drafts[key]?.text) ?? staffText(key, parse(rows[key]));
    h += `<div style="margin-bottom:10px">
      <label style="font-size:12px;font-weight:600">${esc(label)}</label>
      <div style="font-size:10px;color:var(--text-muted)">${readOnly ? LOCKED : hint[kind]}</div>
      <div style="display:flex;gap:6px;align-items:flex-start">
        <textarea id="staff-field-${key}" ${readOnly ? 'readonly' : `oninput="editStaffSetting(${jsArg(key)},this.value)"`} rows="${Math.max(1, text.split('\n').length)}" style="flex:1;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font)">${esc(text)}</textarea>
        ${readOnly ? '' : `<button class="btn btn-primary" style="font-size:12px" onclick="saveStaffSetting(${jsArg(key)})">Save</button>`}
      </div></div>`;
  }
  h += `</div><div class="settings-section"><h4>Changes</h4>`;
  if (!log) h += '<div style="color:var(--text-muted);font-size:12px">The record of changes could not be read.</div>';
  else if (!log.length) h += '<div style="color:var(--text-muted);font-size:12px">No change recorded yet.</div>';
  else h += log.map(l => `<div style="font-size:11px;padding:6px 0;border-bottom:1px solid var(--border)">
    <b>${esc(STAFF_KINDS[l.key]?.[1] || l.key)}</b> · ${esc(l.changed_by_email || 'the server')} · ${esc(new Date(l.changed_at).toLocaleString('en-US'))}<br>
    <span style="color:var(--text-muted)">was: ${esc(short(l.old_value))}</span><br>now: ${esc(short(l.new_value))}</div>`).join('');
  return h + '</div>';
}

// Only while Settings is still open: a redraw of a closed panel would open it again.
export const redraw = () => { if (settingsTab === 'staff' && document.getElementById('settings-panel')) window.refreshSettingsBody?.(); };

// In the page, above the Settings panel: what is stored now and what it will become.
function confirmChange(label, from, to) {
  return new Promise(resolve => {
    const el = (tag, props, parent) => { const e = Object.assign(document.createElement(tag), props); parent?.appendChild(e); return e; };
    const overlay = el('div', { id: 'staff-confirm', className: 'modal-overlay' });
    overlay.style.zIndex = '10050';
    const box = el('div', { className: 'modal' }, overlay);
    box.style.cssText = 'width:420px;max-width:92vw;padding:20px';
    el('div', { textContent: 'Change: ' + label + '?' }, box).style.cssText = 'font-size:15px;font-weight:700;margin-bottom:10px';
    for (const line of ['Now: ' + from, 'New: ' + to, 'Email and files go out from this mailbox. If the address does not exist, they stop until it is corrected.']) {
      el('div', { textContent: line }, box).style.cssText = 'font-size:12px;margin-bottom:8px;overflow-wrap:anywhere';
    }
    const done = yes => { overlay.remove(); resolve(yes); };
    el('button', { className: 'btn', textContent: 'Cancel', onclick: () => done(false) }, box).style.cssText = 'margin-right:8px;border:1px solid var(--border)';
    el('button', { className: 'btn btn-primary', textContent: 'Change it', onclick: () => done(true) }, box);
    document.body.appendChild(overlay);
  });
}

/** Saves one setting, and only while it still is what this screen showed. True when the stored value is what was typed. */
export async function saveStaffSetting(key) {
  const text = document.getElementById('staff-field-' + key)?.value ?? drafts[key]?.text;
  if (!rows) { showToast('Not saved: the settings could not be read.', 'error'); return false; }
  if (locked(key)) { // never sent; what was typed while it could still be edited is dropped and reported
    delete drafts[key];
    showToast('Not saved: ' + LOCKED, 'error');
    redraw();
    return false;
  }
  const base = drafts[key]?.base ?? rows[key];
  const value = staffFromText(key, text);
  const next = JSON.stringify(value);
  if (next === JSON.stringify(parse(base))) { delete drafts[key]; if (base !== rows[key]) redraw(); return true; } // nothing changed: nothing written or logged
  const problem = staffSaveProblem(key, value);
  if (problem) { showToast(problem, 'error'); return false; }
  const [kind, label] = STAFF_KINDS[key];
  if (kind === 'sender' && !await confirmChange(label, short(base), short(next))) return false;
  const { data, error } = await supabase.from('crm_settings')
    .update({ value: next, updated_at: new Date().toISOString() }).eq('key', key).eq('value', base).select('key');
  if (error) { showToast('Not saved: ' + error.message, 'error'); return false; }
  if (!data?.length) {
    delete drafts[key];
    showToast('Not saved: it was changed in the meantime, or your login may not change it. It now shows the stored value.', 'error');
    await loadStaffPanel(redraw);
    return false;
  }
  if (drafts[key] && drafts[key].text !== text) drafts[key].base = next; // typed on while it was being saved
  else delete drafts[key];
  if (state.savedSettings) state.savedSettings[key] = value;
  if (state.storedSettings) state.storedSettings[key] = value;
  showToast('Saved', 'success');
  await loadStaffPanel(redraw);
  return true;
}
window.saveStaffSetting = saveStaffSetting;

/** For the panel's main Save button: sends everything typed on the Staff tab. Returns the labels of what was not saved. */
export async function saveStaffEdits() {
  const unsent = [];
  for (const key of Object.keys(drafts)) if (!await saveStaffSetting(key)) unsent.push(STAFF_KINDS[key][1]);
  return [...new Set([...unsent, ...Object.keys(drafts).map(key => STAFF_KINDS[key][1])])];
}
