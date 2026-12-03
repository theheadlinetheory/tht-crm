// ═══════════════════════════════════════════════════════════
// CALLING NOW — a strip at the top of Cold Calling (managers only) showing who is dialing right now and who dialed
// earlier today. Built from the synced call log (every 2 min): "calling" = last dial ended within
// CALLING_NOW_MIN (sdr-metrics callingNow). Admins see client + acquisition; Ioannis sees acquisition only.
// ═══════════════════════════════════════════════════════════
import { esc } from './utils.js?v=20261203085806';
import { callingNow, CALLING_NOW_MIN } from './sdr-metrics.js?v=20261203085806';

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

// Dot colour by minutes since the person's last dial: green + pulsing while calling, then yellow, orange, red as the gap
// grows. Grey = on the roster but no dials yet today (may be a day off, so not red). Styles: .cn-dot in css/styles.css.
const YELLOW_UNDER_MIN = 60;
const ORANGE_UNDER_MIN = 180;
export function dialAgeTier(mins) {
  if (mins <= CALLING_NOW_MIN) return 'live';
  if (mins < YELLOW_UNDER_MIN) return 'yellow';
  return mins < ORANGE_UNDER_MIN ? 'orange' : 'red';
}
const dot = (tier) => `<span class="cn-dot${tier ? ` cn-${tier}` : ''}"></span>`;
const minsSince = (nowMs, ms) => Math.max(0, Math.round((nowMs - ms) / 60000));
const agoText = (m) => (m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ${m % 60}m ago`);

function line(r, nowMs) {
  if (r.noDials) return `${dot('')} <b>${esc(r.agent)}</b> — no dials yet today`;
  const mins = minsSince(nowMs, r.lastMs);
  if (r.calling) {
    return `${dot('live')} <b>${esc(r.agent)}</b> — calling · ${esc(r.lastCampaign)} · ${r.sessionDials} dials since ${shortClock(r.sessionStartMs)} · last dial ${mins} min ago`;
  }
  return `${dot(dialAgeTier(mins))} <b>${esc(r.agent)}</b> — last dial ${clock(r.lastMs)} (${esc(r.lastKind)}: ${esc(r.lastCampaign)}) · ${agoText(mins)}`;
}

/** calls: { agent_email, calledAt, durationS, kind, campaign }; names: Map<lowercased email, name>. '' when no one dialed today. */
const rowsFor = ({ clientCalls, acqCalls, names, nowMs, admin }) =>
  callingNow(byAgent(admin ? [...clientCalls, ...acqCalls] : acqCalls, names), nowMs);

/** roster (admins): emails of active SDR seats; any with no dials today get a grey "no dials yet today" line. */
export function renderCallingNow(input) {
  const rows = rowsFor(input);
  const shown = new Set(rows.map((r) => r.agent));
  const idle = input.admin ? (input.roster || []).map((e) => input.names.get(String(e).toLowerCase()) || e)
    .filter((n) => !shown.has(n)).map((agent) => ({ agent, noDials: true })) : [];
  if (!rows.length && !idle.length) return '';
  return `<div style="margin:0 20px 8px;padding:8px 12px;background:#fff;border:1px solid var(--border);border-radius:8px;font-size:12px;color:#334155;display:flex;flex-direction:column;gap:3px">
    ${[...rows, ...idle].map((r) => `<div>${line(r, input.nowMs)}</div>`).join('')}</div>`;
}

/** Badge for the Cold Calling nav tab: dot coloured by the latest dial across the team (pulsing while anyone is calling),
 *  then when that dial was ("3m ago" under an hour, clock time after). Hover names who is calling. '' when no one dialed today. */
export function renderCallingTab(input) {
  const rows = rowsFor(input);
  if (!rows.length) return '';
  const latest = rows.reduce((a, b) => (b.lastMs > a.lastMs ? b : a));
  const mins = minsSince(input.nowMs, latest.lastMs);
  const live = rows.filter((r) => r.calling).map((r) => r.agent);
  const title = `${live.length ? `Calling now: ${live.join(', ')}` : 'No one calling'} · last dial ${clock(latest.lastMs)} (${latest.agent})`;
  return `<span class="cn-tab" title="${esc(title)}">${dot(live.length ? 'live' : dialAgeTier(mins))}${mins < 60 ? `${mins}m ago` : clock(latest.lastMs)}</span>`;
}
