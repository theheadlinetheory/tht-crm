// ═══════════════════════════════════════════════════════════
// CALLING TAB DOT — the who's-dialing badge on the Cold Calling nav tab (managers only), so it shows from any tab.
// Polls the last 36 h of calls every minute (the sync itself runs every 2 min) and repaints just the badge:
// the nav is not re-rendered, as another tab may have a modal open. Admins: client + acquisition; Ioannis: acquisition.
// ═══════════════════════════════════════════════════════════
import { supabase } from './supabase-client.js?v=20261227205331';
import { isAdmin, isEmployee, isSdr } from './auth.js?v=20261227205331';
import { selectAllPages } from './paging.js?v=20261227205331';
import { renderCallingTab } from './calling-now.js?v=20261227205331';

const POLL_MS = 60e3;
const LOOKBACK_MS = 36 * 3600e3; // covers "today" in Eastern time from any time zone
const nav = { clientCalls: [], acqCalls: [], names: new Map() };
let _timer = null;
let _loadedOnce = false;
const _firstLoad = [];
/** The last 36 h of client dials this module already polls (admins only; [] for everyone else). The Cold Calling
 *  tab's "who is dialing" strip reads these instead of holding its own copy of the call log. */
export const navClientCalls = () => nav.clientCalls;
/** Run fn once, after the first read has landed. */
export function onNavCalls(fn) { if (_loadedOnce) fn(); else _firstLoad.push(fn); }

const isManager = () => (isAdmin() || isEmployee()) && !isSdr();

export const callingTabHtml = () => (isManager() ? renderCallingTab({ ...nav, nowMs: Date.now(), admin: isAdmin() }) : '');

function paint() {
  const tab = document.querySelector('.topbar-tab[data-pipe="cold_calling"]');
  if (!tab) return;
  tab.querySelector('.cn-tab')?.remove();
  tab.insertAdjacentHTML('beforeend', callingTabHtml());
}

const recentCalls = (table, since) => selectAllPages(() => supabase.from(table)
  .select('call_id,agent_email,called_at,duration_sec,campaign_name,client_name').gte('called_at', since).order('call_id', { ascending: true }));

const asCall = (kind) => (r) => ({ agent_email: r.agent_email, calledAt: r.called_at, durationS: r.duration_sec || 0, kind, campaign: r.campaign_name || r.client_name });

async function refresh() {
  try {
    const since = new Date(Date.now() - LOOKBACK_MS).toISOString();
    const [acq, client, profiles] = await Promise.all([
      recentCalls('acq_cold_calls', since),
      isAdmin() ? recentCalls('cold_calls', since) : [],
      nav.names.size ? null : supabase.from('profiles').select('email,name'),
    ]);
    nav.acqCalls = acq.map(asCall('acquisition'));
    nav.clientCalls = client.map(asCall('client'));
    if (profiles) nav.names = new Map((profiles.data || []).map((p) => [String(p.email || '').toLowerCase(), p.name || p.email]));
  } catch (e) {
    console.warn('[calling tab] refresh failed:', e.message || e); // keep the last good badge
  }
  paint();
  if (!_loadedOnce) { _loadedOnce = true; for (const fn of _firstLoad.splice(0)) { try { fn(); } catch (e) { console.warn('[calling tab]', e); } } }
}

/** Started from subscribeRealtime (api.js); safe to call again on reconnect. */
export function watchCallingTab() {
  if (!isManager() || _timer) return;
  refresh();
  _timer = setInterval(refresh, POLL_MS);
}
