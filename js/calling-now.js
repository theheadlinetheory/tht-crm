// ═══════════════════════════════════════════════════════════
// CALLING NOW — a strip at the top of Cold Calling (managers only) showing who is dialing right now and who dialed
// earlier today. Built from the synced call log (every 2 min): "calling" = last dial ended within
// CALLING_NOW_MIN (sdr-metrics callingNow). Admins see client + acquisition; Ioannis sees acquisition only.
// ═══════════════════════════════════════════════════════════
import { esc } from './utils.js?v=20261203071718';
import { callingNow } from './sdr-metrics.js?v=20261203071718';

const ET_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
const clock = (ms) => ET_TIME.format(new Date(ms));
const shortClock = (ms) => clock(ms).replace(/\s?[AP]M$/, '');

function byAgent(calls, names) {
  const m = new Map();
  for (const c of calls) {
    const email = String(c.agent_email || '').toLowerCase();
    const name = names.get(email) || email || 'Unknown';
    if (!m.has(name)) m.set(name, []);
    m.get(name).push(c);
  }
  return m;
}

// Green dot that pulses while someone is calling; grey when they've stopped.
const DOT_CSS = `<style>.cn-dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#cbd5e1;margin-right:2px;vertical-align:middle}
.cn-live{background:#22c55e;animation:cn-pulse 1.6s ease-out infinite}
@keyframes cn-pulse{0%{box-shadow:0 0 0 0 rgba(34,197,94,.6)}70%{box-shadow:0 0 0 7px rgba(34,197,94,0)}100%{box-shadow:0 0 0 0 rgba(34,197,94,0)}}</style>`;
const dot = (live) => `<span class="cn-dot${live ? ' cn-live' : ''}" title="${live ? 'Calling now' : 'Not calling'}"></span>`;

function line(r, nowMs) {
  if (r.calling) {
    const ago = Math.max(0, Math.round((nowMs - r.lastMs) / 60000));
    return `${dot(true)} <b>${esc(r.agent)}</b> — calling · ${esc(r.lastCampaign)} · ${r.sessionDials} dials since ${shortClock(r.sessionStartMs)} · last dial ${ago} min ago`;
  }
  return `${dot(false)} <b>${esc(r.agent)}</b> — last dial ${clock(r.lastMs)} (${esc(r.lastKind)}: ${esc(r.lastCampaign)})`;
}

/** calls: { agent_email, calledAt, durationS, kind, campaign }; names: Map<lowercased email, name>. '' when no one dialed today. */
export function renderCallingNow({ clientCalls, acqCalls, names, nowMs, admin }) {
  const rows = callingNow(byAgent(admin ? [...clientCalls, ...acqCalls] : acqCalls, names), nowMs);
  if (!rows.length) return '';
  return `${DOT_CSS}<div style="margin:0 20px 8px;padding:8px 12px;background:#fff;border:1px solid var(--border);border-radius:8px;font-size:12px;color:#334155;display:flex;flex-direction:column;gap:3px">
    ${rows.map((r) => `<div>${line(r, nowMs)}</div>`).join('')}</div>`;
}
