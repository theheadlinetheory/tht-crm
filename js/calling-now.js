// ═══════════════════════════════════════════════════════════
// CALLING NOW — a strip at the top of Cold Calling (managers only) showing who is dialing right now and who dialed
// earlier today. Built from the synced call log (every 2 min): "calling" = last dial ended within
// CALLING_NOW_MIN (sdr-metrics callingNow). Admins see client + acquisition; Ioannis sees acquisition only.
// ═══════════════════════════════════════════════════════════
import { esc } from './utils.js?v=20261209141704';
import { callingNow, CALLING_NOW_MIN } from './sdr-metrics.js?v=20261209141704';

// Times show in the viewer's own time zone (the team is spread out), not Eastern.
const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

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

// One compact chip per person: dot, name, the JustCall campaign of their last dial (back on the chip, Lars 2026-12-04), how long since that dial. The rest lives in the hover.
function chip(r, nowMs, withName = true) {
  const who = withName ? `<b>${esc(r.agent)}</b> ` : '';
  if (r.noDials) return `<span class="cn-chip" title="On the roster, no dials yet today">${dot('')}${who}<span class="cn-ago">no dials today</span></span>`;
  const mins = minsSince(nowMs, r.lastMs);
  const tier = r.calling ? 'live' : dialAgeTier(mins);
  const n = `${r.sessionDials} dial${r.sessionDials === 1 ? "" : "s"}`;
  const run = r.calling ? `${n} since ${clock(r.sessionStartMs)}` : `last run: ${n} from ${clock(r.sessionStartMs)}`;
  const title = `${r.calling ? 'Calling now' : 'Not calling'} · ${r.lastKind}: ${r.lastCampaign} · ${run} · last dial ${clock(r.lastMs)}`;
  return `<span class="cn-chip" title="${esc(title)}">${dot(tier)}${who}<span class="cn-ago">${r.lastCampaign ? esc(r.lastCampaign) + ' · ' : ''}${agoText(mins)}</span></span>`;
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
  return `<div class="cn-strip">${[...rows, ...idle].map((r) => chip(r, input.nowMs)).join('')}</div>`;
}

/** One rep's status for the Manager's SDR assignments table (under their name): dot, campaign of the last dial, how long
 *  ago; the rest in the hover. Grey "no dials today" when they have not dialed. */
export function renderCallingFor(input, email) {
  const e = String(email || '').toLowerCase();
  const agent = input.names.get(e) || e;
  const r = rowsFor(input).find((x) => x.agent === agent || x.agent === e);
  const day = r && r.campaigns && r.campaigns.length
    ? `<div class="cn-day">${r.campaigns.map((g) => `<div>${esc(g.campaign)} · ${g.dials} dial${g.dials === 1 ? '' : 's'} · ${g.firstMs === g.lastMs ? clock(g.firstMs) : `${clock(g.firstMs)} to ${clock(g.lastMs)}`}</div>`).join('')}</div>` : '';
  return chip(r || { agent, noDials: true }, input.nowMs, false) + day;
}

/** Badge for the Cold Calling nav tab: dot coloured by the latest dial across the team (pulsing while anyone is calling),
 *  no text. Hover names who is calling and when the latest dial was. '' when no one dialed today. */
export function renderCallingTab(input) {
  const rows = rowsFor(input);
  if (!rows.length) return '';
  const latest = rows.reduce((a, b) => (b.lastMs > a.lastMs ? b : a));
  const mins = minsSince(input.nowMs, latest.lastMs);
  const live = rows.filter((r) => r.calling).map((r) => r.agent);
  const title = `${live.length ? `Calling now: ${live.join(', ')}` : 'No one calling'} · last dial ${clock(latest.lastMs)} (${latest.agent})`;
  return `<span class="cn-tab" title="${esc(title)}">${dot(live.length ? 'live' : dialAgeTier(mins))}</span>`;
}
