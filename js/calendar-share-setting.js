// ═══════════════════════════════════════════════════════════
// CALENDAR SHARE SETTING — "Shares calendar with" in Settings ▸ Clients (Lars, 2026-12-01)
// ═══════════════════════════════════════════════════════════
// Edits clients.calendar_group (see shared-calendar.js) without anyone typing a group name: pick the other
// client and both rows get the same value; pick None and this client leaves its group. Drawn only when the
// column has reached the browser, so before the migration it is simply absent and nothing is ever saved.
import { state } from './app.js?v=20261203110052';
import { esc, str, jsArg } from './utils.js?v=20261203110052';
import { calendarClientNames } from './shared-calendar.js?v=20261203110052';

const hasColumn = c => !!c && 'calendarGroup' in c;

// The group value two clients end up sharing: the other client's existing one, else this client's, else a new key.
export function shareGroupValue(c, other) {
  return str(other.calendarGroup).trim() || str(c.calendarGroup).trim() || 'cal-' + other.id;
}

export function renderCalendarShareField(c) {
  if (!hasColumn(c)) return '';
  const mate = calendarClientNames(state.clients, c.name)[1] || '';
  const others = state.clients.filter(o => o.id && o.id !== c.id && o.name).sort((a, b) => a.name.localeCompare(b.name));
  return `<div style="margin-bottom:8px">
    <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Shares calendar with</label>
    <select id="cal-share-${esc(c.id)}" onclick="event.stopPropagation()" onchange="setClientCalendarShare(${jsArg(c.id)},this.value)"
      style="width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text);margin-top:3px">
      <option value="">None</option>
      ${others.map(o => `<option value="${esc(o.id)}"${o.name === mate ? ' selected' : ''}>${esc(o.name)}</option>`).join('')}
    </select>
  </div>`;
}

window.setClientCalendarShare = function (clientId, otherId) {
  const c = state.clients.find(x => str(x.id) === str(clientId));
  if (!hasColumn(c)) return;
  const other = otherId && state.clients.find(x => str(x.id) === str(otherId));
  if (!other) {
    window.updateClientField(clientId, 'calendarGroup', '');
  } else {
    const g = shareGroupValue(c, other);
    if (str(other.calendarGroup).trim() !== g) window.updateClientField(other.id, 'calendarGroup', g);
    window.updateClientField(clientId, 'calendarGroup', g);
    const sel = document.getElementById('cal-share-' + other.id);   // the other client's card, if it is not in a group view yet
    if (sel && !sel.value) sel.value = String(clientId);
  }
  window.debouncedAutoSave?.();
};
