// ═══════════════════════════════════════════════════════════
// CLIENT-RENAME — rename a client, or split one in two, from Settings (admins)
// ═══════════════════════════════════════════════════════════
// The database does the work in one transaction and keeps who did it (client_rename, client_former_name_release,
// client_campaign_move). A refusal comes back as a sentence and has changed nothing.
// No imports, so scripts/test-client-rename-field.mjs can load it.

const LABEL = 'font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px';
const INPUT = 'box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text)';
const BUTTON = 'padding:6px 12px;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--text);font-size:11px;font-weight:600;cursor:pointer;font-family:var(--font)';

/** What does not follow a rename by itself, because it lives outside the CRM. */
export const OUTSIDE = [
  'the client name on the fulfillment dashboard: the weekly update looks the client up there by its name, and finds nothing until both are the same',
  'the names of its JustCall campaigns: new calls are put with the client by the campaign name',
  'its Smartlead tags (Group A / Group B), and the titles of its Google Sheet and Drive folder: only the titles, the links keep working',
];

export function renameQuestion(from, to) {
  return `Rename "${from}" to "${to}"?\n\nIts cards, tracker rows, pass-offs, appointments, calls and settings go along. Nothing is billed or sent differently. To undo it, rename it back.\n\nRename these by hand, right after:\n${OUTSIDE.map(o => '• ' + o).join('\n')}`;
}

export function renameFieldHtml(c, { esc, jsArg }) {
  const former = (c.formerNames || []).map(n => `<div style="display:flex;align-items:center;gap:8px;margin-top:4px;font-size:12px"><span>${esc(n)}</span>
          <button onclick="releaseFormerName(${jsArg(c.id)}, ${jsArg(n)}, this)" title="Only after a split, before another client takes this name" style="${BUTTON}">Release</button></div>`).join('');
  return `<div style="margin-bottom:10px">
        <label style="${LABEL}">Client name</label>
        <div style="display:flex;gap:6px;margin-top:3px">
          <input type="text" id="client-rename-${esc(c.id)}" value="${esc(c.name)}" maxlength="100" autocomplete="off" style="width:260px;${INPUT}">
          <button onclick="renameClient(${jsArg(c.id)}, this)" style="${BUTTON}">Rename</button>
        </div>
        <div style="font-size:10px;color:var(--text-muted);margin-top:2px">Saved with its own button. Also rename by hand: ${OUTSIDE.map(esc).join('; ')}.</div>
        <details style="margin-top:6px" ontoggle="if(this.open)showLinkedCampaigns(${jsArg(c.id)})"><summary style="font-size:11px;color:var(--text-muted);cursor:pointer">Split this client: former names and campaigns</summary>
          <div style="font-size:11px;color:var(--text-muted);margin-top:4px">A former name still means this client. Release it only when another client takes it over.</div>
          ${former || '<div style="font-size:12px;color:var(--text-muted);margin-top:4px">No former names.</div>'}
          <div id="client-campaigns-${esc(c.id)}" style="margin-top:8px"></div>
        </details>
      </div>`;
}

export function campaignsHtml(rows, client, others, { esc, jsArg }) {
  if (!rows.length) return '<div style="font-size:12px;color:var(--text-muted)">No Smartlead campaigns linked.</div>';
  return `<div style="font-size:11px;color:var(--text-muted)">Smartlead campaigns. New replies of a moved campaign go to the other client; cards that exist stay.</div>` + rows.map(r =>
    `<div style="display:flex;align-items:center;gap:8px;margin-top:4px;font-size:12px"><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis">${esc(r.campaign_name || r.sl_campaign_id)}</span>
      <select onchange="moveCampaign(${jsArg(r.sl_campaign_id)}, ${jsArg(client.id)}, this)" style="${INPUT}"><option value="">Move to…</option>${others.map(o => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select></div>`).join('');
}

// One call to the server: its answer, or a sentence on screen and null. An answer that got lost is not "not saved".
async function ask(rpc, fn, args, toast) {
  let data, error;
  try { ({ data, error } = await rpc(fn, args)); } catch (e) { error = e; }
  if (data && typeof data === 'object') return data;
  toast(error?.code === '42501' ? 'Only an admin can do this.' : `No answer from the server (${error?.message || 'unknown error'}). Reload the page to see whether it was done.`, 'error');
  return null;
}

/** client: the state row. renamed(id, name): shows the new name everywhere. Returns true when the client was renamed. */
export async function renameClientTo({ client, value, rpc, confirm, toast, renamed }) {
  const from = client.name, to = String(value || '').replace(/[\s\u00a0]+/g, ' ').trim();
  if (!to || to === from) { toast(to ? 'No change' : 'Type a name first.', to ? undefined : 'error'); return false; }
  if (!confirm(renameQuestion(from, to))) return false;
  const res = await ask(rpc, 'client_rename', { p_client_id: client.id, p_new_name: to, p_expected_name: from }, toast);
  if (!res) return false;
  if (!res.ok) { toast(`Not renamed: ${res.message || res.result}`, 'error'); return false; }
  renamed(client.id, res.name || to);
  toast(`Renamed. Now rename it on the dashboard and in JustCall too.`, 'success');
  return true;
}

/** Returns true when the name no longer means this client. */
export async function releaseName({ client, name, rpc, confirm, toast }) {
  if (!confirm(`Release "${name}"?\n\nAfter this the name no longer means ${client.name}, and another client can take it. Do this only when you split the client.`)) return false;
  const args = { p_client_id: client.id, p_former_name: name };
  let res = await ask(rpc, 'client_former_name_release', args, toast);
  if (res?.result === 'confirm') {
    if (!confirm(`${res.message}\n\nRelease it anyway?`)) return false;
    res = await ask(rpc, 'client_former_name_release', { ...args, p_confirm: true }, toast);
  }
  if (!res) return false;
  if (!res.ok) { toast(`Not released: ${res.message || res.result}`, 'error'); return false; }
  toast(`"${name}" is free now.`, 'success');
  return true;
}

export async function moveCampaignTo({ campaignId, from, to, rpc, confirm, toast }) {
  if (!confirm(`Send new replies of this campaign to ${to.name}? Cards that exist stay with ${from.name}.`)) return false;
  const res = await ask(rpc, 'client_campaign_move', { p_sl_campaign_id: campaignId, p_from_client_id: from.id, p_to_client_id: to.id }, toast);
  if (!res) return false;
  if (!res.ok) { toast(`Not moved: ${res.message || res.result}`, 'error'); return false; }
  toast(`New replies go to ${to.name} now.`, 'success');
  return true;
}
