// ─── Cold-call booking texts — on/off switches (Aidan's brief, 2026-12-08) ───
// Settings › Dialer. Controls the backend function ghl-cc-texts (tht-crm-backend), which mirrors
// Ioannis's cold-call Calendly bookings into GoHighLevel so its workflows text the lead.
// Stored in crm_settings key 'cc_sms_texts' as JSON {enabled, reminders, noshow, testPhones}.
// The confirmation text has no switch: the brief says it is always on (it still needs `enabled`,
// the go-live switch, which stays off until Aidan has approved the copy).

import { supabase } from './supabase-client.js?v=20261228035945';
import { esc } from './utils.js?v=20261228035945';
import { isAdmin } from './auth.js?v=20261228035945';
import { mergeSetting } from './settings-merge.js?v=20261228035945';

const KEY = 'cc_sms_texts';
let cfg = null;      // last value read from / written to the database
let loading = false;

async function load() {
  loading = true;
  try {
    const { data, error } = await supabase.from('crm_settings').select('value').eq('key', KEY).maybeSingle();
    if (error) throw error;
    cfg = { enabled: false, reminders: true, noshow: true, testPhones: [], ...(data?.value ? JSON.parse(data.value) : {}) };
  } catch (e) {
    cfg = null;
    console.warn('cc-sms switches: load failed', e);
  } finally {
    loading = false;
    redraw();
  }
}

async function save(patch) {
  // Only the switch that was flipped is sent; the server changes that key under a row lock and answers with
  // the whole current value, so two admins flipping different switches at the same moment both keep theirs
  // (re-reading first still wrote the whole object back and could lose one).
  let next;
  try { next = await mergeSetting(supabase, KEY, patch); }
  catch (e) { notify(e.message || String(e)); return load(); } // show what is really stored again
  if (next) cfg = { ...cfg, ...next };
  redraw();
}

function notify(msg) {
  import('./api.js?v=20261228035945').then(m => m.showToast(`Texts setting not saved: ${msg}`, 'error')).catch(() => {});
}

function row(id, label, help, checked, disabled) {
  return `<label style="display:flex;gap:10px;align-items:flex-start;padding:8px;margin-bottom:6px;background:#f9fafb;border:1px solid var(--border);border-radius:8px;cursor:${disabled ? 'default' : 'pointer'}">
    <input type="checkbox" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} onchange="ccSmsToggle('${id}', this.checked)" style="margin-top:2px">
    <span><span style="font-size:12px;font-weight:600">${esc(label)}</span><br><span style="font-size:11px;color:var(--text-muted)">${esc(help)}</span></span>
  </label>`;
}

function bodyHtml() {
  if (!cfg) return `<div style="font-size:11px;color:var(--text-muted)">${loading ? 'Loading…' : 'Could not load the texts settings.'}</div>`;
  const admin = isAdmin();
  const tests = (cfg.testPhones || []).join(', ');
  return [
    row('enabled', 'Texts are live',
      'Off = nothing is sent; the system only logs what it would do. Turn on after Aidan approves the copy.', cfg.enabled, !admin),
    `<div style="font-size:11px;color:var(--text-muted);margin:2px 0 8px 4px">Confirmation text at booking: always on while texts are live.</div>`,
    row('reminders', 'Reminders', 'Day before and 1 hour before the call.', cfg.reminders !== false, !admin),
    row('noshow', 'No-show texts', 'Moving a card to No Show texts the lead after 5 min, 1 day and 3 days.', cfg.noshow !== false, !admin),
    tests ? `<div style="font-size:11px;color:#b45309;margin-top:4px">Test mode: only texting ${esc(tests)}</div>` : '',
  ].join('');
}

function redraw() {
  const el = document.getElementById('cc-sms-switches');
  if (el) el.innerHTML = bodyHtml();
}

window.ccSmsToggle = (id, on) => {
  if (!isAdmin()) return redraw();
  save({ [id]: !!on });
};

export function renderCcSmsSwitches() {
  if (!cfg && !loading) load();
  return `<div class="settings-section" style="margin-top:16px">
    <div style="font-size:13px;font-weight:700;margin-bottom:4px">Cold-call booking texts</div>
    <div style="font-size:11px;color:var(--text-muted);margin-bottom:8px">Ioannis's cold-call bookings, mobile numbers only, sent from GoHighLevel.</div>
    <div id="cc-sms-switches">${bodyHtml()}</div>
  </div>`;
}
