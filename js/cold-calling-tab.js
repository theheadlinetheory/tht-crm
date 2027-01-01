// ═══════════════════════════════════════════════════════════
// COLD CALLING TAB — the SDR's whole job on one page, and the sales manager's view of it
// ═══════════════════════════════════════════════════════════
//
// Sub-tabs:
//   Call Queue   — which client to call now (ranked), my numbers today / this week against quota,
//                  call-backs that are due. Where an SDR starts every day.
//   Leaderboard  — every rep ranked on meetings booked (yesterday / this week / last week / this month), plus each rep
//                  over past weeks as a line chart. SDRs see it too: Aidan wants it to be a competition (2026-11-18).
//                  Meetings booked is the only number reps see, admins are not ranked, and this week's standings sit
//                  at the top of every sub-tab (Lars + Aidan, 2026-12-18). Rules: cc-leaderboard.js.
//   Pipeline     — the Client Leads board again, cold-call cards only (an SDR never sees email leads;
//                  a manager can switch to all leads). Same deals, not a copy: a card moved here is
//                  moved on Client Leads too. Extra column: Callbacks (under contract / call me later).
//   Lead Tracker — every meeting already booked for each client (so nobody double-books a property),
//                  or only my own bookings. A delivered cold-call lead has "Bring back" on its row: it puts the
//                  card into Pipeline → Callbacks with a call-back reminder (Marcell, 2026-11-17). That button was
//                  the whole point of the old Passed off sub-tab, which listed the same leads (dropped 2026-12-18, Lars).
//   Industries   — which industry / property type books meetings, ranked from the dials themselves.
//   Feedback     — the caller's notes on lists and industries (wrong property types, bad numbers, what works),
//                  as a backlog for whoever builds the lists. Seeded with what Ioannis said on the Oct calls.
//   Manager      — not for SDRs: client ranking against the weekly cap, every rep's numbers against
//                  quota, each rep over past weeks (a line per rep: dials / connects / booked / no-shows),
//                  show / no-show marking, quotas and which clients we cold call for.
//
// The numbers come from cold_calls: one row per JustCall Sales Dialer dial, filled every 2 minutes by
// the cold-call-sync edge function (which also creates the card for every "Appointment Booked", "Under Contract"
// and "Follow Up" call). A rep is the JustCall agent email = their CRM login.
// The tab does not download the dials. The database counts them (cc_core_cube, cc_meta, cc_segment_cube,
// cc_hour_table, cc_day_dials) and the tab holds the counts plus the few rows that carry a meeting; after the first
// load a refresh asks only for the days that changed. The counting rules live in cc-stats.js (node-tested).
// A meeting = a cold-call Lead Tracker row that is not "Called Back" and was not removed: one rule for every number
// on this tab (leaderboard, Manager, Call Queue, My bookings), the same rows the invoice and My Pay count
// (Lars, 2026-12-18; rule and tests in cc-meetings.js). It belongs to the tracker row's setter, client and day.
// A JustCall "Appointment Booked" click that never became a tracker row is not a meeting. There is no fallback to the
// dials: if the tracker read fails the tab shows the error. Dials count on the day they were made.
//
// Rules from the 2026-10-27/28 calls (Aidan, Ioannis, Tim):
//   connection = someone picked up: every dial except no answer, voicemail, bad number and desk DQ.
//   Cap: 2 cold-call meetings per client per week (Mon–Sun), then that client's lists are closed.
//   Unlimited (Aidan, 2026-11-05): a manager can mark some clients (e.g. Lightning) unlimited. They still stop at 2
//   like everyone else; only once EVERY cold-calling client has 2 this week do the unlimited ones reopen with no
//   ceiling. Where the client sits in the order earns nothing: the whole list has to be finished first.
//   Order: retainer clients first, then pay-per-meeting; fewest meetings this week first.
//   SDR assignments (Tim, 2026-11-14, from Aidan's 11-13 video): the manager decides per SDR how work is split —
//   all clients, every client in chosen time zones (a client switched on later in that zone is included by itself),
//   or a hand-picked set of clients. An SDR's Call Queue, callbacks and Pipeline columns show only their clients.
//   The cap and the "every client has hit the cap" unlock stay global: a client is one client whoever calls it.
//   The same assignments can be changed per client from its row in Manager → Clients this week (the rep names under
//   the client open a picker). Rules and the one save both views use: cold-call-assign.js + changeAssign().

import { adoptNames, adoptRows, clientNameNow, keepNames } from './client-identity.js?v=20270101200000';
import { state } from './app.js?v=20270101200000';
import { render } from './render.js?v=20270101200000';
import { captureMedia, restoreMedia } from './render-preserve.js?v=20270101200000';
import { supabase } from './supabase-client.js?v=20270101200000';
import { esc, str, svgIcon, getToday, jsArg } from './utils.js?v=20270101200000';
import { currentUser, isSdr, isAdmin, isStaffNonSdr, isFounder, loadAssignableUsers } from './auth.js?v=20270101200000';
import { registerActions } from './delegate.js?v=20270101200000';
import { coldCallsSectionHtml, fillColdCallsSection } from './client-cold-calls.js?v=20270101200000';
import { visibleOnColdCallBoard, renderRepFilter } from './cold-call-owner.js?v=20270101200000';
import { sortClientRows, repQueue, savedRepOrder, moveName, sortByAllMeetings, nextMeetingsSort, pinInRepOrders } from './cold-call-order.js?v=20270101200000';
import { normalizeAssignment, coversClient, repClientState, toggleChosenClient, toggleListValue, toChosenClients, switchMode, applyRepChange } from './cold-call-assign.js?v=20270101200000';
import { allMeetingsThisWeek } from './meetings-scorecard.js?v=20270101200000';
import { isEmailMeeting, resolveClientName } from './dashboard.js?v=20270101200000';
import { renderDollarsPerDial } from './cc-dollars-per-dial.js?v=20270101200000';
import { renderMyPay, resetMyPay } from './my-pay.js?v=20270101200000';
import { clearPayPlansError } from './pay-plans.js?v=20270101200000';
import { renderAcquisitionTab, ensureAcqData, reloadAcqData, getAcqCalls, acqNames, acqRoster } from './acq-cold-calling.js?v=20270101200000';
import { leadCardId, matchLeadCards } from './lead-card.js?v=20270101200000';
import { linkMeetings } from './cc-meetings.js?v=20270101200000';
import { NO_CONNECTION, industryOf, isMeeting, meetingDate, trackerDay, applyCore, segRow, buildMeetings, tally, segTally, rowCount, segmentRows, MIN_DIALS, hourCounts } from './cc-stats.js?v=20270101200000';
import { selectAllPages } from './paging.js?v=20270101200000';
import { changeList, mergeSetting, replaceSetting } from './settings-merge.js?v=20270101200000';
import { navClientCalls, onNavCalls } from './calling-nav.js?v=20270101200000';
import { hourIn, ianaOf, EASTERN } from './cc-dial-hours.js?v=20270101200000';
import { reportError } from './error-report.js?v=20270101200000';
import { setterForEmail } from './sdr-money.js?v=20270101200000';
import { boardPeriods, boardEmails, rankByBooked } from './cc-leaderboard.js?v=20270101200000';
import { renderCallbacks, openCallbackCount } from './cold-call-callbacks.js?v=20270101200000';
import { renderCallingNow, renderCallingFor } from './calling-now.js?v=20270101200000';
import { renderDialTimes } from './cc-dial-times.js?v=20270101200000';
import { etDay } from './sdr-metrics.js?v=20270101200000';
import { renderCallReviews } from './call-reviews.js?v=20270101200000';
import { checked } from './write-safety.js?v=20270101200000';
import { withTimeout } from './sync-control.js?v=20270101200000';
import { removeBookingText } from './remove-booking-text.js?v=20270101200000';

export const CALLBACK_STAGE = 'Cold Call Callback';

// ─── Card colour + parking (Tim, 2026-11-30) ───────────────────────────────
// A cold-call card is one of three things and the colour says which, because once follow-ups file themselves
// into the client's column the column no longer tells you: pastel green = appointment booked, pastel yellow =
// follow-up, pastel blue = under contract that has come due. Under-contract cards are PARKED (hidden) until
// their reminder falls due — cold-call-sync sets that to one month before the renewal — so a year of
// "call me in July" never sits in the rep's face. Parked ones are one click away from the column header.
const UNDER_CONTRACT_SUBJECT = /^Call back\s*[\u2014-]\s*under contract/i;
const FOLLOWUP_SUBJECT = /^Follow up/i;
const TINT = { booked: '#dcfce7', followup: '#fef9c3', contract: '#dbeafe' };

// The board asks for a card's open activities, and for the clients in call order, once per card and per column. During
// one redraw each is worked out once (render() wraps itself in withRedrawLookups). Nothing is kept after the redraw, so
// an edit or a rename can never show an old answer.
let _redraw = null;
export function withRedrawLookups(draw) {
  const outer = _redraw;
  _redraw = {};
  try { return draw(); } finally { _redraw = outer; }
}
const oncePerRedraw = (key, work) => (_redraw ? (_redraw[key] ||= work()) : work());

const isOpenAct = a => !a.done && String(a.done) !== 'TRUE';
function openActsByDeal() {
  const by = new Map();
  for (const a of state.activities || []) {
    if (!isOpenAct(a)) continue;
    if (by.has(a.dealId)) by.get(a.dealId).push(a); else by.set(a.dealId, [a]);
  }
  return by;
}
/** A card's activities that are not done, in the order they are stored. */
export function openActs(dealId) {
  if (!_redraw) return (state.activities || []).filter(a => a.dealId === dealId && isOpenAct(a));
  return oncePerRedraw('acts', openActsByDeal).get(dealId) || [];
}
function contractAct(deal) {
  return openActs(deal.id).find(a => UNDER_CONTRACT_SUBJECT.test(str(a.subject))) || null;
}
/** Under contract and not yet due = parked out of the working column. Undated ones stay parked too. */
export function isParkedUnderContract(deal) {
  const a = contractAct(deal);
  if (!a) return false;
  const due = str(a.dueDate).slice(0, 10);
  return !due || due > getToday();
}
/** {bg, label} for a cold-call card, or null to leave it white. */
export function coldCallCardTag(deal) {
  if (!deal || deal.pipeline !== 'Client') return null;
  if (contractAct(deal)) return { bg: TINT.contract, label: 'Contract expiring in 1 month', banner: 'CONTRACT EXPIRING SOON. REACH OUT' };
  if (openActs(deal.id).some(a => FOLLOWUP_SUBJECT.test(str(a.subject)))) return { bg: TINT.followup, label: 'Follow up' };
  if (deal.stage !== CALLBACK_STAGE) return { bg: TINT.booked, label: 'Appointment booked' };
  return null;
}
/**
 * Client card -> Cold calling: that client's under-contract leads, with the renewal date editable in place.
 * They are hidden from the board until a month before the renewal, so this is the one screen that lists them,
 * and the one place to clear the ones whose call note never named a date (Tim, 2026-11-30).
 */
export function clientUnderContractHtml(clientName) {
  const rows = (state.deals || [])
    .filter(d => d.pipeline === 'Client' && d.stage === clientName && contractAct(d))
    .map(d => ({ deal: d, act: contractAct(d) }))
    .sort((a, b) => (str(a.act.dueDate) || '9999').localeCompare(str(b.act.dueDate) || '9999'));
  const wrap = body => `<div style="margin-bottom:16px;padding:12px;background:#eff6ff;border-radius:8px;border:1px solid #bfdbfe">
    <div style="font-size:11px;font-weight:700;color:#1d4ed8;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Under contract (${rows.length})</div>${body}</div>`;
  if (!rows.length) return wrap('<div style="font-size:12px;color:#60a5fa">Nobody for this client is under contract with someone else.</div>');
  const needs = rows.filter(r => !str(r.act.dueDate).trim()).length;
  const today = getToday();
  const note = needs
    ? `<div style="font-size:11px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;padding:6px 8px;margin-bottom:8px"><b>${needs}</b> need a renewal date. Set one and the lead comes back on its own a month before.</div>`
    : '<div style="font-size:11px;color:#60a5fa;margin-bottom:8px">Each one returns to the board a month before its renewal.</div>';
  const body = rows.map(({ deal, act }) => {
    const d = str(act.dueDate).slice(0, 10);
    const state_ = !d ? ['Needs a date', '#b45309', '#fef3c7'] : d <= today ? ['Due now', '#1d4ed8', '#dbeafe'] : [`Parked until ${d}`, '#64748b', '#f1f5f9'];
    return `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-top:1px solid #dbeafe">
      <span onclick="openDeal('${esc(deal.id)}')" title="Open the lead" style="flex:1;font-size:12px;font-weight:600;color:#0f172a;cursor:pointer;text-decoration:underline">${esc(deal.company || deal.contact || 'Lead')}</span>
      <span style="font-size:9px;font-weight:700;color:${state_[1]};background:${state_[2]};padding:1px 6px;border-radius:8px;white-space:nowrap">${esc(state_[0])}</span>
      <input type="date" value="${esc(d)}" title="When does their contract end? The 1st of the month is fine."
        onchange="updateActivityDate('${esc(act.id)}',this.value)"
        style="font-size:11px;padding:2px 4px;border:1px solid #bfdbfe;border-radius:4px;font-family:var(--font);color:#334155">
    </div>`;
  }).join('');
  return wrap(note + body);
}
const OUTCOME_LABEL = {
  booked: 'Appointment booked', not_interested: 'Not interested', under_contract: 'Under contract', follow_up: 'Follow up',
  manager_not_around: 'Manager not around', no_answer: 'No answer', voicemail: 'Voicemail',
  bad_number: 'Bad number', desk_dq: 'Desk DQ', picked_up: 'Picked up (no disposition)',
};
// industryOf, isMeeting, meetingDate, trackerDay: cc-stats.js.
/** A client's cold-call meetings on the Lead Tracker since a day. */
const trackerMeetings = (name, from) => cc.ltMeetings.filter(r => r.client === name && r.day >= from).length;
const DEFAULT_QUOTAS = { dialsPerDay: 100, connectionsPerDay: 30, bookedPerWeek: 10, showRate: 80, capPerClient: 2 };
const SUBTABS = [
  { id: 'queue', label: 'Call Queue' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'pipeline', label: 'Pipeline' },
  { id: 'callbacks', label: 'Callbacks' }, // people who rang us back (cold-call-callbacks.js)
  { id: 'tracker', label: 'Lead Tracker' },
  { id: 'industries', label: 'Industries', managerOnly: true }, // reps don't need it (Lars, 2026-12-18)
  { id: 'feedback', label: 'Feedback' },
  { id: 'manager', label: 'Manager', managerOnly: true },
  { id: 'acquisition', label: 'Acquisition', managerOnly: true }, // THT's own cold calling — never shown to client SDRs (acq-cold-calling.js)
  { id: 'mypay', label: 'My Pay', sdrOnly: true },
];
const LOOKBACK_DAYS = 365; // meetings, industries and the lists in the dropdowns look back a year
const POLL_MS = 120000;
// Dials per day, rep and client are held for the weeks the screens can show: the trend goes back 12 weeks, the
// leaderboard a month. One spare week so "12 weeks ago" is whole.
const CORE_WEEKS = 13;
const READ_TIMEOUT_MS = 60000;      // a read that never answers must not stop the next refresh
const FULL_RELOAD_MS = 30 * 60000;    // a full re-read this often also picks up anything a "changed since" read can't see
const CURSOR_OVERLAP_MS = 10 * 60000; // re-ask this far back: longer than any sync run, and safe against clock skew

const cc = {
  loaded: false, loading: false, error: '',
  core: [],                  // dials + connections per day, rep and client, last CORE_WEEKS weeks ({call_date, agent_email, client_name, n, k})
  meets: [],                 // the rows that carry a meeting: marked dials, then Lead Tracker stand-ins (linkMeetings)
  meta: { agents: [], clients: [], campaigns: [], industries: [], total: 0, first_day: null, last_called_at: null }, // last LOOKBACK_DAYS
  lastCalledAt: null,        // newest dial in the database, from the last refresh
  coreSince: '', coreCursor: '', fullAt: 0, metaAt: 0, meetVersion: '', meetSince: '', // what the next refresh asks for
  seg: new Map(),            // 'from|to' → { rows, at, loading, error }: dials per industry / property type / client / outcome
  hours: new Map(),          // 'from|to' → { rows, at, loading, error }: dials per rep and hour of day
  dayDials: new Map(),       // 'YYYY-MM-DD' → { weekEmails, calls, at, loading, error }: one day's dials for the bars
  quotas: { ...DEFAULT_QUOTAS },
  pinned: [],                // client names the manager pinned to the top
  order: [],                 // client names in the order the manager dragged them (empty = automatic order)
  orderByRep: {},            // lowercased SDR email → client names in the order the manager dragged them for that rep (none = the order above)
  managerAs: '',             // Manager → Clients this week: whose queue to show and reorder ('' = all clients)
  capEdit: '',               // Manager table: the client whose cap is being typed (pen button), '' = none
  capByClient: {},           // client name → its own weekly cap, set on the Manager table; a client not in here uses quotas.capPerClient
  managerSortBy: 'week',     // which column that sort is on: 'week' (Week meetings) or 'month' (Month meetings); never saved
  managerSort: '',           // Manager → Clients this week: view-only sort on Week meetings ('' = call order, 'asc', 'desc'); never saved
  snowForecast: {},          // lowercased client name → [{start,end,cm,cities}], written by fulfillment snowstorm-alert
  snowUpdated: '',
  snowManual: {},            // client name → {mode:'on'|'off', until:'YYYY-MM-DD', by}
  unlimited: [],             // client names with no weekly ceiling once every client has hit the cap
  assign: {},                // lowercased SDR email → {mode:'all'|'zones'|'clients', zones:[...], clients:[...]}
  assignNext: {},            // next week's plan: the same shape, only the reps who change (see planning())
  assignSwitched: null,      // what the last Sunday switch did: {at, reps, moved, failed, left, noJustCall}
  plan: 'now',               // Manager shows 'now' (this week) or 'next' (the plan)
  managerView: 'manager',    // Manager shows 'manager' (the page) or 'reviews' (Call Reviews, Lars and Aidan only)
  jcHide: {},                // Manager → a client's rep picker: client → { email, agent, moves, off } while choosing campaigns to take off SDRs
  jcAssign: {},              // Manager → Clients this week: email → 'Checking…' / result line of the last "Assign in JustCall" click
  assignOpen: '',            // Manager → Clients this week: the client whose rep picker is open ('' = none)
  queueAs: '',               // manager only: whose Call Queue to show ('' = my own)
  syncing: false, syncNote: '',
  tracker: null, trackerLoading: false,
  ltMeetings: [],            // the meetings: live cold-call Lead Tracker rows ({client, day, email, deal_id}), from linkMeetings()
  trackerScope: 'all', trackerClient: '', trackerSearch: '',
  passed: null, passedLoading: false, // archived cold-call cards, for Bring back on the Lead Tracker rows
  manualDeal: '',            // lead-card cache key for the call history section
};
// The "who is dialing" strip reads the dot's data (calling-nav.js): draw it as soon as that first arrives.
onNavCalls(() => { if (state.pipeline === 'cold_calling' && cc.loaded && !isSdr()) render(); });
const _history = new Map();  // deal id → rendered call history HTML
const _historyAt = new Map(); // same key → when it was last read
const HISTORY_TTL_MS = 60000;
let _pollTimer = null;

// ─── Dates (the rep's local calendar; weeks run Monday–Sunday) ───
function weekStart(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  const back = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - back);
  return d.toISOString().slice(0, 10);
}
const today = () => getToday();
const thisWeek = () => weekStart(today());

// ─── Data ───
const sinceYear = () => new Date(Date.now() - LOOKBACK_DAYS * 864e5).toISOString().slice(0, 10);
const coreSince = () => addDays(thisWeek(), -7 * CORE_WEEKS);
async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}
const SETTING_KEYS = ['cold_call_quotas', 'cold_call_pinned', 'cold_call_unlimited', 'cold_call_cap_by_client', 'cold_call_order', 'cold_call_order_by_rep', 'cold_call_snow_forecast', 'cold_call_snow_manual', 'cold_call_sdr_assign', 'cold_call_sdr_assign_next', 'cold_call_sdr_assign_switched'];
let _meetInputs = { tracker: [], calls: [] }; // what the meetings were last linked from (cc_meeting_inputs)

/** Link the meetings again from the rows we hold: the setter → login map can change between two refreshes. */
function linkHeldMeetings() {
  // Setter name → login: the first login that maps to it, skipping the retired shared seat.
  const logins = [...new Set([...(state.assignableUsers || []).map(u => (u.email || '').toLowerCase()), ...cc.meta.agents.map(a => a.e), ...cc.core.map(r => r.agent_email)])].filter(e => e && !NOT_A_DIALER.has(e));
  const linked = buildMeetings({ tracker: _meetInputs.tracker, calls: _meetInputs.calls, linkMeetings, emailForSetter: s => logins.find(e => setterForEmail(e) === s) || '' });
  cc.meets = linked.meets;
  cc.ltMeetings = linked.live;
}

// An assignment's picked clients, under their names as they are now.
const assignNow = (all) => Object.fromEntries(Object.entries(all).map(([rep, a]) => [rep, a && Array.isArray(a.clients) ? { ...a, clients: adoptNames(a.clients, state.clients) } : a]));

/**
 * First load: the counts for the weeks on screen, the year's lists, the meetings. After that a refresh asks only for
 * the days whose dials changed and for the meetings if they changed; every FULL_RELOAD_MS everything is read again.
 */
async function loadAll({ full = false } = {}) {
  if (cc.loading) return;
  cc.loading = true;
  try {
    const since = sinceYear(), from = coreSince();
    const names = (state.clients || []).map(c => c.id + ':' + c.name).sort().join('|');
    const wantFull = full || names !== cc.clientNames || !cc.coreCursor || // a renamed client: the held counts carry the old name
      cc.coreSince !== from || cc.meetSince !== since || Date.now() - cc.fullAt > FULL_RELOAD_MS;
    const changedSince = wantFull ? null : new Date(Date.parse(cc.coreCursor) - CURSOR_OVERLAP_MS).toISOString();
    // Meetings for the weekly cap and the Manager bar come from the Lead Tracker (Aidan, 2026-12-15): a JustCall
    // "Appointment Booked" click that never became a tracker row is not a meeting.
    // Through cc_meeting_inputs() and not the table: an SDR's own read of lead_tracker only returns the deals they
    // booked, which left every other rep at 0 on their leaderboard and their weekly caps short.
    const [core, mi, meta, settingsRes] = await withTimeout(Promise.all([
      rpc('cc_core_cube', { p_since: from, p_changed_since: changedSince }),
      rpc('cc_meeting_inputs', { p_since: since, p_known_version: wantFull ? null : (cc.meetVersion || null) }), // no meetings without the tracker: an error here shows, dials are never counted instead
      wantFull ? rpc('cc_meta', { p_since: since }) : null,
      supabase.from('crm_settings').select('key,value').in('key', SETTING_KEYS),
    ]), READ_TIMEOUT_MS);
    if (!(state.assignableUsers || []).length) await withTimeout(loadAssignableUsers(), READ_TIMEOUT_MS).catch(() => null);
    cc.core = applyCore(wantFull ? [] : cc.core, core);
    cc.coreSince = from;
    cc.clientNames = names;
    cc.coreCursor = core.server_time;
    cc.lastCalledAt = core.last_called_at || null;
    if (wantFull) cc.fullAt = Date.now();
    // The year's lists (rep names, dropdowns, totals). A manager's are re-read whenever dials changed; a rep's every
    // full reload, or at once when a login or client turns up that the lists don't know yet.
    let freshMeta = meta;
    if (!freshMeta) {
      const agents = new Set(cc.meta.agents.map(a => a.e)), clients = new Set(cc.meta.clients.map(c => c.c));
      const unknown = (core.rows || []).some(r => (r.e && !agents.has(r.e)) || (r.c && !clients.has(r.c)));
      if (unknown || (!isSdr() && (core.rows || []).length)) freshMeta = await withTimeout(rpc('cc_meta', { p_since: since }), READ_TIMEOUT_MS);
    }
    if (freshMeta) {
      freshMeta.agents = [...(freshMeta.agents || [])].sort((a, b) => a.f - b.f); // in the order of each login's first dial
      cc.meta = { agents: [], clients: [], campaigns: [], industries: [], total: 0, first_day: null, last_called_at: null, ...freshMeta };
      cc.metaAt = Date.now();
    }
    if (!mi.unchanged) _meetInputs = { tracker: mi.tracker || [], calls: mi.calls || [] };
    cc.meetVersion = mi.version || '';
    cc.meetSince = since;
    linkHeldMeetings();
    refreshLazy((core.rows || []).length > 0 || wantFull);
    // A first load without the settings would show every client on the default cap: say it failed instead.
    if (settingsRes.error && !cc.loaded) throw settingsRes.error;
    const now = v => adoptNames(v, state.clients); // kept by client name: read under the name each client has now
    for (const s of settingsRes.data || []) {
      try {
        if (s.key === 'cold_call_quotas') cc.quotas = { ...DEFAULT_QUOTAS, ...JSON.parse(s.value) };
        // cold_call_pinned / cold_call_unlimited: retired 2026-12-05 (Pin and Make unlimited left the Manager table; a client's own cap replaces them).
        if (s.key === 'cold_call_cap_by_client') cc.capByClient = now(JSON.parse(s.value) || {});
        if (s.key === 'cold_call_order') { _orderRead = s.value ? JSON.parse(s.value) : null; cc.order = now(_orderRead || []); }
        if (s.key === 'cold_call_order_by_rep') { const v = JSON.parse(s.value); cc.orderByRep = v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([rep, list]) => [rep, now(list)])) : {}; }
        if (s.key === 'cold_call_snow_forecast') { const v = JSON.parse(s.value) || {}; cc.snowForecast = now(v.clients || {}); cc.snowUpdated = v.updated_at || ''; }
        if (s.key === 'cold_call_snow_manual') cc.snowManual = now(JSON.parse(s.value) || {});
        if (s.key === 'cold_call_sdr_assign') cc.assign = assignNow(JSON.parse(s.value) || {});
        if (s.key === 'cold_call_sdr_assign_next') cc.assignNext = assignNow(asPlan(JSON.parse(s.value)));
        if (s.key === 'cold_call_sdr_assign_switched') cc.assignSwitched = JSON.parse(s.value) || null;
      } catch (_) { /* a bad row keeps the defaults */ }
    }
    cc.error = '';
    cc.loaded = true;
  } catch (e) {
    console.error('Cold calling load failed:', e);
    reportError('cold_calling_load', e);
    cc.error = e.message || String(e);
    cc.loaded = true;
    cc.coreCursor = ''; // start again from a full read
  } finally {
    cc.loading = false;
  }
  if (state.pipeline === 'cold_calling') render();
}

// ─── Counts read only when a screen asks for them (Manager and Industries) ───
// Each is kept under its range and read again on a refresh while a screen is still showing it.
const LAZY_KEEP_MS = 3 * 60000;
function lazy(map, key, read) {
  let e = map.get(key);
  if (!e) { e = { data: null, loading: false, error: '', usedAt: 0, read }; map.set(key, e); }
  e.usedAt = Date.now();
  if (e.data === null && !e.loading && !e.error) e.promise = loadLazy(e);
  return e;
}
async function loadLazy(e) {
  if (e.loading) return;
  e.loading = true;
  try { e.data = await withTimeout(e.read(), READ_TIMEOUT_MS); e.error = ''; }
  catch (err) { console.warn('[cold calling] counts not read:', err && err.message || err); reportError('cold_calling_counts', err); e.error = (err && err.message) || String(err); }
  e.loading = false;
  if (state.pipeline === 'cold_calling') render();
}
/** After a refresh: read again what a screen used in the last few minutes; drop the rest. */
function refreshLazy(changed) {
  for (const map of [cc.seg, cc.hours, cc.dayDials]) {
    for (const [key, e] of map) {
      if (Date.now() - e.usedAt > LAZY_KEEP_MS) { map.delete(key); continue; }
      if ((changed || e.error) && !e.loading) { e.error = ''; e.promise = loadLazy(e); }
    }
  }
}
/** Dials per industry, property type, client and outcome from a day on (the year when no day is given). null while loading. */
function segFrom(from = '') {
  const f = from && from > sinceYear() ? from : sinceYear();
  const e = lazy(cc.seg, f, async () => ((await rpc('cc_segment_cube', { p_from: f, p_to: null })).rows || []).map(segRow));
  return e.error ? { error: e.error } : e.data;
}
/** Resolves once the year's segment counts are in (or failed): for a pop-up that is drawn once, not on every render. */
async function yearSegReady() {
  segFrom();
  const e = cc.seg.get(sinceYear());
  if (e && e.promise) await e.promise;
}
const LAZY_NOTE = v => (v && v.error ? `<div style="font-size:12px;color:#dc2626">Couldn't load these numbers: ${esc(v.error)}</div>` : '<div style="font-size:12px;color:#94a3b8">Loading…</div>');

// ─── Selections: what a screen counts ───
const selectCalls = pred => ({ core: cc.core.filter(pred), meets: cc.meets.filter(pred) });
const sub = (sel, pred) => ({ core: sel.core.filter(pred), meets: sel.meets.filter(pred) });
const allCalls = () => ({ core: cc.core, meets: cc.meets });
const repCalls = email => selectCalls(r => r.agent_email === email);
const clientCalls = name => selectCalls(r => r.client_name === name);
/** Any dial (or stand-in meeting) under this login in the last LOOKBACK_DAYS? */
const hasRows = email => cc.meta.agents.some(a => a.e === email) || cc.core.some(r => r.agent_email === email) || cc.meets.some(r => r.agent_email === email);
/** Every client name the dials carry. */
const dialedClients = () => new Set([...cc.meta.clients.map(c => c.c), ...cc.core.map(r => r.client_name), ...cc.meets.map(r => r.client_name)].filter(Boolean));
/** How many rows the call log holds for the year: every dial, plus each stand-in meeting. */
const yearRows = () => (Number(cc.meta.total) || 0) + cc.meets.filter(r => r._tracker).length;

/** Called on every render of the tab: first load, then a quiet refresh every 2 minutes while it is open. */
export function ensureColdCallData() {
  if (!cc.loaded && !cc.loading) loadAll();
  if (!_pollTimer) {
    _pollTimer = setInterval(() => {
      if (state.pipeline !== 'cold_calling') { clearInterval(_pollTimer); _pollTimer = null; return; }
      if (!document.hidden) loadAll();
    }, POLL_MS);
  }
}

// One setting = one crm_settings row. A setting that is an object (per client, per rep) is saved one key at a time
// (mergeSetting → the crm_settings_merge database function), so two managers changing different clients or reps no
// longer undo each other. A list is changed one entry at a time (patchList); only an order is replaced whole (saveOrder).
async function patchSetting(key, patch, remove = []) {
  try { return await mergeSetting(supabase, key, patch, remove); }
  catch (e) { reportError('cold_calling_setting', e, { key }); alert('Could not save: ' + (e.message || e)); return null; }
}
async function patchList(key, change) {
  try { return await changeList(supabase, key, change); }
  catch (e) { reportError('cold_calling_setting', e, { key }); alert('Could not save: ' + (e.message || e)); return null; }
}
// The all-clients call order is replaced only while it still is the order this tab loaded (_orderRead).
let _orderRead = null;
async function saveOrder() {
  const order = cc.order;
  try {
    const r = await replaceSetting(supabase, 'cold_call_order', order, _orderRead);
    _orderRead = r.value;
    if (r.saved) return;
    cc.order = adoptNames(r.value || [], state.clients);
    render();
    alert('Someone else changed the call order a moment ago. It now shows theirs: please make your change again.');
  } catch (e) { reportError('cold_calling_setting', e, { key: 'cold_call_order' }); alert('Could not save: ' + (e.message || e)); }
}

// ─── Metrics ───
// tally(selection, from, to): dials made and meetings booked between from and to (cc-stats.js).

/** Rep identity = the JustCall agent email = their CRM login. */
function repName(email) {
  const u = (state.assignableUsers || []).find(x => (x.email || '').toLowerCase() === email);
  if (u && u.name) return u.name;
  const a = cc.meta.agents.find(x => x.e === email);
  const any = a ? { agent_name: a.name } : cc.meets.find(r => r.agent_email === email);
  return (any && any.agent_name) || email || 'Unknown';
}

// ─── Client ranking ───
const isOn = v => v === true || v === 'true';
export function coldCallClients() {
  return (state.clients || []).filter(c => c.status !== 'inactive' && isOn(c.coldCalling));
}

// ─── Snowstorm priority ───
// The day before a storm through SNOW_AFTER_DAYS after it is when property managers find out their snow vendor
// can't keep up, so those clients are flagged in the queue (the flag no longer moves them, 2026-12-13). Storms come from the fulfillment snowstorm-alert
// function (Open-Meteo forecast for each snow client's watch cities); the manager can switch it on or off by hand.
const SNOW_BEFORE_DAYS = 1, SNOW_AFTER_DAYS = 3, SNOW_HEADS_UP_DAYS = 5, SNOW_MANUAL_DAYS = 4;
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const fmtDay = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
/** {active, upcoming, storm, manual} for a client today. */
function snowFor(name) {
  const t = today();
  const storms = (cc.snowForecast[str(name).toLowerCase().trim()] || []).filter(s => s && s.start && s.end);
  const live = storms.find(s => t >= addDays(s.start, -SNOW_BEFORE_DAYS) && t <= addDays(s.end, SNOW_AFTER_DAYS));
  const soon = !live && storms.filter(s => s.start > t && s.start <= addDays(t, SNOW_HEADS_UP_DAYS)).sort((a, b) => a.start.localeCompare(b.start))[0];
  const m = cc.snowManual[name];
  const manual = m && m.until >= t ? m : null;
  if (manual && manual.mode === 'off') return { active: false, upcoming: null, storm: live || null, manual };
  if (manual && manual.mode === 'on') return { active: true, upcoming: null, storm: live || null, manual };
  return { active: !!live, upcoming: soon || null, storm: live || null, manual: null };
}
function snowBadge(r) {
  const sn = r.snow;
  if (sn.active) {
    const s = sn.storm;
    const tip = s ? `${s.cm} cm forecast ${fmtDay(s.start)}${s.end !== s.start ? ' – ' + fmtDay(s.end) : ''} in ${(s.cities || []).join(', ')}. Call the day before, the day of and a few days after.`
      : `Snow priority switched on by ${sn.manual && sn.manual.by || 'the manager'} until ${sn.manual && fmtDay(sn.manual.until)}.`;
    return ` <span title="${esc(tip)}" style="font-size:10px;font-weight:800;color:#fff;background:#0284c7;padding:2px 8px;border-radius:8px;letter-spacing:.3px;white-space:nowrap">❄️ SNOWSTORM: CALL NOW</span>`;
  }
  if (sn.upcoming) {
    const s = sn.upcoming;
    return ` <span title="${esc(`${s.cm} cm forecast in ${(s.cities || []).join(', ')}. This client is flagged to call from the day before.`)}" style="font-size:10px;font-weight:700;color:#0369a1;background:#e0f2fe;padding:1px 7px;border-radius:8px;white-space:nowrap">❄️ Snow ${esc(fmtDay(s.start))}</span>`;
  }
  return '';
}

// ─── New client (first two weeks after onboarding) ───
// For NEW_CLIENT_DAYS after a client is onboarded they sit at the top of every call queue (cold-call-order.js) and carry
// a tag with the onboarding date (Lars 2026-12-03; replaces the 12-02 "S-tier only" tag).
// The two weeks run from the day the client is onboarded = clients.activated_date: cold calling can start that same day,
// there is no setup period like cold email (Lars 2026-12-03). launch_date only stands in when activated_date is empty.
// created_at is NOT used: older clients share a bulk-import timestamp and split clients (Timesavers Orlando) get a new row.
const NEW_CLIENT_DAYS = 14;
const fmtShort = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/** {start, until} while the client is in its first NEW_CLIENT_DAYS days, else null. */
function newClientFor(c) {
  const start = [c && c.activatedDate, c && c.launchDate].map(d => str(d).slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d))[0];
  if (!start) return null;
  const until = addDays(start, NEW_CLIENT_DAYS);
  const t = today();
  return t >= start && t <= until ? { start, until } : null;
}
function newClientBadge(r) {
  const n = r.newClient;
  if (!n) return '';
  const tip = `Onboarded ${fmtDay(n.start)}. New clients are called first until ${fmtDay(n.until)}.`;
  return ` <span title="${esc(tip)}" style="font-size:10px;font-weight:800;color:#fff;background:#db2777;padding:2px 8px;border-radius:8px;letter-spacing:.3px;white-space:nowrap">⭐ NEW CLIENT · <span style="font-weight:600;letter-spacing:0">${esc(fmtShort(n.start))}</span></span>`;
}

// ─── SDR assignments: which clients each SDR calls ───
// A client's time zone is the CRM's clients.time_zone (EST, CST, PST…), folded so EST/EDT/ET all read "Eastern".
const TZ_FOLD = { EST: 'Eastern', EDT: 'Eastern', ET: 'Eastern', EASTERN: 'Eastern', CST: 'Central', CDT: 'Central', CT: 'Central', CENTRAL: 'Central',
  MST: 'Mountain', MDT: 'Mountain', MT: 'Mountain', MOUNTAIN: 'Mountain', PST: 'Pacific', PDT: 'Pacific', PT: 'Pacific', PACIFIC: 'Pacific' };
const TZ_ORDER = ['Eastern', 'Central', 'Mountain', 'Pacific'];
const NO_TZ = 'No time zone set';
function zoneOf(c) {
  const raw = str(c && c.timeZone).trim();
  if (!raw) return NO_TZ;
  return TZ_FOLD[raw.toUpperCase()] || raw.toUpperCase();
}
const byZone = (a, b) => { const i = z => { const k = TZ_ORDER.indexOf(z); return k < 0 ? (z === NO_TZ ? 99 : 50) : k; }; return (i(a) - i(b)) || a.localeCompare(b); };
const myEmail = () => (currentUser && currentUser.email || '').toLowerCase();
// The rules themselves live in cold-call-assign.js (node-tested); a client goes in as {name, zone}.
const asAssignClient = c => ({ name: c.name, zone: zoneOf(c) });
// The "Time zone" cell on the Manager client table and the rep's Call Queue: the folded label, or the missing cue in amber.
function zoneCell(c) {
  const z = zoneOf(c);
  return `<td data-cc-zone style="${td};white-space:nowrap${z === NO_TZ ? ';color:#b45309' : ''}">${esc(z)}</td>`;
}
// Next week's plan (Lars 2026-12-18): Manager → "Next week" edits crm_settings cold_call_sdr_assign_next instead of
// this week's assignments, so nobody's Call Queue or JustCall campaigns change while they are still dialling on
// Friday. It holds only the reps whose clients were changed; everyone else carries on as this week. On Sunday the
// justcall-assign edge function (pg_cron cold-call-week-switch) makes it this week's and moves the campaigns.
// Only the Manager tab ever reads the plan: every other screen, and every rep, sees this week.
const asPlan = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const planning = () => !isSdr() && cc.plan === 'next' && (state.coldCallSubTab || 'queue') === 'manager';
const assignMap = () => (planning() ? { ...cc.assign, ...cc.assignNext } : cc.assign);
/** The Sunday the plan takes over: the next one after today. */
const switchDay = () => addDays(thisWeek(), today() === addDays(thisWeek(), 6) ? 13 : 6);
function assignmentFor(email) {
  return normalizeAssignment(assignMap()[str(email).toLowerCase()]);
}
function covers(a, c) {
  return coversClient(a, asAssignClient(c));
}
/** Callbacks: may the signed-in rep see this client's callers? Managers see everything. */
function canSeeClient(name) {
  if (!isSdr()) return true;
  const c = coldCallClients().find(x => x.name === name);
  return !!c && covers(assignmentFor(myEmail()), c);
}
function assignmentText(a) {
  if (a.mode === 'zones') return a.zones.length ? `${a.zones.join(', ')} time zone${a.zones.length === 1 ? '' : 's'}` : 'no time zones picked yet';
  if (a.mode === 'clients') return a.clients.length ? `${a.clients.length} chosen client${a.clients.length === 1 ? '' : 's'}` : 'no clients picked yet';
  return 'all clients';
}
// Logins that never dial, hidden from every rep list. leads@ was retired 2026-12-15: Lars dials on his own login.
const NOT_A_DIALER = new Set(['leads@theheadlinetheory.com']);
/** Everyone who can be given work: SDR logins, plus anyone who has dialed (Ioannis dials as an employee). */
function callers() {
  const emails = new Set((state.assignableUsers || []).filter(u => u.role === 'sdr').map(u => (u.email || '').toLowerCase()));
  for (const a of cc.meta.agents) emails.add(a.e.toLowerCase());
  for (const r of cc.core) if (r.agent_email) emails.add(r.agent_email.toLowerCase());
  for (const r of cc.meets) if (r.agent_email) emails.add(r.agent_email.toLowerCase());
  for (const e of [...Object.keys(cc.assign), ...Object.keys(cc.assignNext)]) emails.add(e);
  return [...emails].filter(e => e && !e.startsWith('pentest-') && !NOT_A_DIALER.has(e)).sort((a, b) => repName(a).localeCompare(repName(b)));
}
/** Callers who would get this client in their queue. */
const coveredBy = c => callers().filter(e => covers(assignmentFor(e), c));

/** Every cold-calling client with this week's numbers and cap flags, unsorted.
 *  An unlimited client reopens (unlocked) only once every client switched on has reached the cap this week. */
let _weekDials = { core: null, week: '', by: new Map() }; // dials this week per client, rebuilt when the counts are re-read
function weekDialsByClient() {
  const wk = thisWeek();
  if (_weekDials.core !== cc.core || _weekDials.week !== wk) {
    const by = new Map();
    for (const r of cc.core) if (r.call_date >= wk) by.set(r.client_name, (by.get(r.client_name) || 0) + r.n);
    _weekDials = { core: cc.core, week: wk, by };
  }
  return _weekDials.by;
}
const clientRows = () => oncePerRedraw('rows', buildClientRows);
function buildClientRows() {
  const weekDials = weekDialsByClient();
  const baseCap = Number(cc.quotas.capPerClient) || 2;
  const rows = coldCallClients().map(c => {
    const cap = Number(cc.capByClient[c.name]) || baseCap; // this client's own cap when the manager set one
    const bookedWeek = trackerMeetings(c.name, thisWeek());
    const bookedMonth = trackerMeetings(c.name, today().slice(0, 8) + '01');
    return {
      client: c,
      name: c.name,
      retainer: str(c.billingModel) === 'retainer',
      pinned: cc.pinned.includes(c.name),
      snow: snowFor(c.name),
      newClient: newClientFor(c),
      unlimited: cc.unlimited.includes(c.name),
      bookedWeek,
      bookedMonth,           // display only (Manager → Month meetings); the cap and the call order never read it
      dialsWeek: weekDials.get(c.name) || 0,
      atCap: bookedWeek >= cap,
      cap,
    };
  });
  const everyoneAtCap = rows.length > 0 && rows.every(r => r.atCap);
  for (const r of rows) {
    r.unlocked = r.unlimited && everyoneAtCap;
    r.capped = r.atCap && !r.unlocked;
    r.lastSlot = !r.capped && !r.unlocked && r.cap - r.bookedWeek === 1;
  }
  return rows;
}
/** All clients in call order. The rules live in cold-call-order.js: the manager's dragged order as it is. */
export function rankedClients() {
  return oncePerRedraw('ranked', () => sortClientRows(clientRows(), cc.order));
}
/** One rep's call queue: the clients they cover, in their own dragged order when the manager saved one, otherwise the all-clients order.
 *  The Manager table, the rep's Call Queue and the rep's board columns all come from here. */
export function rankedClientsFor(email) {
  const a = assignmentFor(email);
  return repQueue(clientRows(), { email, covers: r => covers(a, r.client), order: cc.order, orderByRep: cc.orderByRep });
}

// ─── Board (search.js asks these for the Cold Calling pipeline) ───
export function coldCallStages() {
  // A manager's board shows every client, whatever their own call-queue assignment is; an SDR's shows their queue.
  const cols = (isSdr() ? rankedClientsFor(myEmail()) : rankedClients()).map((r, i) => ({
    id: r.name, label: (r.snow.active ? '❄️ ' : '') + r.name,
    color: r.capped ? '#9ca3af' : r.retainer ? '#2563eb' : '#059669',
    rank: i + 1,
  }));
  const head = [{ id: CALLBACK_STAGE, label: 'Callbacks', color: '#16a34a' }];
  if (!isSdr()) head.push({ id: 'Client Not Distributed', label: 'Not Distributed', color: '#6b7280' });
  return [...head, ...cols];
}

function callbackDue(dealId) {
  return openActs(dealId).map(a => (a.dueDate || '').slice(0, 10)).filter(Boolean).sort()[0] || '9999-12-31';
}

export function coldCallDeals() {
  const names = new Set(coldCallStages().map(s => s.id));
  const allLeads = !isSdr() && state.ccAllLeads;
  const deals = state.deals.filter(d => d.pipeline === 'Client' && names.has(d.stage) &&
    (d.stage === CALLBACK_STAGE || allLeads || d.leadSource === 'cold_call') && visibleOnColdCallBoard(d) &&
    !isParkedUnderContract(d));
  // Callbacks: the due ones (green / red badge) on top.
  return deals.sort((a, b) => a.stage === CALLBACK_STAGE && b.stage === CALLBACK_STAGE
    ? callbackDue(a.id).localeCompare(callbackDue(b.id)) : 0);
}

/** "1/2 this week" (or CAPPED) under a client column's title. */
export function coldCallColumnMeta(stageId) {
  if (stageId === CALLBACK_STAGE) {
    const due = coldCallDeals().filter(d => d.stage === CALLBACK_STAGE && callbackDue(d.id) <= today()).length;
    return due ? ` · <span style="font-size:10px;font-weight:700;color:#15803d;background:#dcfce7;padding:1px 6px;border-radius:8px">${due} due</span>` : '';
  }
  const r = rankedClients().find(x => x.name === stageId);
  if (!r) return '';
  if (r.unlocked) return ` · <b style="color:#0f172a">${r.bookedWeek}</b> this week ${UNLIMITED_BADGE}${newClientBadge(r)}`;
  const badge = r.capped
    ? `<span title="${r.unlimited ? `Unlimited client: reopens once every client has ${r.cap} meetings this week.` : 'Weekly cap reached. Do not call for this client until Monday.'}" style="font-size:9px;font-weight:800;color:#fff;background:#6b7280;padding:1px 6px;border-radius:8px;letter-spacing:.3px">CAPPED</span>`
    : `<span style="font-size:9px;font-weight:700;color:${r.retainer ? '#1d4ed8' : '#047857'};background:${r.retainer ? '#dbeafe' : '#d1fae5'};padding:1px 6px;border-radius:8px">${r.retainer ? 'RETAINER' : 'PPM'}</span>`;
  return ` · <b style="color:${r.capped ? '#6b7280' : '#0f172a'}">${r.bookedWeek}/${r.cap}</b> this week ${badge}${r.lastSlot ? ' ' + LAST_SLOT_BADGE : ''}${newClientBadge(r)}`;
}

// ─── Last slot of the weekly cap (audit A3 #6, 2026-11-13) ───
// The counts above come from a copy of cold_calls reloaded every 2 minutes, filled by a sync that also runs every
// 2 minutes, so two SDRs could both book a client's last paid meeting. One short of the cap, the count is re-read
// from the database before the calendar opens, and the client wears this badge.
const LAST_SLOT_BADGE = `<span title="One meeting left this week. Another SDR may be booking it right now: the count is re-checked when you open the calendar, and a booking made in the last 2 minutes may not show yet." style="font-size:9px;font-weight:800;color:#92400e;background:#fef3c7;border:1px solid #fde68a;padding:1px 6px;border-radius:8px;letter-spacing:.3px;white-space:nowrap">LAST SLOT — CHECK BEFORE BOOKING</span>`;

/** This week's counted meetings for one client, read from the database now (not the 2-minute copy). */
async function liveMeetingsThisWeek(clientName) {
  // Counted by the database (cc_client_week_meetings): the same rule as before, and not cut off at 1000 rows.
  return Number(await rpc('cc_client_week_meetings', { p_client: clientName, p_week_start: thisWeek() })) || 0;
}

/**
 * Call before showing a client's Calendly link. Only when the client is one meeting short of its cap does it go to
 * the database; then it returns ok:false if the cap is already reached (and updates the local copy so the queue shows
 * it), or ok:true with lastSlot so the caller can warn. A failed read never blocks booking: it says so instead.
 */
export async function checkSlotBeforeBooking(clientName) {
  const r = rankedClients().find(x => x.name === clientName);
  if (!r || !r.lastSlot) return { ok: true };
  try {
    const live = await liveMeetingsThisWeek(clientName);
    if (live >= r.cap) {
      loadAll({ full: true }).then(() => render()).catch(() => {});
      return { ok: false, count: live, cap: r.cap, message: `${clientName} already has ${live}/${r.cap} meetings this week — the cap is reached. Book for another client.` };
    }
    return { ok: true, lastSlot: true, count: live, cap: r.cap, message: `Last slot for ${clientName} this week (${live}/${r.cap}). A booking another SDR made in the last 2 minutes may not show yet.` };
  } catch (e) {
    return { ok: true, lastSlot: true, message: `Could not re-check ${clientName}'s meetings (${e.message}). This is their last slot this week — check before booking.` };
  }
}
if (typeof window !== 'undefined') window.ccCheckSlotBeforeBooking = checkSlotBeforeBooking;

// ─── Shared pieces ───
const UNLIMITED_BADGE = `<span title="Every client has hit the weekly cap, so this client has no limit for the rest of the week." style="font-size:9px;font-weight:800;color:#fff;background:#7c3aed;padding:1px 6px;border-radius:8px;letter-spacing:.3px">UNLIMITED</span>`;
/** Meetings this week against the cap, or a plain count once an unlimited client has reopened. */
function capCell(r) {
  if (r.unlocked) return `<span style="font-size:12px;font-weight:700;color:#6d28d9">${r.bookedWeek} this week · no limit</span>`;
  return bar(r.bookedWeek, r.cap, { cap: true });
}
/** The Manager table's cap cell: the bar, "1 / 2", and a pen that turns the cap into a box (✓ or Enter saves it). */
function managerCapCell(r) {
  const editing = cc.capEdit === r.name;
  const btn = 'border:none;background:none;cursor:pointer;padding:0 2px;font-size:12px;line-height:1';
  const right = editing
    ? `<input type="number" min="1" step="1" value="${r.cap}" data-cc-cap-input onkeydown="if(event.key==='Enter'){event.preventDefault();this.nextElementSibling.click()}" style="width:38px;padding:1px 3px;font-size:11px;border:1px solid var(--purple);border-radius:4px;text-align:center"><button data-action="ccCapSave" data-name="${esc(r.name)}" title="Set the cap" style="${btn};color:#15803d;font-weight:800">✓</button>`
    : `${r.cap}<button data-action="ccCapEdit" data-name="${esc(r.name)}" title="Change ${esc(r.name)}'s weekly cap" style="${btn};color:#94a3b8;margin-left:4px">✎</button>`;
  return `<div style="display:flex;align-items:center;gap:8px">
    <div style="flex:1;height:6px;background:#e2e8f0;border-radius:3px;overflow:hidden"><div style="height:100%;width:${pct(r.bookedWeek, r.cap)}%;background:${r.bookedWeek >= r.cap ? '#9ca3af' : '#3b82f6'}"></div></div>
    <span style="font-size:11px;color:#64748b;white-space:nowrap;display:inline-flex;align-items:center;gap:3px">${r.bookedWeek} / ${right}</span>
  </div>`;
}
function pct(n, d) { return d ? Math.min(100, Math.round(100 * n / d)) : 0; }
function bar(value, target, { suffix = '', higherIsBetter = true, cap = false } = {}) {
  const ok = value == null ? null : higherIsBetter ? value >= target : value <= target;
  // A client's weekly cap is a ceiling, not a target: blue while open, grey once it is full.
  const color = cap ? (value >= target ? '#9ca3af' : '#3b82f6')
    : ok == null ? '#cbd5e1' : ok ? '#16a34a' : (value >= target * 0.6 ? '#d97706' : '#dc2626');
  return `<div style="display:flex;align-items:center;gap:8px">
    <div style="flex:1;height:6px;background:#e2e8f0;border-radius:3px;overflow:hidden"><div style="height:100%;width:${value == null ? 0 : pct(value, target)}%;background:${color}"></div></div>
    <span style="font-size:11px;color:#64748b;white-space:nowrap">${value == null ? '—' : value + suffix} / ${target}${suffix}</span>
  </div>`;
}
function statCard(label, value, target, opts = {}) {
  return `<div style="flex:1;min-width:150px;background:#fff;border:1px solid var(--border);border-radius:10px;padding:12px 14px">
    <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.4px">${label}</div>
    <div style="font-size:24px;font-weight:800;color:#0f172a;margin:4px 0 8px">${value == null ? '—' : value + (opts.suffix || '')}</div>
    ${bar(value, target, opts)}
  </div>`;
}
export const section = (title, body, right = '') => `<div style="background:#f8fafc;border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin-bottom:14px">
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
    <div style="font-size:13px;font-weight:800;color:#0f172a">${title}</div>${right}</div>${body}</div>`;
export const th = 'padding:6px 8px;text-align:left;font-weight:600;color:#64748b;font-size:11px;white-space:nowrap';
export const td = 'padding:7px 8px;border-top:1px solid #e2e8f0;font-size:12px;vertical-align:top';

/** Working days of this week so far, today included (Mon = 1 … Fri–Sun = 5). Weekly targets scale with it. */
function weekdaysSoFar() {
  const dow = new Date(today() + 'T12:00:00').getDay(); // 0 = Sunday
  return dow === 0 || dow === 6 ? 5 : dow;
}

/** Today + this week for a set of dials, against quota (the week's target is pro-rated to today). */
function repStatsHtml(rows) {
  const q = cc.quotas;
  const d = tally(rows, today(), today());
  const w = tally(rows, thisWeek());
  const days = weekdaysSoFar();
  const row = (label, t, dials, conns, booked) => `<div style="margin-bottom:10px">
    <div style="font-size:12px;font-weight:700;color:#334155;margin-bottom:6px">${label}</div>
    <div style="display:flex;gap:10px;flex-wrap:wrap">
      ${statCard('Dials', t.dials, dials)}
      ${statCard('Connections', t.connections, conns)}
      ${statCard('Meetings booked', t.booked, booked)}
      ${statCard('Show rate', t.showRate, q.showRate, { suffix: '%' })}
    </div></div>`;
  return row('Today', d, q.dialsPerDay, q.connectionsPerDay, Math.max(1, Math.round(q.bookedPerWeek / 5)))
    + row(`This week <span style="font-weight:400;color:#94a3b8">(target so far: ${days} of 5 days; full week ${q.dialsPerDay * 5} dials, ${q.bookedPerWeek} meetings)</span>`,
      w, q.dialsPerDay * days, q.connectionsPerDay * days, Math.max(1, Math.round(q.bookedPerWeek * days / 5)));
}

// ─── Header (sub-tabs + sync) ───
/** Managers only: who is dialing now (calling-now.js). Admins see client + acquisition, Ioannis acquisition only. */
function callingNowInput() {
  ensureAcqData();
  // Only today matters: the last 36 h of dials, which the Cold Calling tab's dot already reads every minute
  // (calling-nav.js), so this strip asks the database for nothing of its own.
  const since = new Date(Date.now() - 36 * 3600e3).toISOString();
  const recent = c => (c.called_at || c.calledAt || '') >= since;
  const clientCalls = isAdmin() ? navClientCalls().filter(recent) : [];
  return { clientCalls, acqCalls: getAcqCalls().filter(recent), names: acqNames(), nowMs: Date.now(), admin: isAdmin(), roster: acqRoster() };
}
/** The strip at the top of every Cold Calling sub-tab except Manager, where each rep's status sits under their name
 *  in SDR assignments instead (Lars 2026-12-04). */
function callingNowHtml() {
  if (isSdr() || (state.coldCallSubTab || 'queue') === 'manager') return '';
  return renderCallingNow(callingNowInput());
}

const callbackBadge = () => {
  const n = openCallbackCount(canSeeClient);
  return n ? ` <span style="background:#dc2626;color:#fff;border-radius:9px;padding:0 6px;font-size:10px;font-weight:700">${n}</span>` : '';
};
export function renderColdCallingHeader() {
  ensureColdCallData();
  const sub = state.coldCallSubTab || 'queue';
  const subCs = 'padding:6px 16px;font-size:12px;font-weight:600;font-family:var(--font);cursor:pointer;border:none;border-radius:6px;margin-right:4px';
  const last = [cc.lastCalledAt, cc.meta.last_called_at].filter(Boolean).sort().pop();
  const lastTxt = last ? new Date(last).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never';
  return `${callingNowHtml()}${standingsStripHtml()}<div style="padding:0 20px;margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
    <div style="display:flex;gap:4px">
      ${SUBTABS.filter(t => (t.managerOnly ? !isSdr() : !t.sdrOnly || isSdr())).map(t => `<button data-action="ccSubTab" data-tab="${t.id}" style="${subCs};background:${sub === t.id ? 'var(--purple)' : '#f3f4f6'};color:${sub === t.id ? '#fff' : 'var(--text-muted)'}">${t.label}${t.id === 'callbacks' ? callbackBadge() : ''}</button>`).join('')}
    </div>
    <div style="display:flex;gap:8px;align-items:center">
      ${sub === 'pipeline' ? renderRepFilter() : ''}
      ${sub === 'pipeline' && !isSdr() ? `<button data-action="ccToggleAllLeads" style="padding:4px 12px;font-size:11px;font-weight:600;font-family:var(--font);cursor:pointer;border:1px solid ${state.ccAllLeads ? 'var(--purple)' : 'var(--border)'};border-radius:6px;background:${state.ccAllLeads ? '#f3e8ff' : '#fff'};color:${state.ccAllLeads ? 'var(--purple)' : 'var(--text-muted)'}">${state.ccAllLeads ? 'Showing: all leads' : 'Showing: cold-call leads'}</button>` : ''}
      <span style="font-size:11px;color:${cc.syncFailed ? '#dc2626' : '#94a3b8'};white-space:nowrap"${cc.syncNote && !cc.syncFailed ? ` title="${esc(cc.syncNote)}"` : ''}>${cc.syncFailed ? esc(cc.syncNote) + ' · ' : ''}last dial synced ${esc(lastTxt)}</span>
      <button class="btn btn-ghost" data-action="ccSync" ${cc.syncing ? 'disabled' : ''} title="${cc.syncing ? 'Pulling JustCall…' : 'Refresh from JustCall'}" style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap"><span${cc.syncing ? ' style="animation:spin .7s linear infinite;display:inline-flex"' : ' style="display:inline-flex"'}>${svgIcon('refresh-cw', 12)}</span> Refresh from JustCall</button>
    </div>
  </div>`;
}

// ─── Call Queue (the SDR's start page) ───
function queueHtml() {
  const manager = !isSdr();
  const viewer = manager && cc.queueAs ? cc.queueAs : myEmail();
  const a = assignmentFor(viewer);
  const everyone = rankedClients();
  const ranked = rankedClientsFor(viewer);
  const firstOpen = ranked.find(r => !r.capped);
  let h = '';
  const who = viewer === myEmail() ? 'You call' : `${esc(repName(viewer))} calls`;
  const asPicker = manager ? `<label style="font-size:11px;color:#64748b;display:flex;align-items:center;gap:6px">View the queue as
      <select data-action="ccQueueAs" style="padding:4px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px">
        <option value="">Me (${esc(repName(myEmail()) || 'me')})</option>${callers().filter(e => e !== myEmail()).map(e => `<option value="${esc(e)}" ${cc.queueAs === e ? 'selected' : ''}>${esc(repName(e))}</option>`).join('')}
      </select></label>` : '';
  const scopeLine = !manager || a.mode === 'all' || !ranked.length ? ''
    : `<div style="font-size:12px;color:#334155;background:#eef2ff;border:1px solid #c7d2fe;border-radius:8px;padding:6px 10px;margin-bottom:8px">${who} <b>${esc(assignmentText(a))}</b>: ${ranked.length} of ${everyone.length} cold-calling client${everyone.length === 1 ? '' : 's'}. The sales manager sets this in Manager → SDR assignments.</div>`;
  const rows = ranked.map((r, i) => {
    const status = r.capped
      ? (r.unlimited
        ? `<span style="font-weight:800;color:#6b7280">AT ${r.cap}: unlimited once every client has ${r.cap}</span>`
        : `<span style="font-weight:800;color:#6b7280">CAPPED: do not call until Monday</span>`)
      : r === firstOpen
        ? `<span style="font-weight:800;color:#15803d">CALL NOW</span>`
        : `<span style="color:#64748b">Next</span>`;
    return `<tr style="${r.capped ? 'opacity:.55' : r.snow.active ? 'background:#f0f9ff' : ''}">
      <td style="${td};font-weight:800;color:#0f172a">${i + 1}</td>
      <td style="${td}"><div style="font-weight:700;color:#0f172a">${esc(r.name)}${newClientBadge(r)}${snowBadge(r)}${r.pinned ? ' <span title="Pinned by the sales manager">📌</span>' : ''}${r.lastSlot ? ' ' + LAST_SLOT_BADGE : ''}${r.unlocked ? ' ' + UNLIMITED_BADGE : r.unlimited ? ' <span title="No weekly limit once every client has hit the cap" style="font-size:10px;color:#7c3aed;font-weight:700">∞</span>' : ''}</div>
        <div style="font-size:11px;color:#64748b">${r.retainer ? 'Retainer' : 'Pay per meeting'}${r.client.coldCallEmail ? ' · pass-offs from ' + esc(r.client.coldCallEmail) : ''}</div></td>
      ${zoneCell(r.client)}
      <td style="${td};min-width:160px">${capCell(r)}</td>
      <td style="${td}">${status}</td>
    </tr>`;
  }).join('');
  h += section('Who to call, in this order',
    scopeLine + (ranked.length
      ? `<div style="font-size:12px;color:#475569;margin-bottom:8px${manager ? '' : ';display:none'}">Stay on the client at the top until they have ${ranked.find(r => !r.capped)?.cap ?? cc.quotas.capPerClient} meetings this week, then move down. Retainer clients come first. A capped client's lists are closed until Monday: those meetings don't get paid.${ranked.some(r => r.unlimited) ? ` Clients marked ∞ have no limit, but only after <b>every</b> client on this list has ${cc.quotas.capPerClient}, including the ones below them.` : ''}</div>
        <table style="width:100%;border-collapse:collapse"><thead><tr><th style="${th}">#</th><th style="${th}">Client</th><th style="${th}">Time zone</th><th style="${th}">Meetings this week</th><th style="${th}">Status</th></tr></thead><tbody>${rows}</tbody></table>`
      : everyone.length
        ? `<div style="font-size:13px;color:#334155">No clients assigned today. Reach out to your sales manager for clients.</div>`
        : `<div style="font-size:12px;color:#94a3b8">No clients are switched on for cold calling. A manager turns them on in Manager → Clients.</div>`), asPicker);

  const me = viewer;
  const mine = repCalls(me);
  h += section(`${me === myEmail() ? 'My numbers' : esc(repName(me)) + "'s numbers"}${hasRows(me) ? '' : ' (no dials under ' + esc(me) + ' yet)'}`, repStatsHtml(mine),
    `<span style="font-size:11px;color:#94a3b8">Connections = someone picked up (not no answer, voicemail, bad number or desk DQ)</span>`);

  const clientByName = new Map(coldCallClients().map(c => [c.name, c]));
  const callbacks = state.deals.filter(d => d.pipeline === 'Client' && d.stage === CALLBACK_STAGE &&
      (a.mode === 'all' || !clientByName.has(d.coldCallClient) || covers(a, clientByName.get(d.coldCallClient))))
    .map(d => ({ d, due: callbackDue(d.id) })).sort((a, b) => a.due.localeCompare(b.due));
  const dueNow = callbacks.filter(c => c.due <= today());
  h += section(`Callbacks due (${dueNow.length})`,
    dueNow.length
      ? `<table style="width:100%;border-collapse:collapse"><tbody>${dueNow.map(({ d, due }) => `<tr style="cursor:pointer" data-action="ccOpenDeal" data-id="${esc(d.id)}">
          <td style="${td}"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${due < today() ? '#ef4444' : '#22c55e'};margin-right:6px"></span><b>${esc(d.company || d.contact || 'Lead')}</b></td>
          <td style="${td};color:#475569">${esc(d.coldCallClient || '')}</td>
          <td style="${td}">${esc(d.phone || '')}</td>
          <td style="${td};color:${due < today() ? '#dc2626' : '#15803d'};font-weight:600">${due < today() ? 'overdue since ' + esc(due) : 'due today'}</td></tr>`).join('')}</tbody></table>`
      : `<div style="font-size:12px;color:#94a3b8">Nothing due. ${callbacks.length} callback${callbacks.length === 1 ? '' : 's'} scheduled later. "Under Contract" and "Follow Up" calls land in Pipeline → Callbacks with a reminder, and show up here when it turns green.</div>`);
  return h;
}

// ─── Lead Tracker (every booked meeting, so nobody double-books) ───
async function loadTracker() {
  if (cc.trackerLoading) return;
  cc.trackerLoading = true;
  try {
    const [lt, po] = await Promise.all([
      selectAllPages(() => supabase.from('lead_tracker').select('id,deal_id,client_id,client_name,lead_name,lead_email,date_added,appt_date,appt_time,lead_source,setter').order('created_at', { ascending: false }).order('id')),
      selectAllPages(() => supabase.from('pass_offs').select('id,deal_id,client_id,client_name,company,contact,email,date_passed,appt_date,appt_time').order('date_passed', { ascending: false }).order('id')),
    ]);
    adoptRows(lt, state.clients); adoptRows(po, state.clients);
    const rows = [
      ...lt.map(r => ({ client: r.client_name, lead: r.lead_name, email: r.lead_email, booked: (r.date_added || '').slice(0, 10), appt: [r.appt_date, r.appt_time].filter(Boolean).join(' '), source: (r.lead_source === 'cold_call' ? 'Cold call' : 'Email') + ' · ' + (r.setter || 'Ioannis'), dealId: r.deal_id, id: 'cc-lt-' + r.id, cold: r.lead_source === 'cold_call', company: r.lead_name, where: 'PPM tracker' })),
      ...po.map(r => ({ client: r.client_name, lead: [r.company, r.contact].filter(Boolean).join(' — '), email: r.email, booked: (r.date_passed || '').slice(0, 10), appt: [r.appt_date, r.appt_time].filter(Boolean).join(' '), source: 'Passed off', dealId: r.deal_id, id: 'cc-po-' + r.id, company: r.company, where: 'Retainer pass-off' })),
    ];
    // Booked on the board but not delivered yet: still a booking.
    const delivered = new Set(rows.map(r => r.dealId).filter(Boolean));
    for (const d of state.deals) {
      if (d.pipeline !== 'Client' || !d.bookedDate || delivered.has(d.id) || d.stage === CALLBACK_STAGE) continue;
      rows.push({ client: d.stage, lead: [d.company, d.contact].filter(Boolean).join(' — '), email: d.email, booked: (d.createdDate || d.createdAt || '').slice(0, 10), appt: [d.bookedDate, d.bookedTime].filter(Boolean).join(' '), source: d.leadSource === 'cold_call' ? 'Cold call' : 'Email', dealId: d.id, id: 'cc-deal-' + d.id, cold: d.leadSource === 'cold_call', company: d.company, where: 'On the board' });
    }
    // Newest booking first. The PPM tracker stores the date as M/D/YY text, so sorting that text put 9/9 above
    // 9/30 and September above December (Lars, 2026-12-08). Sort on the real date, show one format.
    const isoOf = (v) => { const p = String(v || '').trim().split('/'); return p.length === 3 && p.every(x => /^\d+$/.test(x)) ? `${+p[2] < 100 ? 2000 + +p[2] : +p[2]}-${p[0].padStart(2, '0')}-${p[1].padStart(2, '0')}` : String(v || '').slice(0, 10); };
    for (const r of rows) { r.bookedIso = isoOf(r.booked); const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.bookedIso); if (m) r.booked = `${+m[2]}/${+m[3]}/${m[1].slice(2)}`; }
    cc.tracker = rows.sort((a, b) => (b.bookedIso || '').localeCompare(a.bookedIso || ''));
  } catch (e) {
    cc.tracker = { error: e.message || String(e) };
  } finally {
    cc.trackerLoading = false;
  }
  render();
}

function trackerHtml() {
  if (!cc.tracker && !cc.trackerLoading) loadTracker();
  const scopeBtn = (id, label) => `<button data-action="ccTrackerScope" data-scope="${id}" style="padding:5px 12px;font-size:12px;font-weight:600;font-family:var(--font);cursor:pointer;border:1px solid ${cc.trackerScope === id ? 'var(--purple)' : 'var(--border)'};border-radius:6px;background:${cc.trackerScope === id ? '#f3e8ff' : '#fff'};color:${cc.trackerScope === id ? 'var(--purple)' : 'var(--text-muted)'}">${label}</button>`;
  const clients = coldCallClients().map(c => c.name).sort();
  const controls = `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
    ${isSdr() ? '' : scopeBtn('all', 'All booked meetings') + ' ' + scopeBtn('mine', 'My bookings')}
    <select data-action="ccTrackerClient" style="padding:5px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px">
      <option value="">All clients</option>${clients.map(n => `<option value="${esc(n)}" ${cc.trackerClient === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
    </select>
    <input id="cc-tracker-search" data-action="ccTrackerSearch" placeholder="Search property, contact, email…" value="${esc(cc.trackerSearch)}" style="flex:1;min-width:200px;padding:5px 10px;font-size:12px;border:1px solid var(--border);border-radius:6px">
  </div>`;
  const q = cc.trackerSearch.toLowerCase().trim();
  const match = (...vals) => !q || vals.some(v => str(v).toLowerCase().includes(q));

  // A rep only ever sees their own meetings (Lars, 2026-12-18): the list below is already cut to the deals they
  // booked by the database, so they get it as it is, with no switch to anyone else's.
  if (cc.trackerScope === 'mine' && !isSdr()) {
    const me = (currentUser && currentUser.email || '').toLowerCase();
    const mine = cc.meets.filter(r => r.agent_email === me && isMeeting(r) &&
      (!cc.trackerClient || r.client_name === cc.trackerClient) && match(r.contact_name, r.campaign_name, r.client_name))
      .sort((a, b) => meetingDate(b).localeCompare(meetingDate(a)));
    return section('My bookings', controls + (mine.length
      ? `<table style="width:100%;border-collapse:collapse"><thead><tr><th style="${th}">Booked on</th><th style="${th}">Client</th><th style="${th}">Contact</th><th style="${th}">List</th><th style="${th}">Showed?</th></tr></thead><tbody>
        ${mine.map(r => `<tr ${r.deal_id && r.deal_id !== 'claiming' ? `style="cursor:pointer" data-action="ccOpenDeal" data-id="${esc(r.deal_id)}"` : ''}>
          <td style="${td}">${esc(meetingDate(r))}</td><td style="${td}">${esc(r.client_name || '?')}</td><td style="${td}">${esc(r.contact_name || '')}</td>
          <td style="${td};color:#64748b">${esc(r.campaign_name || '')}</td>
          <td style="${td}">${r.show_status === 'showed' ? '<b style="color:#15803d">Showed</b>' : r.show_status === 'no_show' ? '<b style="color:#dc2626">No-show</b>' : '<span style="color:#94a3b8">Pending</span>'}</td></tr>`).join('')}</tbody></table>`
      : `<div style="font-size:12px;color:#94a3b8">No meetings booked under ${esc(me)} in the last ${LOOKBACK_DAYS} days.</div>`));
  }

  if (cc.trackerLoading || !cc.tracker) return section(isSdr() ? 'My booked meetings' : 'All booked meetings', controls + '<div style="font-size:12px;color:#94a3b8">Loading…</div>');
  if (cc.tracker.error) return section('All booked meetings', controls + `<div style="font-size:12px;color:#dc2626">Couldn't load the tracker: ${esc(cc.tracker.error)}</div>`);
  const rows = cc.tracker.filter(r => (!cc.trackerClient || r.client === cc.trackerClient) && match(r.lead, r.email, r.client));
  // The property opens its deal card, as on Client Leads → Lead Tracker (Aidan, 2026-12-10). Rows from the old sheet
  // ('migrated-N') or added by hand are matched to a deal by email + company; older rows keep the email in the name field.
  matchLeadCards(cc.tracker.map(r => {
    const email = str(r.email).includes('@') ? str(r.email) : str(r.company).includes('@') ? str(r.company) : '';
    return { id: r.id, dealId: r.dealId, email, company: str(r.company).includes('@') ? str(r.email) : str(r.company) };
  }));
  // Bring back, on rows whose cold-call card is archived (delivered). Loaded apart from the tracker so the list never waits on it.
  if (!cc.passed && !cc.passedLoading) loadPassed();
  const archived = new Set(Array.isArray(cc.passed) ? cc.passed.map(d => d.id) : []);
  const backCell = r => `<td style="${td};text-align:right">${r.dealId && archived.has(r.dealId) ? `<button data-action="ccBringBack" data-id="${esc(r.dealId)}" title="Put this lead back into Pipeline → Callbacks with a call-back reminder" style="font-size:11px;padding:3px 10px;border:1px solid var(--purple);background:#f3e8ff;color:var(--purple);border-radius:6px;cursor:pointer;font-weight:600;white-space:nowrap">Bring back</button>` : ''}</td>`;
  // An SDR's CRM is cold-call cards only (search.js), so an email lead stays plain text for them.
  const leadCell = (r) => {
    const cardId = isSdr() && !r.cold ? '' : leadCardId(r);
    return cardId
      ? `<a href="#" onclick="event.preventDefault();openLeadCard(${jsArg(cardId)})" title="Open the deal card" style="color:#4f46e5;text-decoration:none;cursor:pointer">${esc(r.lead || '')}</a>`
      : esc(r.lead || '');
  };
  return section(`${isSdr() ? 'My booked meetings' : 'All booked meetings'} (${rows.length})`, controls +
    `${isSdr() ? '' : '<div style="font-size:12px;color:#475569;margin-bottom:8px">Every meeting already booked for our clients, from email and cold calls. Check the property here before booking it, so we never book the same lead twice.</div>'}
    <div style="max-height:calc(100vh - 300px);overflow:auto"><table style="width:100%;border-collapse:collapse"><thead style="position:sticky;top:0;background:#f8fafc"><tr><th style="${th}">Booked</th><th style="${th}">Client</th><th style="${th}">Property / contact</th><th style="${th}">Email</th><th style="${th}">Appointment</th><th style="${th}">Source</th><th style="${th}"></th></tr></thead><tbody>
    ${rows.slice(0, 500).map(r => `<tr><td style="${td};white-space:nowrap">${esc(r.booked || '')}</td><td style="${td}">${esc(r.client || '')}</td><td style="${td};font-weight:600">${leadCell(r)}</td><td style="${td};color:#475569">${esc(r.email || '')}</td><td style="${td};white-space:nowrap">${esc(r.appt || '')}</td><td style="${td};color:#64748b" title="${esc(r.where)}">${esc(r.source)}</td>${backCell(r)}</tr>`).join('')}
    </tbody></table></div>`);
}

// ─── Manager ───
/** The line under a client's name: time zone · who calls it. The names are the control: they open a picker that
 *  ticks reps on and off this client, saved through changeAssign() like Manager → SDR assignments below.
 *  Only a rep on "Choose clients" can be ticked here. A rep who has the client through all clients or a time zone
 *  shows ticked and locked with that rule next to the name; "Choose clients" moves them to a list of exactly the
 *  clients they call now, after which the tick works. Nothing here changes a rep's mode on its own. */
function rowAssignHtml(r, people) {
  const client = asAssignClient(r.client);
  const all = coldCallClients().map(asAssignClient);
  const reps = people.map(email => ({ email, a: assignmentFor(email), ...repClientState(assignMap()[email], client) }));
  const on = reps.filter(x => x.assigned);
  const open = cc.assignOpen === r.name;
  const line = `<span role="button" data-action="ccRowAssign" data-name="${esc(r.name)}" title="Choose who calls ${esc(r.name)}" style="border-bottom:1px dotted currentColor;cursor:pointer">${on.length ? esc(on.map(x => repName(x.email)).join(', ')) : 'no SDR assigned'} ▾</span>`;
  const pop = !open ? '' : `<div data-cc-assign-pop style="position:absolute;left:0;top:100%;margin-top:4px;z-index:60;min-width:250px;background:#fff;border:1px solid var(--border);border-radius:8px;box-shadow:0 8px 24px rgba(15,23,42,.16);padding:6px;font-size:12px;font-weight:400;color:#334155;cursor:default">
      ${reps.length ? reps.map(x => {
        const name = repName(x.email);
        const rule = x.editable ? '' : x.via === 'all' ? 'all clients' : x.assigned ? `${client.zone} time zone` : assignmentText(x.a);
        const keeps = all.filter(c => coversClient(x.a, c)).length;
        return `<div style="display:flex;align-items:center;gap:8px;padding:3px 4px;white-space:nowrap">
          <label style="display:flex;align-items:center;gap:6px;flex:1;cursor:${x.editable ? 'pointer' : 'default'}"${x.editable ? '' : ` title="${esc(name)} gets clients by ${x.via === 'all' ? 'all clients' : 'time zone'}"`}>
            <input type="checkbox" data-action="ccRowAssignTick" data-email="${esc(x.email)}" data-name="${esc(r.name)}" ${x.assigned ? 'checked' : ''} ${x.editable ? '' : 'disabled'}> ${esc(name)}</label>
          ${x.editable ? '' : `<span data-cc-assign-rule style="font-size:10px;color:#475569">${esc(rule)}</span>
          <button data-action="ccRowAssignChoose" data-email="${esc(x.email)}" title="Switch ${esc(name)} to chosen clients, keeping the ${keeps} client${keeps === 1 ? '' : 's'} they call now" style="font-size:11px;padding:1px 8px;border:1px solid var(--border);border-radius:6px;background:#fff;color:#334155;cursor:pointer">Choose clients</button>`}
        </div>`;
      }).join('') : '<div style="padding:3px 4px;color:#b45309">No SDRs yet</div>'}${jcHideHtml(r.name)}</div>`;
  return `<div data-cc-assign style="position:relative;font-size:12px;font-weight:400;white-space:nowrap;color:${on.length ? '#334155' : '#b45309'}">${line}${pop}</div>`;
}

/** Who a client's JustCall campaigns can be moved to so no SDR sees them in the dialer: the owners, by first name. */
const JC_OWNER_NAMES = ['aidan', 'ioannis'];
const jcOwners = () => (state.assignableUsers || []).filter(u => u.email && JC_OWNER_NAMES.includes(String(u.name || '').trim().toLowerCase().split(/\s+/)[0]))
  .map(u => ({ email: u.email.toLowerCase(), first: String(u.name).trim().split(/\s+/)[0] }));
/** Bottom of a client's rep picker (admins): take the client's campaigns away from every SDR in JustCall. */
function jcHideHtml(name) {
  if (!isAdmin() || planning()) return '';
  const owners = jcOwners();
  if (!owners.length) return '';
  const note = cc.jcAssign['hide:' + name] || '';
  const h = cc.jcHide[name];
  const picked = h ? h.moves.length - h.off.length : 0;
  const btn = 'font-size:11px;padding:2px 8px;border:1px solid var(--border);border-radius:6px;background:#fff;color:#334155;cursor:pointer;font-weight:600';
  return `<div style="border-top:1px solid var(--border);margin-top:5px;padding:6px 4px 2px;white-space:normal">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;color:#334155;font-weight:600">Remove from SDRs in JustCall: move to
        ${owners.map(o => `<button data-action="ccJcHide" data-name="${esc(name)}" data-email="${esc(o.email)}" ${note.endsWith('…') ? 'disabled' : ''} style="${btn}">${esc(o.first)}</button>`).join('')}</div>
      ${note ? `<div style="margin-top:4px;color:#334155;max-width:320px">${esc(note)}</div>` : ''}
      ${!h ? '' : `<div style="margin-top:6px">${h.moves.map(m => `<label style="display:flex;align-items:flex-start;gap:6px;padding:2px 0;cursor:pointer;white-space:normal">
          <input type="checkbox" data-action="ccJcHideTick" data-name="${esc(name)}" data-id="${esc(m.id)}" ${h.off.includes(Number(m.id)) ? '' : 'checked'}>
          <span>${esc(m.name)} <span style="color:#334155;font-weight:600">(${esc(m.from)})</span></span></label>`).join('')}
        <div style="display:flex;gap:6px;margin-top:6px">
          <button data-action="ccJcHideGo" data-name="${esc(name)}" ${picked ? '' : 'disabled'} style="${btn};background:#0f172a;color:#fff;border-color:#0f172a${picked ? '' : ';opacity:.5'}">Move ${picked} to ${esc(h.agent)}</button>
          <button data-action="ccJcHideCancel" data-name="${esc(name)}" style="${btn}">Cancel</button></div></div>`}</div>`;
}

/** Top of Manager: this week's assignments or next week's plan. */
function planToggleHtml() {
  const changed = Object.keys(cc.assignNext).filter(e => JSON.stringify(normalizeAssignment(cc.assignNext[e])) !== JSON.stringify(normalizeAssignment(cc.assign[e])));
  const chip = (v, label) => `<button data-action="ccPlan" data-plan="${v}" style="font-size:12px;font-weight:700;padding:6px 14px;border-radius:999px;cursor:pointer;border:1px solid ${cc.plan === v ? '#1e1b4b' : 'var(--border)'};background:${cc.plan === v ? '#1e1b4b' : '#fff'};color:${cc.plan === v ? '#fff' : '#334155'}">${label}</button>`;
  const sw = cc.assignSwitched, bad = sw && ((sw.failed || []).length + (sw.left || []).length + (sw.noJustCall || []).length);
  const list = (a, f) => (a || []).map(f).join('; ');
  const problems = !bad ? '' : `<div style="font-size:12px;color:#b45309;margin-top:6px">Switch of ${esc(fmtDay(str(sw.at).slice(0, 10)))}, to fix in JustCall by hand:
      ${(sw.failed || []).length ? ` <b>failed</b> ${esc(list(sw.failed, f => `${f.name} → ${repName(f.to)} (${f.error})`))}.` : ''}
      ${(sw.left || []).length ? ` <b>not moved, no rep to take it</b> ${esc(list(sw.left, l => `${l.name} (still on ${l.with})`))}.` : ''}
      ${(sw.noJustCall || []).length ? ` <b>no JustCall user</b> ${esc(list(sw.noJustCall, e => repName(e)))}.` : ''}</div>`;
  return `<div style="margin-bottom:12px"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      ${chip('now', 'This week')}${chip('next', `Next week${changed.length ? ` · ${changed.length} rep${changed.length === 1 ? '' : 's'} changed` : ''}`)}
      ${planning() ? `<span style="font-size:12px;font-weight:600;color:#334155">Switches by itself on ${esc(fmtDay(switchDay()))}, JustCall included.</span>` : ''}
      ${planning() && Object.keys(cc.assignNext).length ? `<button data-action="ccPlanReset" style="font-size:12px;padding:5px 12px;border:1px solid var(--border);border-radius:6px;background:#fff;color:#334155;cursor:pointer;font-weight:600">Reset to this week</button>` : ''}
    </div>${problems}</div>`;
}

function managerHtml() {
  const everyone = rankedClients();
  const people = callers();
  const as = people.includes(cc.managerAs) ? cc.managerAs : '';
  const ranked = as ? rankedClientsFor(as) : everyone;
  const ownOrder = as ? savedRepOrder(cc.orderByRep, as).length > 0 : cc.order.length > 0;
  // A row that left this view (its rep was just unticked while viewing that rep's queue) takes its picker with it.
  if (cc.assignOpen && !ranked.some(r => r.name === cc.assignOpen)) cc.assignOpen = '';
  let h = planToggleHtml();
  // Display only (manager table, never the rep's queue): cold-call meetings as counted here + email meetings as Analysis counts them.
  const allMeetings = allMeetingsThisWeek({ clients: ranked, entries: state.trackerEntries || [], isEmail: isEmailMeeting, resolveName: resolveClientName });
  // View only: the rows re-sorted by Week or Month meetings. Nothing is saved until "Set this as the call order" is pressed.
  const sort = managerSort();
  const sortBy = cc.managerSortBy === 'month' ? 'month' : 'week';
  const arrow = col => sort && sortBy === col ? (sort === 'asc' ? ' ▲' : ' ▼') : '';
  const sortedBy = sortBy === 'month' ? 'Month meetings' : 'Week meetings';
  const shown = sortedForView(ranked, allMeetings, sort);
  // "Assign in JustCall" for the rep being viewed (admins; a rep must be picked): switches their clients' campaigns to them.
  const jcNote = as ? cc.jcAssign[as] || '' : '';
  const jcBtn = as && isAdmin() && ranked.length && !planning() ? `${jcNote ? `<span style="font-size:11px;color:#475569;max-width:420px">${esc(jcNote)}</span>` : ''}<button data-action="ccJcAssign" data-email="${esc(as)}" ${jcNote.endsWith('…') ? 'disabled' : ''} title="Switch every active JustCall campaign of these clients to ${esc(repName(as))}" style="font-size:11px;padding:4px 10px;border:1px solid var(--border);border-radius:6px;background:#fff;color:#334155;cursor:pointer;font-weight:600;white-space:nowrap">Assign in JustCall</button>` : '';
  const asPicker = `${sort ? `<button data-action="ccSetSortedOrder" title="Save the order shown as ${as ? esc(repName(as)) + '\'s' : 'the'} call queue" style="font-size:11px;padding:4px 10px;border:1px solid var(--purple);border-radius:6px;background:var(--purple);color:#fff;cursor:pointer;font-weight:600">Set this as the call order</button>` : ''}${jcBtn}<label style="font-size:11px;color:#64748b;display:flex;align-items:center;gap:6px">View the queue as
      <select data-action="ccManagerAs" style="padding:4px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px">
        <option value="">All clients</option>${people.map(e => `<option value="${esc(e)}" ${as === e ? 'selected' : ''}>${esc(repName(e))}</option>`).join('')}
      </select></label>`;

  h += section(planning() ? `Clients next week, from ${fmtDay(switchDay())}` : 'Clients this week', ranked.length ? `<table style="width:100%;border-collapse:collapse"><thead><tr>
      <th style="${th}">#</th><th style="${th}">Client</th><th style="${th}">Rep</th><th style="${th}">Time zone</th><th style="${th}">Model</th><th style="${th}">Meetings / cap</th><th style="${th};cursor:pointer;user-select:none" data-action="ccSortAllMeetings" data-col="week" data-cc-sort="${sortBy === 'week' ? sort : ''}" title="Cold-call plus email meetings booked this week. Click to sort.">Week meetings${arrow('week')}</th><th style="${th};cursor:pointer;user-select:none" data-action="ccSortAllMeetings" data-col="month" data-cc-sort="${sortBy === 'month' ? sort : ''}" title="Cold-call plus email meetings booked this calendar month. Click to sort.">Month meetings${arrow('month')}</th><th style="${th}">Dials</th><th style="${th}">Connections</th><th style="${th}">Connect %</th><th style="${th}"></th></tr></thead><tbody>
    ${shown.map((r, i) => {
      const am = allMeetings.get(r.name);
      const t = tally(clientCalls(r.name), thisWeek());
      return `<tr draggable="${sort || cc.assignOpen === r.name || cc.capEdit === r.name ? 'false' : 'true'}" data-cc-row="${esc(r.name)}" style="${r.capped ? 'background:#f1f5f9' : ''}">
        <td style="${td};font-weight:800;white-space:nowrap"><span class="cc-drag" title="${sort ? 'Sorted by ${sortedBy}. Click the ${sortedBy} header until the arrow is gone to drag again.' : 'Drag to move this client up or down the call queue'}" style="cursor:${sort ? 'not-allowed' : 'grab'};color:#94a3b8;margin-right:6px;user-select:none">⋮⋮</span>${i + 1}</td>
        <td style="${td};font-weight:700"><span role="button" data-action="ccClientData" data-name="${esc(r.name)}" title="Cold calling numbers for ${esc(r.name)}" style="cursor:pointer">${esc(r.name)}</span>${newClientBadge(r)}${snowBadge(r)} ${r.unlocked ? UNLIMITED_BADGE : ''}</td>
        <td style="${td}">${rowAssignHtml(r, people)}</td>
        ${zoneCell(r.client)}
        <td style="${td}">${r.retainer ? 'Retainer' : 'PPM'}</td>
        <td style="${td};min-width:150px">${managerCapCell(r)}</td>
        <td style="${td}" data-cc-all-meetings title="${am.coldCall} cold call + ${am.email} email">${state.trackerLoaded ? am.total : '…'}</td>
        <td style="${td}" data-cc-month-meetings title="${am.coldCallMonth} cold call + ${am.emailMonth} email">${state.trackerLoaded ? am.totalMonth : '…'}</td>
        <td style="${td}">${t.dials}</td><td style="${td}">${t.connections}</td><td style="${td}">${t.connectRate == null ? '—' : t.connectRate + '%'}</td>
        <td style="${td};white-space:nowrap"><button data-action="ccSnow" data-name="${esc(r.name)}" title="${r.snow.active ? 'Take this client off snowstorm priority for now' : 'Flag this client as a snowstorm client for the next ' + SNOW_MANUAL_DAYS + ' days'}" style="font-size:11px;padding:3px 9px;border:1px solid ${r.snow.active ? '#0284c7' : 'var(--border)'};border-radius:6px;background:${r.snow.active ? '#e0f2fe' : '#fff'};color:${r.snow.active ? '#0369a1' : '#334155'};cursor:pointer;font-weight:600">${r.snow.active ? '❄️ End snow priority' : '❄️ Snow priority'}</button></td></tr>`;
    }).join('')}</tbody></table>
    <div style="font-size:11px;color:#94a3b8;margin-top:6px">Drag a client by ⋮⋮ to move it up or down the call queue. Any client can go anywhere. ⭐ New clients start at the top for ${NEW_CLIENT_DAYS} days after onboarding. ❄️ Snowstorm clients are flagged from the day before a storm until ${SNOW_AFTER_DAYS} days after it (forecast for each snow client's watch cities${cc.snowUpdated ? ', checked ' + esc(new Date(cc.snowUpdated).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) : ''}). ${ownOrder ? `<b style="color:#475569">Using ${as ? esc(repName(as)) + '\'s own' : 'your'} dragged order.</b> <button data-action="ccResetOrder" style="font-size:11px;padding:1px 8px;border:1px solid var(--border);border-radius:6px;background:#fff;color:#334155;cursor:pointer">${as ? 'Reset to the all-clients order' : 'Reset to automatic order'}</button>` : cc.order.length ? 'Using the all-clients dragged order.' : 'Automatic order: fewest meetings this week first.'} The week resets every Monday.</div>`
    : `<div style="font-size:12px;color:#94a3b8">${as && everyone.length ? 'No cold-calling clients in ' + esc(assignmentText(assignmentFor(as))) + '.' : 'No clients switched on yet. Use the list below.'}</div>`, `<div style="display:flex;align-items:center;gap:10px">${asPicker}</div>`);

  // Reps: one row each, every number coloured against its quota (the week pro-rated to today).
  const rq = cc.quotas, days = weekdaysSoFar();
  const cell = (v, target, suffix = '', period = '') => {
    const color = v == null ? '#94a3b8' : v >= target ? '#15803d' : v >= target * 0.6 ? '#b45309' : '#dc2626';
    return `<td style="${td};font-weight:700;color:${color}" title="${period ? period + ' · ' : ''}target ${target}${suffix}">${v == null ? '—' : v + suffix}</td>`;
  };
  const reps = [...new Set(cc.core.filter(r => r.call_date >= thisWeek() || r.call_date === today()).map(r => r.agent_email).filter(Boolean))].sort();
  h += section(planning() ? `SDR assignments next week, from ${fmtDay(switchDay())}` : 'SDR assignments', assignmentsHtml(everyone));


  h += section('Reps', reps.length ? `<table style="width:100%;border-collapse:collapse"><thead>
      <tr><th style="${th}"></th><th style="${th};border-left:1px solid #e2e8f0" colspan="3">Today</th><th style="${th};border-left:1px solid #e2e8f0" colspan="4">This week</th><th style="${th};border-left:1px solid #e2e8f0">Last ${LOOKBACK_DAYS} days</th></tr>
      <tr><th style="${th}">Rep</th><th style="${th};border-left:1px solid #e2e8f0">Dials</th><th style="${th}">Connections</th><th style="${th}">Booked</th>
        <th style="${th};border-left:1px solid #e2e8f0">Dials</th><th style="${th}">Connections</th><th style="${th}">Connect %</th><th style="${th}">Booked</th><th style="${th};border-left:1px solid #e2e8f0">Show rate</th></tr></thead><tbody>
      ${reps.map(email => {
        const mine = repCalls(email);
        const d = tally(mine, today(), today());
        const w = tally(mine, thisWeek());
        const all = tally(mine);
        return `<tr><td style="${td}"><b>${esc(repName(email))}</b><div style="font-size:10px;color:#94a3b8">${esc(email)}</div></td>
          ${cell(d.dials, rq.dialsPerDay, '', 'Today')}${cell(d.connections, rq.connectionsPerDay, '', 'Today')}${cell(d.booked, Math.max(1, Math.round(rq.bookedPerWeek / 5)), '', 'Today')}
          ${cell(w.dials, rq.dialsPerDay * days, '', 'This week')}${cell(w.connections, rq.connectionsPerDay * days, '', 'This week')}<td style="${td}" title="This week">${w.connectRate == null ? '—' : w.connectRate + '%'}</td>
          ${cell(w.booked, Math.max(1, Math.round(rq.bookedPerWeek * days / 5)), '', 'This week')}${cell(all.showRate, rq.showRate, '%', 'Last ' + LOOKBACK_DAYS + ' days').replace('<td style="', '<td style="border-left:1px solid #e2e8f0;')}</tr>`;
      }).join('')}</tbody></table>
      <div style="font-size:11px;color:#94a3b8;margin-top:6px">Green = on quota, amber = within 60%, red = behind. The week's targets count ${days} of 5 working days so far. Show rate is over the last ${LOOKBACK_DAYS} days (it needs the meetings to have happened).</div>`
    : '<div style="font-size:12px;color:#94a3b8">No dials this week yet.</div>');

  // When each rep was dialing (a bar per rep for one day) and which hours of the day book meetings (Aidan, 2026-12-15).
  h += section('Meetings by client, per week', clientWeeksHtml());
  h += dialTimesHtml();

  // Reps who dialed in the last 30 days (not just this week), so Monday mornings still show the 30-day numbers.
  const last30 = addDays(today(), -29);
  const reps30 = [...new Set(cc.core.filter(r => r.call_date >= last30).map(r => r.agent_email).filter(Boolean))].sort();
  h += section('$ per dial: what each rep makes every time they click dial', renderDollarsPerDial(reps30.map(email => {
    const mine = repCalls(email);
    return { name: repName(email), email, periods: { today: tally(mine, today(), today()), week: tally(mine, thisWeek()), last30: tally(mine, last30) } };
  })));
  h += `<div style="font-size:12px;color:#64748b;margin:-6px 0 14px">Each rep over past weeks (the chart) is on the <a data-action="ccSubTab" data-tab="leaderboard" style="color:var(--purple);font-weight:700;cursor:pointer">Leaderboard</a>, which the SDRs see too.</div>`;

  // Dispositions this week, per client: where the dials go (list quality shows up in bad number / desk DQ).
  const order = ['booked', 'under_contract', 'follow_up', 'not_interested', 'manager_not_around', 'picked_up', 'no_answer', 'voicemail', 'bad_number', 'desk_dq'];
  const week = segFrom(thisWeek()); // this week's dials per client and outcome, counted by the database
  const dialsIn = rows => rows.reduce((n, r) => n + r.n, 0);
  const byClient = Array.isArray(week) ? ranked.map(r => ({ name: r.name, rows: week.filter(x => x.client_name === r.name) })).filter(x => dialsIn(x.rows)) : [];
  h += section('Dispositions this week', !Array.isArray(week) ? LAZY_NOTE(week) : byClient.length ? `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th style="${th}">Client</th>
      ${order.map(o => `<th style="${th}">${esc(OUTCOME_LABEL[o])}</th>`).join('')}<th style="${th}">Dials</th></tr></thead><tbody>
      ${[...byClient, { name: 'All clients', rows: week }].map(x => { const dials = dialsIn(x.rows); return `<tr${x.name === 'All clients' ? ' style="font-weight:700;background:#f1f5f9"' : ''}><td style="${td}">${esc(x.name)}</td>
        ${order.map(o => { const n = dialsIn(x.rows.filter(r => r.outcome === o)); return `<td style="${td};color:${n ? '#0f172a' : '#cbd5e1'}">${n}${n && dials ? `<span style="color:#94a3b8;font-size:10px"> ${Math.round(100 * n / dials)}%</span>` : ''}</td>`; }).join('')}
        <td style="${td};font-weight:700">${dials}</td></tr>`; }).join('')}</tbody></table></div>
      <div style="font-size:11px;color:#94a3b8;margin-top:6px">"Picked up (no disposition)" = JustCall connected the call but no outcome was picked. Every call should get one.</div>`
    : '<div style="font-size:12px;color:#94a3b8">No dials this week yet.</div>');

  const booked = cc.meets.filter(isMeeting).sort((a, b) => meetingDate(b).localeCompare(meetingDate(a)));
  h += section('Booked meetings: did they show?', booked.length ? `<div style="font-size:12px;color:#475569;margin-bottom:8px">The client tells us in their reply to the pass-off (within 24 hours of the meeting). Mark it here; it drives every show rate.</div>
    <table style="width:100%;border-collapse:collapse"><thead><tr><th style="${th}">Booked</th><th style="${th}">Client</th><th style="${th}">Contact</th><th style="${th}">Rep</th><th style="${th}">Showed?</th></tr></thead><tbody>
    ${booked.map(r => `<tr><td style="${td}">${esc(meetingDate(r))}</td><td style="${td}">${esc(r.client_name || '?')}</td><td style="${td}">${esc(r.contact_name || '')}</td><td style="${td}">${esc(repName(r.agent_email))}</td>
      <td style="${td};white-space:nowrap">${['showed', 'no_show'].map(s => `<button data-action="ccShow" data-id="${r.call_id}" data-status="${s}" style="font-size:11px;padding:3px 9px;margin-right:4px;border-radius:6px;cursor:pointer;border:1px solid ${r.show_status === s ? (s === 'showed' ? '#16a34a' : '#dc2626') : 'var(--border)'};background:${r.show_status === s ? (s === 'showed' ? '#dcfce7' : '#fee2e2') : '#fff'};font-weight:600">${s === 'showed' ? 'Showed' : 'No-show'}</button>`).join('')}</td></tr>`).join('')}
    </tbody></table>` : `<div style="font-size:12px;color:#94a3b8">No booked meetings in the last ${LOOKBACK_DAYS} days.</div>`);

  const q = cc.quotas;
  const qInput = (key, label) => `<label style="display:flex;flex-direction:column;gap:3px;font-size:11px;font-weight:600;color:#64748b">${label}
    <input type="number" min="0" id="ccq-${key}" value="${esc(q[key])}" style="width:110px;padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px"></label>`;
  h += section('Quotas (per rep)', `<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end">
      ${qInput('dialsPerDay', 'Dials / day')}${qInput('connectionsPerDay', 'Connections / day')}${qInput('bookedPerWeek', 'Meetings / week')}${qInput('showRate', 'Show rate %')}${qInput('capPerClient', 'Cap / client / week')}
      <button class="btn btn-primary" data-action="ccSaveQuotas" style="font-size:12px">Save quotas</button></div>`);

  const active = (state.clients || []).filter(c => c.status !== 'inactive').sort((a, b) => a.name.localeCompare(b.name));
  h += section('Which clients we cold call for', `<div style="display:flex;flex-wrap:wrap;gap:6px">
    ${active.map(c => `<label style="display:flex;align-items:center;gap:6px;padding:5px 10px;border:1px solid ${isOn(c.coldCalling) ? '#7c3aed' : 'var(--border)'};border-radius:6px;background:${isOn(c.coldCalling) ? '#f5f3ff' : '#fff'};font-size:12px;cursor:pointer">
      <input type="checkbox" data-action="ccToggleClient" data-id="${esc(c.id)}" ${isOn(c.coldCalling) ? 'checked' : ''}> ${esc(c.name)} <span style="color:#94a3b8;font-size:10px">${str(c.billingModel) === 'retainer' ? 'retainer' : 'PPM'}</span></label>`).join('')}
    </div><div style="font-size:11px;color:#94a3b8;margin-top:6px">A client switched on gets a column on the Pipeline and a row in the Call Queue. Give them a cold-call inbox in Settings → Clients so pass-offs go from it.</div>`);

  // Industries: a lot of numbers, so it sits at the bottom, closed until someone opens it (Aidan, 2026-11-18).
  h += `<details style="background:#f8fafc;border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin-bottom:14px"${window.ccIndustriesOpen ? ' open' : ''} ontoggle="window.ccIndustriesOpen=this.open">
    <summary style="cursor:pointer;font-size:13px;font-weight:800;color:#0f172a">Industries: keep / watch / cut <span style="font-size:11px;font-weight:400;color:#94a3b8">${yearRows()} dials in the last ${LOOKBACK_DAYS} days · click to open</span></summary>
    <div style="margin-top:10px">${industryVerdictTable()}</div></details>`;

  h += section('SDR access', `<div style="font-size:12px;color:#475569">An SDR signs in with Google and sees only this tab: a company account invited as <b>sdr</b>, or a personal Gmail added under Settings → Users → <b>Approved Gmail accounts</b>. Give them a JustCall Sales Dialer seat under the same email, so their dials count as theirs.</div>`);
  return h;
}

// ─── Manager: when each rep was dialing, and booking rate by hour of day (cc-dial-times.js) ───
// The database counts the dials per rep and hour (cc_hour_table) and hands over one day's dials for the bars
// (cc_day_dials); the meetings are the rows this tab already holds, read on the same clocks.
function dialTimesHtml() {
  ensureAcqData();
  const zone = new Map((state.clients || []).map(c => [c.name, zoneOf(c)]));
  // Acquisition dials only draw on the day bar; only the days around the picked one are worth an Eastern-day lookup.
  const acqCalls = isAdmin() ? getAcqCalls().filter(c => c.agent_email && c.calledAt).map(c => ({ email: String(c.agent_email).toLowerCase(), calledAt: c.calledAt, durationS: c.durationS, get day() { return etDay(c.calledAt); } })) : [];
  const dialed = new Set([...cc.meta.agents.filter(a => Number(a.nt) > 0).map(a => a.e.toLowerCase()), ...cc.core.map(r => (r.agent_email || '').toLowerCase())]);
  const nameOf = email => { const n = repName(email); return n === email ? (acqNames().get(email) || email) : n; };
  return renderDialTimes({ section, acqCalls, today: today(), nameOf, firstDay: cc.meta.first_day || '',
    reps: callers().filter(e => dialed.has(e)).map(e => ({ email: e, name: repName(e) })),
    /** One day's dials and the reps who dialed that week, or null while loading / { error }. */
    dayDials: day => {
      const e = lazy(cc.dayDials, day, async () => { const d = await rpc('cc_day_dials', { p_day: day }); return { weekEmails: d.week_emails || [], calls: d.calls || [] }; });
      return e.error ? { error: e.error } : e.data;
    },
    /** Dials per rep and hour for a range of days, with the meetings booked on those dials, or null while loading / { error }. */
    hours: range => {
      const from = range.from && range.from > sinceYear() ? range.from : sinceYear();
      const e = lazy(cc.hours, from + '|' + range.to, async () => (await rpc('cc_hour_table', { p_from: from, p_to: range.to })).rows || []);
      if (e.error) return { error: e.error };
      if (!e.data) return null;
      const meets = cc.meets.filter(r => !r._tracker && r.called_at && r.call_date >= range.from && r.call_date <= range.to)
        .map(r => ({ email: (r.agent_email || '').toLowerCase(), hp: hourIn(r.called_at, ianaOf(zone.get(r.client_name) || '')), he: hourIn(r.called_at, EASTERN) }));
      return { rows: e.data, meets };
    } });
}

// ─── Manager: each rep over past weeks, one line per rep (Aidan, 2026-11-16) ───
// Hiring more SDRs, he wants to see at a glance who puts in the dials and who does not, week over week, and set the
// standard from it. Same tally() as the Reps table above, so a week here equals that table's "This week" column.
// Every number carries its period: the axis, the tooltip and the table all name the week or the day.
const TREND_METRICS = [
  { key: 'dials', label: 'Dials', quota: q => q.dialsPerDay },
  { key: 'connections', label: 'Connects', quota: q => q.connectionsPerDay },
  { key: 'booked', label: 'Booked appointments', quota: q => q.bookedPerWeek / 5 },
  { key: 'noShow', label: 'No-shows', quota: null },
];
// Categorical slots in fixed order (dataviz default palette, validated light 2026-11-18). A rep keeps their colour
// whatever the range: it follows their place in the full caller list, not the reps who happen to be on screen.
const REP_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
const trend = { metric: 'dials', gran: 'week', weeks: 8, trade: '', client: '' };

// Trade filter (Aidan, 2026-11-18: "HVAC vs landscaping … we are not booking enough HVAC appointments"). Clients carry no
// trade field, so it is read off the client's name and service list; HVAC wins when both match.
const TRADES = ['HVAC', 'Landscaping', 'Other'];
const _tradeCache = new Map();
function tradeOf(clientName) {
  if (!clientName) return ''; // a dial with no client belongs to no trade
  if (_tradeCache.has(clientName)) return _tradeCache.get(clientName);
  const c = (state.clients || []).find(x => x.name === clientName);
  const txt = (String(clientName || '') + ' ' + (c ? [].concat(c.services || []).join(' ') : '')).toLowerCase();
  const t = /hvac|heating|air condition|refrigerat|rooftop unit|airlast/.test(txt) ? 'HVAC'
    : /landscap|lawn|mow|grounds|landcare|turf|snow/.test(txt) ? 'Landscaping' : 'Other';
  if (c) _tradeCache.set(clientName, t);
  return t;
}
let _trend = null; // what is drawn, for the hover

const shortDate = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The periods on the x axis: the last N weeks (Monday starts), or every weekday in them plus any weekend day with dials. */
function trendPeriods() {
  const cur = thisWeek(), t = today(), out = [];
  for (let i = trend.weeks - 1; i >= 0; i--) {
    const from = addDays(cur, -7 * i);
    if (trend.gran === 'week') {
      const partial = from === cur;
      out.push({ from, to: addDays(from, 6), partial, axis: shortDate(from),
        long: partial ? `This week so far (Mon ${shortDate(from)} – ${DOW[new Date(t + 'T12:00:00').getDay()]} ${shortDate(t)})` : `Week of Mon ${shortDate(from)}`,
        head: partial ? 'This week (so far)' : `Wk of ${shortDate(from)}` });
      continue;
    }
    for (let k = 0; k < 7; k++) {
      const d = addDays(from, k);
      if (d > t) break;
      if (k >= 5 && !cc.core.some(r => r.call_date === d)) continue;
      out.push({ from: d, to: d, partial: d === t, axis: k === 0 ? shortDate(d) : '', long: `${DOW[(k + 1) % 7]} ${shortDate(d)}${d === t ? ' (today, so far)' : ''}`, head: `${DOW[(k + 1) % 7]} ${shortDate(d)}` });
    }
  }
  return out;
}

/** Manager: meetings booked per week for every client we cold call for now, all reps, last 8 weeks. It sat under the
 *  leaderboard chart until 2026-12-18 (Lars: reps don't need a per-client table). */
function clientWeeksHtml() {
  const cur = thisWeek(), weeks = [...Array(8).keys()].map(i => addDays(cur, -7 * i)); // newest first
  const count = (name, from, to) => cc.ltMeetings.filter(r => r.client === name && r.day >= from && r.day <= to).length;
  const rows = coldCallClients().map(c => ({ name: c.name, vals: weeks.map(w => count(c.name, w, addDays(w, 6))), total: count(c.name, weeks[7], today()) }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  if (!rows.length) return '<div style="font-size:12px;color:#94a3b8">No clients are switched on for cold calling.</div>';
  const num = 'text-align:right;font-variant-numeric:tabular-nums';
  return `<div style="overflow-x:auto;border:1px solid var(--border);border-radius:8px;background:#fff"><table style="border-collapse:collapse;width:100%">
    <thead><tr><th style="${th}">Client</th><th style="${th}">Trade</th><th style="${th};text-align:right">Last 8 weeks</th>${weeks.map((w, i) => `<th style="${th};text-align:right${i ? '' : ';color:#94a3b8'}">${i ? 'Wk of ' + esc(shortDate(w)) : 'This week (so far)'}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr><td style="${td};white-space:nowrap;font-weight:700;color:#1e1b4b">${esc(r.name)}</td><td style="${td};color:#64748b">${esc(tradeOf(r.name))}</td>
      <td style="${td};${num};font-weight:800">${r.total}</td>
      ${r.vals.map((v, i) => `<td style="${td};${num};color:${i === 0 ? '#94a3b8' : v ? '#0f172a' : '#cbd5e1'}">${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function repTrendsHtml() {
  const bookedOnly = !boardDetail();
  const m = bookedOnly ? BOOKED_METRIC : TREND_METRICS.find(x => x.key === trend.metric) || TREND_METRICS[0];
  const periods = trendPeriods();
  if (!periods.length) return '<div style="font-size:12px;color:#94a3b8">No days in range.</div>';
  // A rep's colour follows their place in the full caller list, so the admins are dropped after the colours are set.
  const onBoard = new Set(boardEmails(callers(), state.assignableUsers));
  const everyone = callers();
  const sdrs = new Set((state.assignableUsers || []).filter(u => u.role === 'sdr').map(u => (u.email || '').toLowerCase()));
  const start = periods[0].from, end = periods[periods.length - 1].to;
  // Reps with a dial in the range, plus every SDR login even at zero — a flat line is the point.
  const filtered = !!(trend.trade || trend.client);
  const pool = selectCalls(r => (!trend.trade || tradeOf(r.client_name) === trend.trade) && (!trend.client || r.client_name === trend.client));
  const reps = everyone.map((email, i) => {
    const mine = sub(pool, r => r.agent_email === email);
    const vals = periods.map(p => tally(mine, p.from, p.to)[m.key]);
    return { email, name: repName(email), short: repName(email).split(' ')[0], color: REP_COLORS[i] || '#94a3b8', vals, total: tally(mine, start, end)[m.key], dials: tally(mine, start, end).dials };
  }).filter(r => (r.dials > 0 || (!filtered && sdrs.has(r.email))) && (!bookedOnly || onBoard.has(r.email)));
  // With two or more reps, the team total is drawn too (dark, thicker): the trend for the trade or client as a whole.
  // On the reps' booked-only view it is the total of the reps shown, so it never carries an admin's meetings.
  const teamPool = bookedOnly ? sub(pool, r => onBoard.has(r.agent_email)) : pool;
  if (reps.length > 1) reps.push({ email: '', name: 'All reps', short: 'All', color: '#1e293b', team: true,
    vals: periods.map(p => tally(teamPool, p.from, p.to)[m.key]), total: tally(teamPool, start, end)[m.key] });

  const unit = trend.gran === 'week' ? 'week' : 'day';
  const quota = m.quota && !filtered ? +(m.quota(cc.quotas) * (trend.gran === 'week' ? 5 : 1)).toFixed(1) : null;
  const rangeTxt = `last ${trend.weeks} weeks (${shortDate(start)} – ${shortDate(today())})`;
  const chip = (key, val, label) => `<button data-action="ccTrend" data-key="${key}" data-val="${val}" style="padding:4px 11px;border:1px solid ${String(trend[key]) === String(val) ? '#1e1b4b' : 'var(--border)'};border-radius:999px;background:${String(trend[key]) === String(val) ? '#1e1b4b' : '#fff'};color:${String(trend[key]) === String(val) ? '#fff' : '#334155'};font-size:11px;font-weight:600;cursor:pointer">${label}</button>`;
  const controls = `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
    ${bookedOnly ? '' : TREND_METRICS.map(x => chip('metric', x.key, x.label)).join('') + '<span style="width:1px;height:18px;background:#e2e8f0;margin:0 4px"></span>'}${chip('gran', 'week', 'Per week')}${chip('gran', 'day', 'Per day')}
    <span style="width:1px;height:18px;background:#e2e8f0;margin:0 4px"></span>${[4, 8, 12].map(n => chip('weeks', n, n + ' weeks')).join('')}
    <span style="width:1px;height:18px;background:#e2e8f0;margin:0 4px"></span>${chip('trade', '', 'All trades')}${TRADES.filter(t => [...dialedClients()].some(c => tradeOf(c) === t)).map(t => chip('trade', t, t)).join('')}
    <select data-action="ccTrendClient" style="padding:4px 8px;font-size:11px;border:1px solid ${trend.client ? '#1e1b4b' : 'var(--border)'};border-radius:999px;font-weight:600;color:#334155">
      <option value="">${trend.trade ? 'All ' + esc(trend.trade) + ' clients' : 'All clients'}</option>
      ${[...dialedClients()].filter(c => !trend.trade || tradeOf(c) === trend.trade).sort().map(c => `<option value="${esc(c)}" ${trend.client === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
    </select></div>`;
  const scopeTxt = trend.client ? esc(trend.client) : trend.trade ? esc(trend.trade) + ' clients' : '';
  if (!reps.length) return controls + `<div style="font-size:12px;color:#94a3b8">No dials${scopeTxt ? ' for ' + scopeTxt : ''} in the ${rangeTxt}.</div>`;

  // The chart: one y scale (the metric), one line per rep, the quota as a dashed reference.
  const W = 1000, H = 240, L = 34, R = 110, T = 12, B = 24, n = periods.length;
  const max = Math.max(1, quota || 0, ...reps.flatMap(r => r.vals));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500].find(s => Math.ceil(max / s) <= 5) || 1000;
  const top = Math.ceil(max / step) * step;
  const x = i => n === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (n - 1);
  const y = v => T + (1 - v / top) * (H - T - B);
  let s = '';
  for (let v = 0; v <= top; v += step) s += `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${v ? '#eef0f3' : '#d1d5db'}"/><text x="${L - 5}" y="${(y(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#9ca3af">${v}</text>`;
  let lastX = -Infinity;
  periods.forEach((p, i) => { if (!p.axis || x(i) - lastX < 44) return; lastX = x(i); s += `<text x="${x(i).toFixed(1)}" y="${H - 7}" text-anchor="middle" font-size="10" fill="#6b7280">${esc(p.axis)}</text>`; });
  if (quota != null && quota <= top) s += `<line x1="${L}" x2="${W - R}" y1="${y(quota).toFixed(1)}" y2="${y(quota).toFixed(1)}" stroke="#64748b" stroke-dasharray="5 4"/><text x="${W - R + 6}" y="${(y(quota) + 3.5).toFixed(1)}" font-size="10" fill="#64748b">quota ${quota}/${unit}</text>`;
  // End labels: each rep's name at their last point, nudged apart so two reps on the same value stay readable.
  const ends = reps.map(r => ({ r, y: y(r.vals[n - 1]) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 12) ends[k].y = ends[k - 1].y + 12;
  for (let k = ends.length - 1; k >= 0; k--) ends[k].y = Math.min(ends[k].y, H - B - 12 * (ends.length - 1 - k)); // keep them above the axis
  for (const r of [...reps].sort((a, b) => (b.team ? 1 : 0) - (a.team ? 1 : 0))) { // team total first, so reps draw on top of it
    const pts = r.vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    // The period still running is dashed: its number is only part of a week (or day).
    const done = periods[n - 1].partial ? pts.slice(0, -1) : pts;
    if (done.length > 1) s += `<polyline fill="none" stroke="${r.color}" stroke-width="${r.team ? 3 : 2}" stroke-linejoin="round" stroke-linecap="round" points="${done.join(' ')}"/>`;
    if (periods[n - 1].partial && n > 1) s += `<polyline fill="none" stroke="${r.color}" stroke-width="2" stroke-dasharray="4 4" points="${pts.slice(-2).join(' ')}"/>`;
    if (n <= 70) s += r.vals.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="4" fill="${periods[i].partial ? '#fff' : r.color}" stroke="${periods[i].partial ? r.color : '#fff'}" stroke-width="${periods[i].partial ? 2 : 1.5}"/>`).join('');
  }
  for (const e of ends) s += `<text x="${W - R + 6}" y="${(e.y + 3.5).toFixed(1)}" font-size="11" font-weight="700" fill="#334155">${esc(e.r.short)} ${e.r.vals[n - 1]}</text>`;
  _trend = { periods, reps, xs: periods.map((_, i) => x(i)), W, label: m.label, unit };
  const svg = `<div id="cc-trend-wrap" style="position:relative"><svg viewBox="0 0 ${W} ${H}" style="display:block;width:100%;height:auto" onmousemove="ccTrendHover(event)" onmouseleave="ccTrendLeave()">${s}
    <line id="cc-trend-xh" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="#9ca3af" stroke-dasharray="3 3" style="display:none"/></svg>
    <div id="cc-trend-tip" style="display:none;position:absolute;pointer-events:none;background:#fff;border:1px solid var(--border);border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.12);padding:8px 10px;font-size:11px;min-width:200px;z-index:5"></div></div>`;

  // The numbers underneath, newest period first, every column headed by its period.
  const cols = [...periods.keys()].reverse();
  const table = `<div style="overflow-x:auto;margin-top:10px;border:1px solid var(--border);border-radius:8px;background:#fff"><table style="border-collapse:collapse;width:100%">
    <thead><tr><th style="${th}">${esc(m.label)} per ${unit}</th><th style="${th};text-align:right" title="${esc(shortDate(start))} – ${esc(shortDate(today()))}">Last ${trend.weeks} weeks</th>${cols.map(i => `<th style="${th};text-align:right${periods[i].partial ? ';color:#94a3b8' : ''}">${esc(periods[i].head)}</th>`).join('')}</tr></thead>
    <tbody>${reps.map(r => `<tr${r.team ? ' style="background:#f1f5f9"' : ''}><td style="${td};white-space:nowrap"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${r.color};margin-right:6px"></span><b>${esc(r.name)}</b></td>
      <td style="${td};text-align:right;font-variant-numeric:tabular-nums;font-weight:800;color:#0f172a" title="${esc(r.name)}: ${r.total} ${esc(m.label.toLowerCase())}, ${esc(rangeTxt)}">${r.total}</td>
      ${cols.map(i => { const v = r.vals[i], c = quota == null || periods[i].partial ? '#0f172a' : v >= quota ? '#15803d' : v >= quota * 0.6 ? '#b45309' : '#dc2626';
        return `<td style="${td};text-align:right;font-variant-numeric:tabular-nums;font-weight:600;color:${periods[i].partial ? '#94a3b8' : c}" title="${esc(r.name)}: ${v} ${esc(m.label.toLowerCase())}, ${esc(periods[i].long)}">${v}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;

  const note = {
    dials: 'Every Sales Dialer dial, on the day it was made.',
    connections: 'Dials that reached someone (everything except no answer, voicemail, bad number and desk DQ).',
    booked: 'Meetings on the Lead Tracker, on the day they were added (the booking date, not the meeting date). Called Back and removed leads are not counted.',
    noShow: 'Booked meetings marked No-show in "Booked meetings: did they show?" below, counted in the period they were booked. A meeting nobody has marked yet counts as neither, so recent weeks fill in late.',
  }[m.key];
  return controls + svg + table + `<div style="font-size:11px;color:#94a3b8;margin-top:6px">${note} ${filtered ? 'Filtered to ' + scopeTxt + ': no quota line (quotas are per rep across all clients). Trade is read from each client\'s name and services. ' : ''}${quota != null ? `Dashed grey line = the quota (${quota} ${esc(m.label.toLowerCase())} per ${unit}, from Quotas below); table colours: green on quota, amber within 60%, red behind.` : ''} The ${unit === 'week' ? 'current week' : 'current day'} is dashed and greyed: it is not over yet. Weeks run Monday–Sunday.</div>`;
}

window.ccTrendHover = (ev) => {
  const t = _trend, svg = ev.currentTarget, wrap = document.getElementById('cc-trend-wrap'), tip = document.getElementById('cc-trend-tip');
  if (!t || !svg || !wrap || !tip) return;
  const box = svg.getBoundingClientRect(), px = (ev.clientX - box.left) / box.width * t.W;
  let i = 0;
  for (let k = 1; k < t.xs.length; k++) if (Math.abs(t.xs[k] - px) < Math.abs(t.xs[i] - px)) i = k;
  const xh = document.getElementById('cc-trend-xh');
  if (xh) { xh.setAttribute('x1', t.xs[i]); xh.setAttribute('x2', t.xs[i]); xh.style.display = ''; }
  const rows = [...t.reps].sort((a, b) => b.vals[i] - a.vals[i]);
  tip.innerHTML = `<div style="font-weight:700;color:#1f2937">${esc(t.periods[i].long)}</div><div style="color:#94a3b8">${esc(t.label)} per ${t.unit}</div>
    <table style="border-collapse:collapse;margin-top:4px">${rows.map(r => `<tr><td style="padding:1px 6px 1px 0"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${r.color}"></span></td><td style="padding:1px 10px 1px 0;color:#374151">${esc(r.name)}</td><td style="text-align:right;font-weight:700;color:#1f2937;font-variant-numeric:tabular-nums">${r.vals[i]}</td></tr>`).join('')}</table>`;
  const wb = wrap.getBoundingClientRect();
  tip.style.display = '';
  tip.style.left = `${Math.min(ev.clientX - wb.left + 14, wb.width - 230)}px`;
  tip.style.top = `${Math.max(0, ev.clientY - wb.top - 20)}px`;
};
window.ccTrendLeave = () => {
  const tip = document.getElementById('cc-trend-tip'), xh = document.getElementById('cc-trend-xh');
  if (tip) tip.style.display = 'none';
  if (xh) xh.style.display = 'none';
};

// ─── Leaderboard: everyone sees it, SDRs included (Aidan, 2026-11-18: "we want it to be a comp") ───
// Ranked on meetings booked, the only number a rep sees (Lars + Aidan, 2026-12-18: a rep who books on few dials must
// not look like they are slacking, and nobody should pace themselves on someone else's dials). Admins are not ranked.
// A manager can switch dials and connects on for the check-in call. Same tally() as everywhere else.
const BOOKED_METRIC = TREND_METRICS.find(x => x.key === 'booked');
const board = { period: 'week', detail: false };
const boardDetail = () => !isSdr() && board.detail;
const longDate = d => `${DOW[new Date(d + 'T12:00:00').getDay()]} ${shortDate(d)}`;
const periodDates = p => p.from === p.to ? longDate(p.from) : `${longDate(p.from)} – ${longDate(p.to)}`;
/** Every ranked rep with their numbers in each period, placed on meetings booked in the period picked. A rep with
 *  no meeting in it has no place yet. */
function boardRows(periods, pickKey, pool = allCalls()) {
  const sdrs = new Set((state.assignableUsers || []).filter(u => u.role === 'sdr').map(u => (u.email || '').toLowerCase()));
  const since = periods.map(p => p.from).sort()[0];
  return rankByBooked(boardEmails(callers(), state.assignableUsers).map(email => {
    const mine = sub(pool, r => r.agent_email === email);
    const by = Object.fromEntries(periods.map(p => [p.key, tally(mine, p.from, p.to)]));
    return { email, name: repName(email), by, booked: by[pickKey].booked, active: sdrs.has(email) || mine.core.some(r => r.call_date >= since) };
  }).filter(r => r.active));
}
const medal = place => ['🥇', '🥈', '🥉'][place - 1] || `<span style="color:#94a3b8;font-weight:700">${place}</span>`;

/** This week's standings, on top of every Cold Calling sub-tab for every role. Click it for the full board. */
function standingsStripHtml() {
  if (!cc.loaded || cc.error) return '';
  const rows = boardRows(boardPeriods(today()), 'week');
  if (!rows.length) return '';
  const me = myEmail();
  return `<div data-action="ccSubTab" data-tab="leaderboard" style="margin:0 20px 8px;padding:7px 14px;display:flex;align-items:center;gap:6px 18px;flex-wrap:wrap;background:#1e1b4b;border-radius:10px;cursor:pointer">
    <span style="font-size:11px;font-weight:800;letter-spacing:.06em;color:#c4b5fd;text-transform:uppercase;white-space:nowrap">Meetings booked this week</span>
    ${rows.map(r => `<span style="display:inline-flex;align-items:center;gap:5px;font-size:13px;white-space:nowrap;color:#fff;${r.email === me ? 'background:rgba(255,255,255,.16);border-radius:999px;padding:1px 9px' : ''}">
      <span style="font-size:14px">${r.booked ? medal(r.place) : ''}</span><span style="font-weight:600">${esc(r.name.split(' ')[0])}</span><b style="font-size:15px;font-variant-numeric:tabular-nums">${r.booked}</b></span>`).join('')}
  </div>`;
}

function leaderboardHtml() {
  const periods = boardPeriods(today());
  const pick = periods.find(p => p.key === board.period) || periods[1];
  const detail = boardDetail();
  const pool = selectCalls(r => (!trend.trade || tradeOf(r.client_name) === trend.trade) && (!trend.client || r.client_name === trend.client));
  const rows = boardRows(periods, pick.key, pool);
  const me = myEmail();
  const scope = trend.client ? ' · ' + esc(trend.client) : trend.trade ? ' · ' + esc(trend.trade) + ' clients' : '';
  const chip = (on, attrs, label) => `<button ${attrs} style="padding:4px 11px;border:1px solid ${on ? '#1e1b4b' : 'var(--border)'};border-radius:999px;background:${on ? '#1e1b4b' : '#fff'};color:${on ? '#fff' : '#334155'};font-size:11px;font-weight:600;cursor:pointer">${label}</button>`;
  const controls = `<div style="display:flex;gap:6px;align-items:center">${periods.map(p => chip(p.key === pick.key, `data-action="ccBoardPeriod" data-val="${p.key}"`, p.label)).join('')}
    ${isSdr() ? '' : '<span style="width:1px;height:18px;background:#e2e8f0;margin:0 4px"></span>' + chip(detail, 'data-action="ccBoardDetail"', 'Dials + connects')}</div>`;
  const edge = ';border-left:1px solid #e2e8f0';
  const cell = (v, p, what, on) => `<td style="${td};text-align:right;font-variant-numeric:tabular-nums;font-weight:${on ? 800 : 600};font-size:${on ? 16 : 13}px;color:${on ? '#1e1b4b' : v ? '#334155' : '#cbd5e1'}${on ? ';background:#f5f3ff' : ''}" title="${esc(what)}, ${esc(p.label.toLowerCase())} (${esc(periodDates(p))})">${v}</td>`;
  const table = rows.length ? `<table style="width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--border);border-radius:8px"><thead>
      <tr><th style="${th}"></th><th style="${th}"></th>${detail ? `<th style="${th};text-align:center${edge}" colspan="2">${esc(pick.label)}</th>` : ''}<th style="${th};text-align:center${edge}" colspan="${periods.length}">Meetings booked</th></tr>
      <tr><th style="${th}">#</th><th style="${th}">Rep</th>${detail ? `<th style="${th};text-align:right${edge}">Dials</th><th style="${th};text-align:right">Connects</th>` : ''}
        ${periods.map((p, i) => `<th style="${th};text-align:right${i ? '' : edge}${p.key === pick.key ? ';color:#1e1b4b' : ''}" title="${esc(periodDates(p))}">${esc(p.label)}<div style="font-weight:500;color:#94a3b8;white-space:nowrap">${esc(p.from === p.to ? longDate(p.from) : shortDate(p.from) + ' – ' + shortDate(p.to))}</div></th>`).join('')}</tr></thead><tbody>
      ${rows.map(r => `<tr><td style="${td};font-size:16px;width:34px;text-align:center">${r.booked ? medal(r.place) : '<span style="color:#cbd5e1">–</span>'}</td>
        <td style="${td}"><b>${esc(r.name)}</b>${r.email === me ? ' <span style="font-size:10px;color:var(--purple);font-weight:700">YOU</span>' : ''}</td>
        ${detail ? cell(r.by[pick.key].dials, pick, 'Dials') + cell(r.by[pick.key].connections, pick, 'Connects') : ''}
        ${periods.map(p => cell(r.by[p.key].booked, p, 'Meetings booked', p.key === pick.key)).join('')}</tr>`).join('')}</tbody></table>`
    : '<div style="font-size:12px;color:#94a3b8">Nobody on the board yet.</div>';
  return section(`Leaderboard: meetings booked ${esc(pick.label.toLowerCase())}${scope}`, table, controls)
    + section(detail ? 'Each rep over past weeks' : 'Meetings booked, each rep over past weeks', repTrendsHtml());
}

// ─── Manager: how work is split between SDRs ───
function assignmentsHtml(ranked) {
  const people = callers();
  if (!people.length) return '<div style="font-size:12px;color:#94a3b8">No SDRs yet. Give someone the sdr role in Settings → Users.</div>';
  const clients = ranked.map(r => r.client);
  const zones = [...new Set(clients.map(zoneOf))].sort(byZone);
  const chip = (on, attrs, label, sub) => `<label style="display:inline-flex;align-items:center;gap:5px;padding:4px 9px;margin:0 6px 6px 0;border:1px solid ${on ? '#7c3aed' : 'var(--border)'};border-radius:6px;background:${on ? '#f5f3ff' : '#fff'};font-size:12px;cursor:pointer">
      <input type="checkbox" ${attrs} ${on ? 'checked' : ''}> ${esc(label)}${sub ? ` <span style="color:#94a3b8;font-size:10px">${esc(sub)}</span>` : ''}</label>`;
  const live = isAdmin() ? callingNowInput() : null;
  const rows = people.map(email => {
    const a = assignmentFor(email);
    const mine = clients.filter(c => covers(a, c));
    const picker = a.mode === 'zones'
      ? zones.map(z => { const n = clients.filter(c => zoneOf(c) === z).length; return chip(a.zones.includes(z), `data-action="ccAssignZone" data-email="${esc(email)}" data-zone="${esc(z)}"`, z, `${n} client${n === 1 ? '' : 's'}`); }).join('')
      : a.mode === 'clients'
        ? clients.map(c => chip(a.clients.includes(c.name), `data-action="ccAssignClient" data-email="${esc(email)}" data-name="${esc(c.name)}"`, c.name, zoneOf(c))).join('')
        : '';
    return `<tr><td style="${td};width:190px"><b>${esc(repName(email))}</b><div style="font-size:10px;color:#94a3b8">${esc(email)}</div>${live ? `<div class="cn-cell" style="font-size:11px;margin-top:3px">${renderCallingFor(live, email)}</div>` : ''}</td>
      <td style="${td};width:170px"><select data-action="ccAssignMode" data-email="${esc(email)}" style="padding:5px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px">
        ${[['all', 'All clients'], ['zones', 'By time zone'], ['clients', 'Choose clients']].map(([v, l]) => `<option value="${v}" ${a.mode === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td style="${td}">${picker}<div style="font-size:11px;color:${mine.length ? '#475569' : '#b45309'};${picker ? 'margin-top:2px' : ''}">${mine.length ? `Calls ${mine.length} of ${clients.length}: ${esc(mine.map(c => c.name).join(', '))}` : 'Calls no one right now'}</div></td></tr>`;
  }).join('');
  const orphans = clients.filter(c => !coveredBy(c).length);
  const noZone = clients.filter(c => zoneOf(c) === NO_TZ);
  return `<div style="font-size:12px;color:#475569;margin-bottom:8px">Choose per SDR how they get their clients. <b>By time zone</b> gives them every cold-calling client in those zones, including clients switched on later. <b>Choose clients</b> gives them exactly the clients ticked. An SDR's Call Queue, callbacks and Pipeline show only their clients; the order and the weekly cap stay the same for everyone.</div>
    <table style="width:100%;border-collapse:collapse"><thead><tr><th style="${th}">SDR</th><th style="${th}">How they get work</th><th style="${th}">Their clients</th></tr></thead><tbody>${rows}</tbody></table>
    ${orphans.length ? `<div style="font-size:12px;color:#b45309;margin-top:8px"><b>No SDR calls:</b> ${esc(orphans.map(c => c.name).join(', '))}</div>` : ''}
    ${noZone.length ? `<div style="font-size:11px;color:#94a3b8;margin-top:4px">No time zone set for ${esc(noZone.map(c => c.name).join(', '))}: set it in Settings → Clients, or they only reach an SDR given all clients or picked by name.</div>` : ''}`;
}

// ─── Industries: which segment books meetings, ranked from the dials ───
// Ranked on the cautious end of meetings per 100 dials (the 95% Wilson lower bound), so 1 booking in 3 dials can't
// outrank 6 in 380. Ties (every segment at 0 booked) break on under-contract calls (future pipeline), then on the
// share of dials that reached a person, then on the lowest desk-DQ rate (how well the list fits). Segments with
// fewer than MIN_DIALS dials are listed after the rest: too early to rank against them.
// wilsonLow, MIN_DIALS and segmentRows: cc-stats.js.

function rankingTable(segs, label) {
  const pctTxt = v => Math.round(100 * v) + '%';
  return `<table style="width:100%;border-collapse:collapse"><thead><tr>
    <th style="${th}">#</th><th style="${th}">${label}</th><th style="${th}">Dials</th><th style="${th}">Reached a person</th>
    <th style="${th}">Meetings</th><th style="${th}" title="Meetings booked per 100 dials">Per 100 dials</th>
    <th style="${th}" title="Cautious estimate (95% lower bound): what the ranking uses">Ranked on</th>
    <th style="${th}">Under contract</th><th style="${th}" title="Not a fit for this client (desk DQ)">Desk DQ</th><th style="${th}">Not interested</th></tr></thead><tbody>
    ${segs.map((s, i) => {
      const early = s.dials < MIN_DIALS;
      return `<tr style="${early ? 'color:#94a3b8' : ''}">
        <td style="${td};font-weight:800">${i + 1}</td>
        <td style="${td}"><b style="color:${early ? '#94a3b8' : '#0f172a'}">${esc(s.name)}</b>${early ? ` <span style="font-size:9px;font-weight:700;background:#f1f5f9;color:#64748b;padding:1px 6px;border-radius:8px">TOO EARLY (&lt;${MIN_DIALS} dials)</span>` : ''}
          <div style="font-size:10px;color:#94a3b8">${esc(s.clients.join(', '))}</div></td>
        <td style="${td}">${s.dials}</td>
        <td style="${td}">${pctTxt(s.connectRate)}</td>
        <td style="${td};font-weight:800;color:${s.booked ? '#15803d' : 'inherit'}">${s.booked}</td>
        <td style="${td}">${s.per100.toFixed(1)}</td>
        <td style="${td}">≥ ${s.low.toFixed(1)}</td>
        <td style="${td}">${s.underContract}</td>
        <td style="${td};color:${s.dqRate >= 0.4 && !early ? '#dc2626' : 'inherit'}">${pctTxt(s.dqRate)}</td>
        <td style="${td}">${s.dials ? pctTxt(s.notInterested / s.dials) : '—'}</td></tr>`;
    }).join('')}</tbody></table>`;
}

// ─── Manager: the per-client numbers again, per industry, with a keep / cut call ───
// The verdict asks one question: at the average booking rate across every industry, how likely is it that this
// industry would have booked this few meetings or fewer in this many dials? Under 10% = it is genuinely worse, cut it.
// Or the list doesn't fit: 0 meetings in CUT_MIN_DIALS+ dials with over half the properties disqualified at the desk.
const CUT_BELOW = 0.1;
const CUT_MIN_DIALS = 100, CUT_DQ = 0.5;
function binomCdf(k, n, p) {
  let term = Math.pow(1 - p, n), sum = term;
  for (let i = 1; i <= k; i++) { term *= (n - i + 1) / i * p / (1 - p); sum += term; }
  return Math.min(1, sum);
}
function industryVerdict(s, avg) {
  if (s.dials < MIN_DIALS) return { label: 'Too early', color: '#64748b', bg: '#f1f5f9', why: `Under ${MIN_DIALS} dials` };
  if (s.booked / s.dials >= avg) return { label: 'Keep', color: '#15803d', bg: '#dcfce7', why: 'Books at or above the average rate' };
  const expected = avg * s.dials;
  const chance = binomCdf(s.booked, s.dials, avg);
  const why = `${s.booked} booked in ${s.dials} dials; the average rate would give ${expected.toFixed(1)}. Chance it's just bad luck: ${Math.round(100 * chance)}%`;
  const misfit = !s.booked && s.dials >= CUT_MIN_DIALS && s.dqRate > CUT_DQ;
  if (chance < CUT_BELOW || misfit) {
    return { label: 'Cut', color: '#fff', bg: '#dc2626', why: misfit ? `0 meetings in ${s.dials} dials and ${Math.round(100 * s.dqRate)}% of properties disqualified at the desk: the list doesn't fit. ${why}` : why };
  }
  return { label: 'Watch', color: '#b45309', bg: '#fef3c7', why };
}
function industryVerdictTable() {
  // Every dial of the year and this week's, per industry: counted by the database (cc_segment_cube).
  const year = segFrom(), week = segFrom(thisWeek());
  if (!Array.isArray(year) || !Array.isArray(week)) return LAZY_NOTE(Array.isArray(year) ? week : year);
  const total = segTally({ seg: year, meets: cc.meets });
  const avg = total.dials ? total.booked / total.dials : 0;
  const segs = segmentRows({ seg: year, meets: cc.meets }, industryOf);
  if (!segs.length) return '<div style="font-size:12px;color:#94a3b8">No dials yet.</div>';
  const pctTxt = v => v == null ? '—' : v + '%';
  return `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead>
    <tr><th style="${th}" colspan="2"></th><th style="${th};border-left:1px solid #e2e8f0" colspan="4">This week</th><th style="${th};border-left:1px solid #e2e8f0" colspan="7">All dials</th></tr>
    <tr><th style="${th}">#</th><th style="${th}">Industry</th>
      <th style="${th};border-left:1px solid #e2e8f0">Dials</th><th style="${th}">Connections</th><th style="${th}">Connect %</th><th style="${th}">Meetings</th>
      <th style="${th};border-left:1px solid #e2e8f0">Dials</th><th style="${th}">Connections</th><th style="${th}">Connect %</th><th style="${th}">Meetings</th><th style="${th}">Dials / meeting</th><th style="${th}">Showed / no-show</th><th style="${th}">Verdict</th></tr></thead><tbody>
    ${segs.map((s, i) => {
      const meets = cc.meets.filter(r => industryOf(r) === s.name);
      const w = segTally({ seg: week.filter(r => industryOf(r) === s.name), meets: meets.filter(r => meetingDate(r) >= thisWeek()) });
      const a = segTally({ seg: year.filter(r => industryOf(r) === s.name), meets });
      const v = industryVerdict(s, avg);
      return `<tr>
        <td style="${td};font-weight:800">${i + 1}</td>
        <td style="${td}"><b>${esc(s.name)}</b><div style="font-size:10px;color:#94a3b8">${esc(s.clients.join(', '))}</div></td>
        <td style="${td};border-left:1px solid #e2e8f0">${w.dials}</td><td style="${td}">${w.connections}</td><td style="${td}">${pctTxt(w.connectRate)}</td><td style="${td};font-weight:700">${w.booked}</td>
        <td style="${td};border-left:1px solid #e2e8f0">${a.dials}</td><td style="${td}">${a.connections}</td><td style="${td}">${pctTxt(a.connectRate)}</td>
        <td style="${td};font-weight:800;color:${a.booked ? '#15803d' : 'inherit'}">${a.booked}</td>
        <td style="${td}">${a.booked ? Math.round(a.dials / a.booked) : '—'}</td>
        <td style="${td}">${a.showed} / ${a.noShow}</td>
        <td style="${td}"><span title="${esc(v.why)}" style="font-size:10px;font-weight:800;color:${v.color};background:${v.bg};padding:2px 8px;border-radius:8px;cursor:help;white-space:nowrap">${v.label}</span></td></tr>`;
    }).join('')}</tbody></table></div>
    <div style="font-size:11px;color:#94a3b8;margin-top:6px">Average across every industry: ${total.booked} meetings in ${total.dials} dials (1 per ${total.booked ? Math.round(total.dials / total.booked) : '—'}).
      <b>Cut</b> = it books so far below that average that bad luck explains it less than ${Math.round(100 * CUT_BELOW)}% of the time, or it has 0 meetings in ${CUT_MIN_DIALS}+ dials with over ${Math.round(100 * CUT_DQ)}% desk DQ (the properties aren't a fit). <b>Watch</b> = below average but too few dials to be sure. Hover a verdict for the numbers.</div>`;
}

/** Manager → click a client's name: this week against the cap, what has worked for them, showed / no-show. */
export function clientColdCallStatsHtml(clientName) {
  const r = rankedClients().find(x => x.name === clientName);
  const mine = clientCalls(clientName);
  const w = tally(mine, thisWeek());
  // All-time: the year's dials for this client per industry (cc_segment_cube), with the meetings held here.
  const year = segFrom();
  const yearSel = { seg: Array.isArray(year) ? year.filter(x => x.client_name === clientName) : [], meets: mine.meets };
  const a = segTally(yearSel);
  const segs = Array.isArray(year) ? segmentRows(yearSel, industryOf) : null;
  const cap = r ? r.cap : (Number(cc.quotas.capPerClient) || 2);
  const box = (label, v) => `<div style="flex:1;min-width:90px"><div style="font-size:10px;color:#64748b;font-weight:600;text-transform:uppercase">${label}</div><div style="font-size:18px;font-weight:800;color:#0f172a">${v}</div></div>`;
  return `<div style="margin-bottom:16px;padding:12px;background:#f5f3ff;border-radius:8px;border:1px solid #ddd6fe">
    <div style="font-size:11px;font-weight:700;color:#6d28d9;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Cold calling this week${r && r.unlocked ? ' · ' + UNLIMITED_BADGE : r && r.capped ? ' · <span style="color:#fff;background:#6b7280;padding:1px 6px;border-radius:8px;font-size:9px">CAPPED</span>' : r && r.lastSlot ? ' · ' + LAST_SLOT_BADGE : ''}</div>
    <div style="margin-bottom:10px">${r && r.unlocked ? capCell(r) : bar(w.booked, cap, { cap: true })}<div style="font-size:10px;color:#94a3b8;margin-top:2px">${r && r.unlimited ? `meetings this week / weekly cap (unlimited once every client has ${cap})` : 'meetings this week / weekly cap'}</div></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px">${box('Dials', w.dials)}${box('Connections', w.connections)}${box('Connect %', w.connectRate == null ? '—' : w.connectRate + '%')}${box('All-time meetings', `${a.booked}<span style="font-size:11px;color:#64748b;font-weight:600"> / ${segs ? a.dials : '…'} dials</span>`)}${box('Showed / no-show', `${a.showed} / ${a.noShow}`)}</div>
    ${!segs ? LAZY_NOTE(year) : segs.length ? `<table style="width:100%;border-collapse:collapse"><thead><tr><th style="${th}">Industry</th><th style="${th}">Dials</th><th style="${th}">Reached a person</th><th style="${th}">Meetings</th><th style="${th}">Desk DQ</th></tr></thead><tbody>
      ${segs.map(s => `<tr><td style="${td}">${esc(s.name)}</td><td style="${td}">${s.dials}</td><td style="${td}">${Math.round(100 * s.connectRate)}%</td><td style="${td};font-weight:700;color:${s.booked ? '#15803d' : 'inherit'}">${s.booked}</td><td style="${td}">${Math.round(100 * s.dqRate)}%</td></tr>`).join('')}
    </tbody></table>` : '<div style="font-size:12px;color:#94a3b8">No dials for this client yet.</div>'}
  </div>`;
}

// The client each open list is narrowed to, after a rename.
keepNames(now => {
  cc.trackerClient = now(cc.trackerClient);
  trend.client = now(trend.client);
  if (cc.industryFilter?.client) cc.industryFilter.client = now(cc.industryFilter.client);
  if (Array.isArray(cc.passed)) for (const r of cc.passed) r.client = clientNameNow(state.clients, r.client_id, r.client);
});

function industriesHtml() {
  const f = cc.industryFilter || { days: 0, client: '' };
  const since = f.days ? new Date(Date.now() - f.days * 864e5).toISOString().slice(0, 10) : '';
  // The dials in the range, per industry / property type / client / outcome, counted by the database; the meetings
  // are the rows held here, cut to the same range and client.
  const cube = segFrom(since);
  const inClient = r => !f.client || r.client_name === f.client;
  const rows = { seg: Array.isArray(cube) ? cube.filter(inClient) : [], meets: cc.meets.filter(r => (!since || r.call_date >= since) && inClient(r)) };
  const clients = [...dialedClients()].sort();
  const controls = `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
    <select data-action="ccIndustryDays" style="padding:5px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px">
      ${[[0, 'All dials'], [7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']].map(([d, l]) => `<option value="${d}" ${f.days === d ? 'selected' : ''}>${l}</option>`).join('')}
    </select>
    <select data-action="ccIndustryClient" style="padding:5px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px">
      <option value="">All clients</option>${clients.map(n => `<option value="${esc(n)}" ${f.client === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
    </select>
    <span style="font-size:11px;color:#94a3b8">${Array.isArray(cube) ? rowCount(rows) : '…'} dials</span></div>`;
  if (!Array.isArray(cube)) return section('Industries ranked by meetings booked', controls + LAZY_NOTE(cube));
  const how = `<div style="font-size:11px;color:#94a3b8;margin-top:8px">Ranked on meetings per 100 dials, using the cautious end of the range (95% lower bound), so a lucky small sample can't outrank a proven one. Ties go to more under-contract calls, then more dials that reached a person, then fewer desk DQs. Segments under ${MIN_DIALS} dials are greyed and listed last: too early to judge. Industry = as the fulfillment dashboard names it: the lead list the dialed phone was built from (a phone in no fulfillment list uses the JustCall list's name); property type = read from the property's name (a name with no telling word takes its list's segment).</div>`;
  const ind = segmentRows(rows, industryOf);
  const prop = segmentRows(rows, r => r.property_type);
  const best = ind.find(s => s.dials >= MIN_DIALS && s.booked);
  return section('Industries ranked by meetings booked', controls +
      (best ? `<div style="font-size:12px;color:#334155;margin-bottom:10px">Best so far: <b>${esc(best.name)}</b>, ${best.booked} meeting${best.booked === 1 ? '' : 's'} in ${best.dials} dials (${best.per100.toFixed(1)} per 100).</div>` : '') +
      (ind.length ? rankingTable(ind, 'Industry') : '<div style="font-size:12px;color:#94a3b8">No dials yet.</div>') + how)
    + section('Property types ranked by meetings booked', prop.length ? rankingTable(prop, 'Property type') : '<div style="font-size:12px;color:#94a3b8">No dials yet.</div>');
}

// ─── Feedback: the caller's notes on lists, for whoever builds them ───
const FEEDBACK_KINDS = ['Wrong property type', 'Outside service area', 'Bad / wrong numbers', 'Segment that works', 'Idea for a list', 'Other'];

async function loadFeedback() {
  if (cc.feedbackLoading) return;
  cc.feedbackLoading = true;
  const { data, error } = await supabase.from('cold_call_feedback').select('*').order('created_at', { ascending: false }).limit(500);
  cc.feedback = error ? { error: error.message } : (data || []);
  cc.feedbackLoading = false;
  render();
}

function feedbackHtml() {
  if (!cc.feedback && !cc.feedbackLoading) loadFeedback();
  const clients = coldCallClients().map(c => c.name).sort();
  const lists = [...new Set([...cc.meta.campaigns, ...cc.meets.map(r => r.campaign_name)].filter(Boolean))].sort();
  const industries = [...new Set([...cc.meta.industries, ...cc.meets.map(industryOf)])].filter(i => i !== 'Unclassified').sort();
  const sel = (id, opts, blank) => `<select id="${id}" style="padding:6px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px;max-width:240px"><option value="">${blank}</option>${opts.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join('')}</select>`;
  const form = section('Give feedback on a list', `<div style="font-size:12px;color:#475569;margin-bottom:8px">Anything about the lists you're calling: wrong kinds of properties, bad numbers, what's working, an idea for the next list. It goes to whoever builds the lists, and you'll see here when it's been dealt with.</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">
      ${sel('ccfb-kind', FEEDBACK_KINDS, 'What kind of feedback?')}
      ${sel('ccfb-client', clients, 'Client (optional)')}
      ${sel('ccfb-list', lists, 'List (optional)')}
      ${sel('ccfb-industry', industries, 'Industry (optional)')}
    </div>
    <textarea id="ccfb-note" rows="3" placeholder="e.g. Most of this list are stores inside a bigger building. They don't control the landscaping." style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);margin-bottom:8px"></textarea>
    <button class="btn btn-primary" data-action="ccFeedbackSubmit" style="font-size:12px">Send feedback</button>`);
  if (!cc.feedback || cc.feedbackLoading) return form + section('Feedback', '<div style="font-size:12px;color:#94a3b8">Loading…</div>');
  if (cc.feedback.error) return form + section('Feedback', `<div style="font-size:12px;color:#dc2626">${esc(cc.feedback.error)}</div>`);
  const open = cc.feedback.filter(f => f.status === 'open');
  const closed = cc.feedback.filter(f => f.status !== 'open');
  const item = f => {
    const meta = [f.client_name, f.campaign_name, f.industry].filter(Boolean).map(esc).join(' · ');
    const fromCall = /^call (\d{4}-\d{2}-\d{2})/.exec(f.source || '');
    const when = new Date(fromCall ? fromCall[1] + 'T12:00:00' : f.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + (fromCall ? ' call' : '');
    const closedTxt = f.status === 'done' ? 'Done' : "Won't do";
    return `<div style="background:#fff;border:1px solid var(--border);border-radius:8px;padding:10px 12px;margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div><span style="font-size:10px;font-weight:700;background:#f3e8ff;color:#7c3aed;padding:2px 7px;border-radius:8px">${esc(f.kind)}</span>
          ${meta ? `<span style="font-size:11px;color:#64748b;margin-left:6px">${meta}</span>` : ''}</div>
        <span style="font-size:11px;color:#94a3b8;white-space:nowrap">${esc(f.author_name || f.author_email || '')} · ${esc(when)}</span>
      </div>
      <div style="font-size:12px;color:#0f172a;margin-top:6px;white-space:pre-wrap">${esc(f.note)}</div>
      ${f.status !== 'open' ? `<div style="font-size:11px;margin-top:6px;color:${f.status === 'done' ? '#15803d' : '#64748b'}"><b>${closedTxt}</b>${f.resolution ? ': ' + esc(f.resolution) : ''}${f.resolved_by ? ' (' + esc(f.resolved_by) + ')' : ''}</div>`
        : !isSdr() ? `<div style="display:flex;gap:6px;margin-top:8px">
          <input id="ccfb-res-${esc(f.id)}" placeholder="What changed (shown to the caller)" style="flex:1;padding:5px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px">
          <button data-action="ccFeedbackResolve" data-id="${esc(f.id)}" data-status="done" style="font-size:11px;padding:4px 10px;border:1px solid #16a34a;background:#dcfce7;color:#15803d;border-radius:6px;cursor:pointer;font-weight:600">Done</button>
          <button data-action="ccFeedbackResolve" data-id="${esc(f.id)}" data-status="wont_do" style="font-size:11px;padding:4px 10px;border:1px solid var(--border);background:#fff;color:#64748b;border-radius:6px;cursor:pointer;font-weight:600">Won't do</button></div>`
        : '<div style="font-size:11px;color:#b45309;margin-top:6px">Open</div>'}
    </div>`;
  };
  return form + section(`Open (${open.length})`, open.length ? open.map(item).join('') : '<div style="font-size:12px;color:#94a3b8">Nothing open.</div>')
    + (closed.length ? section(`Dealt with (${closed.length})`, closed.map(item).join('')) : '');
}

// Manager has two views for Lars and Aidan (Lars, 2026-12-18): the Manager page and Call Reviews (call-reviews.js).
// Everyone else who can open Manager sees the Manager page alone, with no toggle.
function managerViewHtml() {
  if (!isFounder()) return managerHtml();
  const view = cc.managerView === 'reviews' ? 'reviews' : 'manager';
  const tab = (v, label) => `<button data-action="ccManagerView" data-view="${v}" style="font-size:13px;font-weight:700;padding:7px 16px;cursor:pointer;border:0;border-bottom:3px solid ${view === v ? 'var(--purple)' : 'transparent'};background:none;color:${view === v ? 'var(--purple)' : '#475569'}">${label}</button>`;
  return `<div style="display:flex;gap:4px;border-bottom:1px solid var(--border);margin-bottom:14px">${tab('manager', 'Manager')}${tab('reviews', 'Call Reviews')}</div>${view === 'reviews' ? renderCallReviews() : managerHtml()}`;
}

// ─── Sub-tab dispatcher (everything except the Pipeline board, which render.js draws) ───
export function renderColdCallingView() {
  const sub = state.coldCallSubTab || 'queue';
  let body;
  if (!cc.loaded) body = '<div style="padding:40px;text-align:center;color:var(--text-muted)">Loading cold calls…</div>';
  else if (cc.error) body = section('Couldn\'t load the call log', `<div style="font-size:12px;color:#dc2626">${esc(cc.error)}</div>`);
  else if (sub === 'tracker') body = trackerHtml();
  else if (sub === 'manager' && !isSdr()) body = managerViewHtml();
  else if (sub === 'acquisition' && !isSdr()) body = renderAcquisitionTab();
  else if (sub === 'mypay' && isSdr()) body = renderMyPay();
  else if (sub === 'leaderboard') body = leaderboardHtml();
  else if (sub === 'industries' && !isSdr()) body = industriesHtml();
  else if (sub === 'feedback') body = feedbackHtml();
  else if (sub === 'callbacks') body = renderCallbacks(section, canSeeClient, callers().map(e => ({ email: e, name: repName(e) })));
  else body = queueHtml();
  // Manager is 100px wider than the other sub-tabs: its client table carries the Time zone column and the row buttons.
  return `<div style="padding:4px 20px 40px;max-width:${sub === 'manager' && !isSdr() ? 1300 : 1200}px;margin:0 auto">${body}</div>`;
}

// ─── Deal card: every call with this lead, with recording and transcript ───
// Two kinds of call sit in the one box, newest first:
//   - Sales Dialer dials. Client cards read cold_calls; Acquisition / Nurture cards (THT's own cold calling, asked
//     for 2026-12-05) read acq_cold_calls, matched by phone or by the dial's deal link. acq_cold_calls is staff only
//     (RLS), and SDRs never open Acquisition cards.
//   - Calls from the card's orange Call button, and the lead calling back in (deal_calls, Aidan 2026-12-16):
//     regular JustCall calls that until now were only a Timeline line with a link.
// A card not tagged cold_call (made by Calendly, or an email lead) shows the box only when calls turn up, so it
// stays hidden while loading. Transcribe: cold_calls and deal_calls each have their own function; acq has none.
const ACQ_PIPELINES = new Set(['Acquisition', 'Nurture']);
const OWN_CALL_COLS = 'call_id,called_at,agent_name,agent_email,direction,disposition,duration_sec,notes,recording_url,transcript,transcript_status';
export function coldCallHistoryHtml(deal) {
  if (!deal || !deal.id) return '';
  const acqCard = ACQ_PIPELINES.has(deal.pipeline);
  const phones = [deal.phone, deal.mobilePhone, deal.phone2, deal.phone3]
    .map(p => { const d = str(p).replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : null; }).filter(Boolean);
  const tagged = deal.leadSource === 'cold_call' || deal.stage === CALLBACK_STAGE;
  const key = deal.id + '|' + phones.join(',');
  const boxId = 'cc-history-box-' + deal.id;
  // Read once, then again when the card is drawn more than a minute later: a callback just made from this card
  // has to turn up without a page reload. The old list stays on screen while the new one loads.
  const stale = _history.has(key) && _history.get(key) !== null && Date.now() - (_historyAt.get(key) || 0) > HISTORY_TTL_MS;
  if (!_history.has(key) || stale) {
    if (!stale) _history.set(key, null); // loading
    _historyAt.set(key, Date.now());
    const cols = 'call_id,called_at,agent_name,agent_email,disposition,outcome,duration_sec,notes,recording_url,transcript,transcript_status,campaign_name,booked_on,not_counted';
    const dials = acqCard
      ? supabase.from('acq_cold_calls').select(cols)
        .or([phones.length ? `phone10.in.(${phones.join(',')})` : '', `deal_id.eq."${str(deal.id).replace(/"/g, '')}"`].filter(Boolean).join(','))
        .order('called_at', { ascending: false }).limit(20)
      : tagged && phones.length
        ? supabase.from('cold_calls').select(cols).in('phone10', phones).order('called_at', { ascending: false }).limit(20)
        : Promise.resolve({ data: [], error: null });
    const own = supabase.from('deal_calls').select(OWN_CALL_COLS).eq('deal_id', String(deal.id))
      .order('called_at', { ascending: false }).limit(20);
    Promise.all([dials, own]).then(([sd, jc]) => {
      // deal_calls failing must not hide the Sales Dialer calls: show what was read.
      if (jc.error) console.warn('[calls box] deal_calls not read:', jc.error.message);
      const rows = mergeCalls(sd.data, jc.error ? [] : jc.data, { transcribeDials: !acqCard });
      // An untagged card with no calls is not a phone lead: leave no empty box on it.
      const none = !tagged && !sd.error && !rows.length;
      _history.set(key, none ? '' : sd.error ? `<div style="font-size:12px;color:#dc2626">${esc(sd.error.message)}</div>` : historyRows(rows));
      const el = document.getElementById('cc-history-' + deal.id);
      // The minute-later re-read lands here while a recording may be playing: keep that player.
      if (el) { const media = captureMedia(el); el.innerHTML = _history.get(key); restoreMedia(el, media); }
      const box = document.getElementById(boxId);
      if (none) box?.remove(); else if (box) box.style.display = '';
    }).catch(e => { console.warn('[calls box]', e); if (_history.get(key) === null) _history.delete(key); });
  }
  const html = _history.get(key);
  if (html === '') return '';
  const loading = html === null;
  return `<div id="${esc(boxId)}" class="form-group form-span2" style="margin:12px 0 8px 0;padding:12px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px${loading && !tagged ? ';display:none' : ''}">
    <div style="font-size:12px;font-weight:700;color:#0369a1;margin-bottom:8px">${svgIcon('phone', 12, '#0369a1')} Calls with this lead</div>
    <div id="cc-history-${esc(deal.id)}">${loading ? '<div style="font-size:12px;color:#94a3b8">Loading calls…</div>' : html}</div>${removeBookingButton(deal)}</div>`;
}

/** Sales Dialer dials and the card's own calls as one list, newest first. `src` picks the Transcribe function
 *  ('sd' = cold-call-sync, 'jc' = deal-call-transcribe, '' = none). */
export function mergeCalls(dials, own, { transcribeDials = true } = {}) {
  return [
    ...(dials || []).map(c => ({ ...c, src: transcribeDials ? 'sd' : '' })),
    ...(own || []).map(c => ({ ...c, src: 'jc', own: true })),
  ].sort((a, b) => Date.parse(b.called_at || 0) - Date.parse(a.called_at || 0));
}

// ─── Bring back: a delivered / removed cold-call lead goes back to Callbacks (Marcell, 2026-11-17) ───
// The button sits on the lead's Lead Tracker row (the Passed off sub-tab that used to hold it was dropped 2026-12-18).
// Delivering a lead (Lead Tracker push or pass-off) archives it: an `archive` row plus the deal soft-cancelled
// (lead_status 'cancelled', same id). Both stay readable to SDRs (sdr_lockout allows cold-call deals), so this
// reads the cancelled cold-call deals with their archive reason. "Bring back" re-activates the SAME deal row —
// unlike Archive → Restore it keeps the card's calls, notes and activities — moves it to Callbacks under its
// client, adds a call-back reminder, and deletes the archive row (a later archive re-inserts it under that id).
// The meeting it was delivered for stays counted (cold_calls / tracker are untouched); a new booking counts again.

async function loadPassed() {
  cc.passedLoading = true;
  try {
    const deals = await selectAllPages(() => supabase.from('deals')
      .select('id,client_id,company,contact,phone,email,stage,cold_call_client,booked_date,booked_time,address,location')
      .eq('lead_source', 'cold_call').eq('lead_status', 'cancelled').order('id'));
    const ids = (deals || []).map(d => d.id);
    const arch = new Map();
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error: e2 } = await supabase.from('archive').select('id,archived_at,archive_status').in('id', ids.slice(i, i + 200));
      if (e2) throw e2;
      for (const a of data || []) arch.set(a.id, a);
    }
    // A cancelled deal with no archive row was purged or never finished archiving: not a lead to bring back.
    cc.passed = (deals || []).filter(d => arch.has(d.id)).map(d => ({ ...d, client: clientNameNow(state.clients, d.client_id, d.cold_call_client || d.stage), ...arch.get(d.id) }))
      .sort((a, b) => str(b.archived_at).localeCompare(str(a.archived_at)));
  } catch (e) { cc.passed = { error: e.message || String(e) }; }
  cc.passedLoading = false;
  render();
}

async function bringBack(id) {
  const r = Array.isArray(cc.passed) && cc.passed.find(x => x.id === id);
  if (!r) return;
  const { bringBackDeal } = await import('./passed-off.js?v=20270101200000');
  if (!(await bringBackDeal({ ...r, coldCall: true }))) return;
  cc.passed = cc.passed.filter(x => x.id !== id);
  cc.tracker = null;
  render();
}

// ─── Remove a cold-call lead and its appointment (asked for 2026-11-12) ───
// A booked meeting that falls through (wrong person, cancelled, not a real appointment) used to need Tim to
// clear it by hand. One button on the card does both halves:
//   1. cold_calls.not_counted = the reason on this deal's dials, so the meeting leaves the client's weekly cap
//      (Call Queue reopens the client), the rep's numbers and "My bookings" (isMeeting skips not_counted).
//   2. archives the card with the reason (deleteDeal): it leaves the board and "All booked meetings", and
//      push-lead-tracker drops it from the client's sheet if it was already sent there.
// Managers and staff only: SDRs can read cold_calls but not write them (sdr RLS).
function removeBookingButton(deal) {
  if (!isStaffNonSdr() || deal.pipeline !== 'Client') return '';
  return `<div style="margin-top:10px;padding-top:10px;border-top:1px solid #bae6fd">
    <button onclick="event.stopPropagation();ccRemoveBooking(${jsArg(deal.id)})" title="${esc(removeBookingText(deal).title)}"
      style="padding:7px 14px;background:#fff;color:#b91c1c;border:1px solid #fca5a5;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--font)">
      Remove lead + its appointment</button></div>`;
}

// Inline handler: the deal modal stops click propagation, so body-level data-action delegation never sees it.
window.ccRemoveBooking = (dealId) => removeBooking(dealId);

async function removeBooking(dealId) {
  const deal = state.deals.find(d => d.id === dealId);
  if (!deal) return;
  const text = removeBookingText(deal);
  const reason = (prompt(text.confirm) || '').trim();
  if (!reason) return;
  const who = (currentUser && currentUser.email) || 'CRM';
  // 1. Un-count the meeting first: if this fails nothing is archived, so the card is still there to retry.
  const { data: rows, error } = await supabase.from('cold_calls')
    .update({ not_counted: `Removed: ${reason} · ${who} · ${getToday()}` }).eq('deal_id', dealId).select('call_id');
  if (error) { alert('Could not update the meeting count, nothing was removed: ' + error.message); return; }
  cc.meetVersion = '';
  for (const r of _meetInputs.calls) if (r.deal_id === dealId) { r.not_counted = 'Removed: ' + reason; r._mtgDay = null; }
  cc.meets = cc.meets.filter(r => r.deal_id !== dealId);
  cc.ltMeetings = cc.ltMeetings.filter(m => m.deal_id !== dealId);
  const [{ sbCreateInteraction }, { deleteDeal }] = await Promise.all([
    import('./api.js?v=20270101200000'), import('./deals.js?v=20270101200000')]);
  try { await sbCreateInteraction({ deal_id: dealId, type: 'Note', content: `Removed — cold-call appointment: ${reason} · ${(rows || []).length} dial(s) no longer counted · marked in the CRM` }); }
  catch (e) { console.warn('[removeBooking] note not saved', e && e.message); }
  // deleteDeal rejects when the card was not archived (it puts the card back and says why).
  try { await deleteDeal(dealId, 'Removed — ' + reason); }
  catch (e) { alert(text.failed); }
  cc.tracker = null; // rebuild "All booked meetings" on the next view
  render();
}

function historyRows(calls) {
  if (!calls.length) return '<div style="font-size:12px;color:#94a3b8">No calls with this lead yet.</div>';
  return calls.map(c => {
    // A call from the card has no Sales Dialer outcome: say which way it went, then its disposition if one was set.
    const title = c.own
      ? (c.direction === 'inbound' ? 'Lead called in' : 'Callback') + (c.disposition ? ' · ' + c.disposition : '')
      : OUTCOME_LABEL[c.outcome] || c.disposition || 'Call';
    const when = c.called_at ? new Date(c.called_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    const tx = str(c.transcript).trim();
    return `<div style="border-top:1px solid #e0f2fe;padding:8px 0">
      <div style="display:flex;justify-content:space-between;gap:8px;font-size:12px">
        <span><b>${esc(title)}</b>${c.booked_on ? ` · <b style="color:#15803d">meeting booked ${esc(c.booked_on)}</b>` : ''}${c.not_counted ? ` · <span style="color:#94a3b8" title="${esc(c.not_counted)}">not counted</span>` : ''} · ${esc(c.agent_name || c.agent_email || '')} · ${Math.round((c.duration_sec || 0) / 60 * 10) / 10} min</span>
        <span style="color:#64748b;white-space:nowrap">${esc(when)}</span></div>
      ${c.notes ? `<div style="font-size:12px;color:#334155;margin-top:3px">Notes: ${esc(c.notes)}</div>` : ''}
      ${c.recording_url ? `<audio controls preload="none" src="${esc(c.recording_url)}" style="width:100%;height:32px;margin-top:6px"></audio>` : '<div style="font-size:11px;color:#94a3b8">No recording</div>'}
      ${tx ? `<details style="margin-top:4px"><summary style="font-size:11px;font-weight:600;color:#0369a1;cursor:pointer">Transcript</summary><div style="white-space:pre-wrap;font-size:11px;max-height:260px;overflow:auto;background:#fff;border-radius:6px;padding:8px;margin-top:4px">${esc(tx)}</div></details>`
        : c.src && c.recording_url && (c.duration_sec || 0) >= 15 ? `<button class="btn btn-ghost" data-action="ccTranscribe" data-id="${c.call_id}" data-src="${c.src}" style="font-size:11px;padding:3px 10px;margin-top:4px">${c.transcript_status === 'pending' ? 'Transcribing…' : c.transcript_status === 'unavailable' ? 'Transcription not switched on' : 'Transcribe'}</button>` : ''}
    </div>`;
  }).join('');
}

// ─── Actions ───
registerActions({
  ccSubTab(el) {
    state.coldCallSubTab = el.dataset.tab;
    location.hash = 'cold_calling' + (el.dataset.tab === 'queue' ? '' : '/' + el.dataset.tab);
    if (el.dataset.tab === 'tracker') cc.tracker = null; // fresh on every visit
    if (el.dataset.tab === 'tracker') cc.passed = null;
    if (el.dataset.tab === 'feedback') cc.feedback = null;
    if (el.dataset.tab === 'mypay') resetMyPay();
    if (el.dataset.tab === 'mypay' || el.dataset.tab === 'manager') clearPayPlansError();
    render();
  },
  ccBoardPeriod(el) { if (boardPeriods(today()).some(p => p.key === el.dataset.val)) board.period = el.dataset.val; render(); },
  ccBoardDetail() { if (!isSdr()) board.detail = !board.detail; render(); },
  ccTrendClient(el, e) { if (e.type !== 'change') return; trend.client = el.value; render(); },
  ccToggleAllLeads() { state.ccAllLeads = !state.ccAllLeads; render(); },
  ccTrend(el) {
    const { key, val } = el.dataset;
    if (key === 'metric' && !isSdr() && TREND_METRICS.some(m => m.key === val)) trend.metric = val;
    if (key === 'gran' && (val === 'week' || val === 'day')) trend.gran = val;
    if (key === 'weeks' && [4, 8, 12].includes(Number(val))) trend.weeks = Number(val);
    if (key === 'trade' && (val === '' || TRADES.includes(val))) { trend.trade = val; trend.client = ''; }
    if (key === 'client') trend.client = val || '';
    render();
  },
  ccIndustryDays(el, e) { if (e.type !== 'change') return; cc.industryFilter = { ...(cc.industryFilter || { client: '' }), days: Number(el.value) }; render(); },
  ccIndustryClient(el, e) { if (e.type !== 'change') return; cc.industryFilter = { ...(cc.industryFilter || { days: 0 }), client: el.value }; render(); },
  async ccFeedbackSubmit(el) {
    const val = id => (document.getElementById(id)?.value || '').trim();
    const note = val('ccfb-note'), kind = val('ccfb-kind');
    if (!kind) { alert('Pick what kind of feedback it is.'); return; }
    if (!note) { alert('Write what you noticed.'); return; }
    el.disabled = true; el.textContent = 'Sending…';
    const { error } = await supabase.from('cold_call_feedback').insert({
      kind, note, client_name: val('ccfb-client') || null, campaign_name: val('ccfb-list') || null, industry: val('ccfb-industry') || null,
      author_email: (currentUser && currentUser.email || '').toLowerCase(), author_name: currentUser && currentUser.name, source: 'crm',
    });
    if (error) { alert('Could not send: ' + error.message); el.disabled = false; el.textContent = 'Send feedback'; return; }
    cc.feedback = null; render();
  },
  async ccFeedbackResolve(el) {
    const id = el.dataset.id;
    const resolution = (document.getElementById('ccfb-res-' + id)?.value || '').trim() || null;
    const { error } = await checked(supabase.from('cold_call_feedback').update({
      status: el.dataset.status, resolution, resolved_by: currentUser && currentUser.name, resolved_at: new Date().toISOString(),
    }).eq('id', id));
    if (error) { alert('Could not save: ' + error.message); return; }
    cc.feedback = null; render();
  },
  async ccSync() {
    cc.syncing = true; cc.syncNote = ''; cc.syncFailed = false; render();
    try {
      const { invokeEdgeFunctionAsUser } = await import('./edge-auth.js?v=20270101200000');
      const out = await invokeEdgeFunctionAsUser('cold-call-sync', {});
      // One sync at a time (audit A3 #4, 2026-11-13): a Refresh during the 2-minute cron's run is skipped.
      if (out.skipped) {
        cc.syncNote = 'A sync is already running — showing its results';
      } else {
        const made = (out.cards || []).filter(c => c.created).length;
        cc.syncNote = `${out.synced} dials pulled${made ? `, ${made} new card${made === 1 ? '' : 's'}` : ''}`;
      }
      await Promise.all([loadAll({ full: true }), reloadAcqData()]); // client calls + the Acquisition tab's own data
      // The cards too: the sync can create one ("1 new card") that this tab otherwise saw only at the next 2-minute sync.
      const { initialSync } = await import('./api.js?v=20270101200000');
      await initialSync(false);
    } catch (e) {
      cc.syncNote = 'Refresh failed: ' + e.message; cc.syncFailed = true;
    } finally {
      cc.syncing = false; render();
    }
  },
  ccOpenDeal(el) {
    const id = el.dataset.id;
    if (!state.deals.some(d => String(d.id) === String(id))) { alert('That card is no longer on the board (delivered or archived).'); return; }
    import('./deal-modal.js?v=20270101200000').then(m => m.openDeal(id));
  },
  ccTrackerScope(el) { cc.trackerScope = el.dataset.scope; render(); },
  ccQueueAs(el, e) { if (e.type !== 'change') return; cc.queueAs = el.value; render(); },
  ccManagerAs(el, e) { if (e.type !== 'change') return; cc.managerAs = el.value; render(); },
  // View only: lowest first → highest first → back to the call order. Saves nothing.
  ccSortAllMeetings(el, e) { if (e.type !== 'click' || !state.trackerLoaded) return; const col = el.dataset.col === 'month' ? 'month' : 'week'; cc.managerSort = nextMeetingsSort(cc.managerSortBy === col ? cc.managerSort : ''); cc.managerSortBy = col; render(); },
  // Saves the sorted view as the call order through the same path a drag uses, then shows the real order again.
  async ccSetSortedOrder(el, e) {
    if (e.type !== 'click') return;
    const sort = managerSort();
    if (!sort) return;
    const as = callers().includes(cc.managerAs) ? cc.managerAs : '';
    const ranked = as ? rankedClientsFor(as) : rankedClients();
    if (!ranked.length) return;
    const allMeetings = allMeetingsThisWeek({ clients: ranked, entries: state.trackerEntries || [], isEmail: isEmailMeeting, resolveName: resolveClientName });
    const names = sortedForView(ranked, allMeetings, sort).map(r => r.name);
    cc.managerSort = '';
    await saveShownOrder(as, names);
  },
  /** Switch the rep's clients' active JustCall campaigns to that rep (edge fn justcall-assign): preview, confirm, apply. */
  async ccJcAssign(el) {
    const email = el.dataset.email;
    const clients = coldCallClients().filter(c => covers(assignmentFor(email), c)).map(c => c.name);
    const say = t => { cc.jcAssign[email] = t; render(); };
    try {
      const { invokeEdgeFunctionAsUser } = await import('./edge-auth.js?v=20270101200000');
      say('Checking JustCall…');
      const plan = await invokeEdgeFunctionAsUser('justcall-assign', { email, clients, dry_run: true });
      if (plan.error) throw new Error(plan.error);
      const none = ((plan.noCampaign || []).length ? ` No active campaign: ${plan.noCampaign.join(', ')}.` : '')
        + ((plan.held || []).length ? ` Left off ${plan.agent}: ${plan.held.join(', ')}.` : '');
      if (!plan.moves.length) return say(`All ${plan.already} campaigns already on ${plan.agent}.${none}`);
      if (!confirm(`Switch ${plan.moves.length} JustCall campaign${plan.moves.length === 1 ? '' : 's'} to ${plan.agent}?\n\n${plan.moves.map(m => `${m.name}  (now: ${m.from})`).join('\n')}${(plan.held || []).length ? `\n\nLeft off ${plan.agent}:\n${plan.held.join('\n')}` : ''}`)) return say('');
      say('Assigning…');
      const out = await invokeEdgeFunctionAsUser('justcall-assign', { email, clients });
      if (out.error) throw new Error(out.error);
      say(`${out.moved.length} campaign${out.moved.length === 1 ? '' : 's'} switched to ${out.agent}${out.failed.length ? `, ${out.failed.length} failed: ${out.failed.map(f => f.name + ' (' + f.error + ')').join('; ')}` : ''}.${none}`);
    } catch (e) { say('JustCall: ' + e.message); }
  },
  /** Move a client's active JustCall campaigns to an owner, so no SDR can see or dial them: list them, tick, move. */
  async ccJcHide(el, e) {
    if (e.type !== 'click') return;
    const name = el.dataset.name, email = el.dataset.email;
    const say = t => { cc.jcAssign['hide:' + name] = t; render(); };
    delete cc.jcHide[name];
    try {
      const { invokeEdgeFunctionAsUser } = await import('./edge-auth.js?v=20270101200000');
      say('Checking JustCall…');
      const plan = await invokeEdgeFunctionAsUser('justcall-assign', { email, clients: [name], dry_run: true });
      if (plan.error) throw new Error(plan.error);
      if (!plan.moves.length) return say(plan.already ? `All ${plan.already} campaigns already on ${plan.agent}.` : 'No active JustCall campaign for this client.');
      cc.jcHide[name] = { email, agent: plan.agent, moves: plan.moves, off: [] };
      say('');
    } catch (err) { say('JustCall: ' + err.message); }
  },
  ccJcHideTick(el, e) {
    if (e.type !== 'change') return;
    const h = cc.jcHide[el.dataset.name]; if (!h) return;
    const id = Number(el.dataset.id);
    h.off = el.checked ? h.off.filter(x => x !== id) : [...h.off, id];
    render();
  },
  ccJcHideCancel(el, e) { if (e.type !== 'click') return; delete cc.jcHide[el.dataset.name]; render(); },
  async ccJcHideGo(el, e) {
    if (e.type !== 'click') return;
    const name = el.dataset.name, h = cc.jcHide[name]; if (!h) return;
    const ids = h.moves.map(m => Number(m.id)).filter(id => !h.off.includes(id));
    const say = t => { cc.jcAssign['hide:' + name] = t; render(); };
    if (!ids.length) return;
    delete cc.jcHide[name];
    try {
      const { invokeEdgeFunctionAsUser } = await import('./edge-auth.js?v=20270101200000');
      say('Moving…');
      const out = await invokeEdgeFunctionAsUser('justcall-assign', { email: h.email, clients: [name], campaign_ids: ids });
      if (out.error) throw new Error(out.error);
      say(`${out.moved.length} campaign${out.moved.length === 1 ? '' : 's'} moved to ${out.agent}${out.failed.length ? `, ${out.failed.length} failed: ${out.failed.map(f => f.name + ' (' + f.error + ')').join('; ')}` : ''}.`);
    } catch (err) { say('JustCall: ' + err.message); }
  },
  ccManagerView(el, e) { if (e.type !== 'click' || !isFounder()) return; cc.managerView = el.dataset.view === 'reviews' ? 'reviews' : 'manager'; render(); },
  ccPlan(el, e) { if (e.type !== 'click' || isSdr()) return; cc.plan = el.dataset.plan === 'next' ? 'next' : 'now'; cc.assignOpen = ''; render(); },
  async ccPlanReset(el, e) {
    if (e.type !== 'click' || isSdr() || !confirm('Drop next week\'s plan? Every rep keeps this week\'s clients.')) return;
    const dropped = cc.assignNext;
    cc.assignNext = {};
    render();
    const mine = Object.keys(dropped);
    if (mine.length) await patchSetting('cold_call_sdr_assign_next', {}, mine);
  },
  async ccAssignMode(el, e) {
    if (e.type !== 'change') return;
    // Switching to a list starts from what they call now, so nobody silently loses or gains clients.
    const mode = el.value, clients = coldCallClients().map(asAssignClient);
    await changeAssign(el.dataset.email, entry => switchMode(entry, mode, clients, NO_TZ));
  },
  // Clients this week: the rep picker on a client's row.
  ccRowAssign(el, e) {
    if (e.type !== 'click' || isSdr()) return;
    cc.assignOpen = cc.assignOpen === el.dataset.name ? '' : el.dataset.name;
    render();
  },
  async ccRowAssignTick(el, e) {
    if (e.type !== 'change') return;
    const name = el.dataset.name, on = el.checked;
    await changeAssign(el.dataset.email, entry => toggleChosenClient(entry, name, on));
  },
  async ccRowAssignChoose(el, e) {
    if (e.type !== 'click') return;
    const clients = coldCallClients().map(asAssignClient);
    await changeAssign(el.dataset.email, entry => toChosenClients(entry, clients));
  },
  async ccAssignZone(el, e) { if (e.type !== 'change') return; await toggleAssign(el.dataset.email, 'zones', el.dataset.zone, el.checked); },
  async ccAssignClient(el, e) { if (e.type !== 'change') return; await toggleAssign(el.dataset.email, 'clients', el.dataset.name, el.checked); },
  ccTrackerClient(el, e) { if (e.type !== 'change') return; cc.trackerClient = el.value; render(); },
  ccTrackerSearch(el, e) { if (e.type !== 'input') return; cc.trackerSearch = el.value; render(); },
  ccBringBack(el, e) { if (e.type !== 'click') return; bringBack(el.dataset.id); },
  async ccPin(el) {
    const name = el.dataset.name;
    const pinning = !cc.pinned.includes(name);
    cc.pinned = pinning ? [...cc.pinned, name] : cc.pinned.filter(n => n !== name);
    // With a dragged order in place, pinning moves the client to the top of it.
    if (pinning && cc.order.length) cc.order = [name, ...cc.order.filter(n => n !== name)];
    // Same for every rep who has their own dragged order and calls this client.
    const client = coldCallClients().find(c => c.name === name);
    const before = cc.orderByRep;
    const byRep = pinning && client ? pinInRepOrders(cc.orderByRep, name, email => covers(assignmentFor(email), client)) : cc.orderByRep;
    const repsMoved = byRep !== cc.orderByRep;
    cc.orderByRep = byRep;
    render();
    await patchList('cold_call_pinned', pinning ? { add: [name] } : { remove: [name] });
    if (pinning && cc.order.length) await saveOrder();
    if (repsMoved) { // only the reps whose order moved
      const moved = Object.fromEntries(Object.entries(byRep).filter(([email, list]) => list !== before[email]));
      await patchSetting('cold_call_order_by_rep', moved);
    }
  },
  async ccSnow(el) {
    const name = el.dataset.name;
    const sn = snowFor(name);
    const by = currentUser && currentUser.name || '';
    if (sn.active) {
      // Off until the storm window would have closed (or a week, for a manual switch-on).
      const until = sn.storm ? addDays(sn.storm.end, SNOW_AFTER_DAYS) : addDays(today(), 7);
      cc.snowManual = { ...cc.snowManual, [name]: { mode: 'off', until, by } };
    } else {
      cc.snowManual = { ...cc.snowManual, [name]: { mode: 'on', until: addDays(today(), SNOW_MANUAL_DAYS - 1), by } };
    }
    const expired = [];
    for (const [k, v] of Object.entries(cc.snowManual)) if (!v || v.until < today()) { delete cc.snowManual[k]; expired.push(k); }
    render();
    // This client's switch, and the entries that have run out: nothing else in the setting is written.
    const saved = await patchSetting('cold_call_snow_manual', { [name]: cc.snowManual[name] }, expired.filter(k => k !== name));
    if (saved) { cc.snowManual = saved; render(); }
  },
  async ccResetOrder() {
    if (cc.managerAs) { // one rep's own order: back to the all-clients order, which is left alone
      const { [cc.managerAs]: _gone, ...rest } = cc.orderByRep;
      const who = cc.managerAs;
      cc.orderByRep = rest;
      render();
      const saved = await patchSetting('cold_call_order_by_rep', {}, [who]);
      if (saved) { cc.orderByRep = saved; render(); }
      return;
    }
    cc.order = [];
    render();
    await saveOrder();
  },
  async ccUnlimited(el) {
    const name = el.dataset.name;
    cc.unlimited = cc.unlimited.includes(name) ? cc.unlimited.filter(n => n !== name) : [...cc.unlimited, name];
    render();
    await patchList('cold_call_unlimited', cc.unlimited.includes(name) ? { add: [name] } : { remove: [name] });
  },
  async ccShow(el) {
    // A meeting with no dial of its own (a Lead Tracker stand-in row) saves onto its deal's dials instead.
    const standIn = String(el.dataset.id).startsWith('lt-');
    const id = standIn ? el.dataset.id : Number(el.dataset.id);
    const row = cc.meets.find(r => r.call_id === id);
    const next = row && row.show_status === el.dataset.status ? null : el.dataset.status; // click again to clear
    if (row) row.show_status = next;
    cc.meetVersion = ''; // the held rows now differ from the last read: take the next one whole, whatever it says
    // A stand-in is rebuilt from its deal's dials on every refresh: keep them in step with what is saved below.
    if (standIn && row && row.deal_id) for (const c of _meetInputs.calls) if (c.deal_id === row.deal_id) c.show_status = next;
    render();
    if (standIn && !(row && row.deal_id)) return;
    const { error } = standIn ? await checked(supabase.from('cold_calls').update({ show_status: next }).eq('deal_id', row.deal_id), 'call_id')
      : await checked(supabase.from('cold_calls').update({ show_status: next }).eq('call_id', id), 'call_id');
    if (error) alert('Could not save: ' + error.message);
  },
  ccCapEdit(el) {
    cc.capEdit = el.dataset.name;
    render();
    setTimeout(() => { const i = document.querySelector('[data-cc-cap-input]'); if (i) { i.focus(); i.select(); } }, 0);
  },
  // One client's own weekly cap. Setting it back to the standard cap (or clearing it) removes the override.
  async ccCapSave(el) {
    const name = el.dataset.name, n = Math.floor(Number(el.previousElementSibling?.value)) || 0;
    cc.capEdit = '';
    const std = Number(cc.quotas.capPerClient) || 2;
    if ((n < 1 ? std : n) === (Number(cc.capByClient[name]) || std)) { render(); return; } // nothing changed
    const had = name in cc.capByClient, was = cc.capByClient[name];
    const next = { ...cc.capByClient };
    if (n < 1 || n === std) delete next[name]; else next[name] = n;
    cc.capByClient = next;
    render();
    // Only this client's cap is written (or removed): another manager's cap for another client stays.
    const saved = name in next ? await patchSetting('cold_call_cap_by_client', { [name]: next[name] }) : await patchSetting('cold_call_cap_by_client', {}, [name]);
    if (saved) cc.capByClient = saved;
    else if (cc.capByClient === next) { // refused: show the cap the database still has, so saving again sends it again
      const back = { ...next };
      if (had) back[name] = was; else delete back[name];
      cc.capByClient = back;
    }
    render();
  },
  // Manager → click a client's name: that client's cold calling numbers and JustCall campaigns, in a pop-up.
  async ccClientData(el) {
    if (isSdr()) return;
    const name = el.dataset.name;
    await yearSegReady(); // the pop-up is drawn once: have this client's all-time numbers first
    document.getElementById('cc-client-data')?.remove();
    document.body.insertAdjacentHTML('beforeend', `<div id="cc-client-data" data-action="ccClientDataClose" style="position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.45);display:flex;justify-content:center;align-items:start;padding:40px 20px;overflow-y:auto">
      <div style="background:#fff;border-radius:12px;width:100%;max-width:640px;padding:18px 20px;box-shadow:0 20px 50px rgba(15,23,42,.3)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px"><div style="font-size:18px;font-weight:800;color:#0f172a">${esc(name)}</div>
          <button data-action="ccClientDataClose" style="background:none;border:none;font-size:20px;color:#94a3b8;cursor:pointer">&times;</button></div>
        ${clientColdCallStatsHtml(name)}${coldCallsSectionHtml()}
      </div></div>`);
    fillColdCallsSection(name);
  },
  ccClientDataClose(el, e) {
    if (e.type !== 'click' || (el.id === 'cc-client-data' && e.target !== el)) return;
    document.getElementById('cc-client-data')?.remove();
  },
  async ccSaveQuotas() {
    const q = {};
    for (const k of Object.keys(DEFAULT_QUOTAS)) q[k] = Math.max(0, Number(document.getElementById('ccq-' + k)?.value) || 0);
    const was = cc.quotas;
    cc.quotas = q;
    render();
    // Only the quotas that were changed on this screen are written.
    const changed = Object.fromEntries(Object.entries(q).filter(([k, v]) => v !== was[k]));
    if (!Object.keys(changed).length) return;
    const saved = await patchSetting('cold_call_quotas', changed);
    if (saved) cc.quotas = { ...DEFAULT_QUOTAS, ...saved };
    else if (cc.quotas === q) cc.quotas = was; // refused: show what the database still has, so saving again sends it again
    render();
  },
  async ccToggleClient(el, e) {
    if (e.type !== 'change') return;
    const c = state.clients.find(x => String(x.id) === el.dataset.id);
    if (!c) return;
    c.coldCalling = el.checked ? 'true' : 'false';
    render();
    const { error } = await checked(supabase.from('clients').update({ cold_calling: el.checked }).eq('id', c.id));
    if (error) alert('Could not save: ' + error.message);
  },
  async ccTranscribe(el) {
    el.disabled = true; el.textContent = 'Transcribing…';
    try {
      const { invokeEdgeFunctionAsUser } = await import('./edge-auth.js?v=20270101200000');
      // A call from the card's Call button (deal_calls) has its own transcriber; Sales Dialer calls use cold-call-sync.
      const out = el.dataset.src === 'jc'
        ? await invokeEdgeFunctionAsUser('deal-call-transcribe', { call_id: Number(el.dataset.id) })
        : await invokeEdgeFunctionAsUser('cold-call-sync', { action: 'transcribe', call_id: Number(el.dataset.id) });
      const box = document.createElement('div');
      box.style.cssText = 'white-space:pre-wrap;font-size:11px;max-height:260px;overflow:auto;background:#fff;border-radius:6px;padding:8px;margin-top:4px';
      box.textContent = out.transcript || '';
      el.replaceWith(box);
      _history.clear();
    } catch (e) {
      el.textContent = e.message.includes('not switched on') ? 'Transcription not switched on' : 'Transcribe failed';
      el.title = e.message;
    }
  },
});

async function toggleAssign(email, field, value, on) {
  await changeAssign(email, entry => toggleListValue(entry, field, value, on));
}

// The one save for cold_call_sdr_assign, used by Manager → SDR assignments and by the rep picker on a client's row.
// The setting is stored as one whole object, so writing our copy would undo whatever another manager (or the other
// view in another tab) saved since this page loaded it. Instead the change to ONE rep's entry is shown at once,
// then replayed on the value read straight before the write. Saves run one after another so two quick ticks
// cannot overtake each other.
let _assignSaves = Promise.resolve();
let _assignPending = 0;
function changeAssign(email, change) {
  if (isSdr()) return Promise.resolve();
  const stamp = { by: currentUser && currentUser.name || '', at: new Date().toISOString() };
  // Next week's plan: only this rep's entry is written to the plan, started from what they have this week.
  const plan = planning(), k = str(email).toLowerCase();
  const planned = (now, nextPlan) => ({ ...nextPlan, [k]: applyRepChange({ ...now, ...nextPlan }, email, change, stamp)[k] });
  if (plan) cc.assignNext = planned(cc.assign, cc.assignNext);
  else cc.assign = applyRepChange(cc.assign, email, change, stamp);
  render();
  _assignPending++;
  const run = async () => {
    try {
      const { data, error } = await supabase.from('crm_settings').select('key,value').in('key', ['cold_call_sdr_assign', 'cold_call_sdr_assign_next']);
      if (error) { alert('Could not save: ' + error.message); return; }
      const read = key => { try { return assignNow(asPlan(JSON.parse((data || []).find(r => r.key === key)?.value || '{}'))); } catch (_) { return {}; } }; // a bad row reads as empty, as on load
      const latest = read('cold_call_sdr_assign');
      // The change is worked out on the value just read, then ONLY this rep's entry is written (crm_settings_merge):
      // another manager's change to another rep, saved a moment ago or a moment later, is never overwritten.
      if (plan) {
        const entry = planned(latest, read('cold_call_sdr_assign_next'))[k];
        const saved = await patchSetting('cold_call_sdr_assign_next', { [k]: entry });
        const next = saved ? asPlan(saved) : null;
        if (next && _assignPending === 1 && JSON.stringify(next) !== JSON.stringify(cc.assignNext)) { cc.assignNext = next; render(); }
        return;
      }
      const entry = applyRepChange(latest, email, change, stamp)[k];
      const saved = await patchSetting('cold_call_sdr_assign', { [k]: entry });
      const next = saved ? asPlan(saved) : null;
      // Nothing else of ours waiting: what was written is the truth, including anything picked up from the re-read.
      if (next && _assignPending === 1 && JSON.stringify(next) !== JSON.stringify(cc.assign)) { cc.assign = next; render(); }
    } finally {
      _assignPending--;
    }
  };
  _assignSaves = _assignSaves.then(run, run);
  return _assignSaves;
}
/** The view-only Week / Month meetings sort in force ('' until the email meetings have loaded, so a half-known total never sorts). */
function managerSort() { return state.trackerLoaded ? cc.managerSort : ''; }
/** Save `names` (the Manager table's rows, top to bottom) as the call order of the queue being viewed: one rep's own
 *  order when a rep is picked, otherwise the all-clients order. A drag and "Set this as the call order" both end here. */
/** The Manager table's rows as shown: the call order, or that order re-sorted by Week or Month meetings while a sort is on. */
function sortedForView(ranked, allMeetings, sort) {
  return sort ? sortByAllMeetings(ranked, r => allMeetings.get(r.name)[cc.managerSortBy === 'month' ? 'totalMonth' : 'total'], sort) : ranked;
}
async function saveShownOrder(as, names) {
  if (as) { // one rep's queue: only that rep's order changes
    cc.orderByRep = { ...cc.orderByRep, [as]: names };
    render();
    const saved = await patchSetting('cold_call_order_by_rep', { [as]: names });
    if (saved) { cc.orderByRep = saved; render(); }
    return;
  }
  cc.order = names;
  render();
  await saveOrder();
}
function closeRowAssign() {
  if (!cc.assignOpen) return;
  cc.assignOpen = '';
  // No re-render: that would replace a dropdown or field the same click is opening.
  document.querySelectorAll('[data-cc-assign-pop]').forEach(p => { const tr = p.closest('tr[data-cc-row]'); if (tr) tr.draggable = !managerSort(); p.remove(); });
}

// ─── Manager: drag a client row to reorder the call queue ───
// The delegate only routes click/change/input, so the drag events are wired here once.
let _dragName = null;
function _ccRow(e) { return e.target && e.target.closest ? e.target.closest('tr[data-cc-row]') : null; }
function _clearDropMarks() {
  document.querySelectorAll('tr[data-cc-row]').forEach(tr => { tr.style.boxShadow = ''; tr.style.opacity = ''; });
}
function _dropAfter(tr, e) { const b = tr.getBoundingClientRect(); return e.clientY > b.top + b.height / 2; }
if (typeof document !== 'undefined' && !window.__ccDragWired) {
  window.__ccDragWired = true;
  // The row's rep picker closes on a click anywhere else and on Escape.
  document.addEventListener('click', e => {
    if (!cc.assignOpen) return;
    const t = e.target;
    if (t && t.closest && (t.closest('[data-cc-assign-pop]') || t.closest('[data-action="ccRowAssign"]'))) return;
    closeRowAssign();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeRowAssign(); });
  document.addEventListener('dragstart', e => {
    const tr = _ccRow(e);
    if (!tr) return;
    if (managerSort()) { e.preventDefault(); return; } // sorted view: a drop here would save an order built from the sort
    _dragName = tr.dataset.ccRow;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', _dragName); } catch (_) { /* some browsers need data to start a drag */ }
    tr.style.opacity = '.4';
  });
  document.addEventListener('dragover', e => {
    if (!_dragName) return;
    const tr = _ccRow(e);
    if (!tr) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    document.querySelectorAll('tr[data-cc-row]').forEach(x => { if (x !== tr) x.style.boxShadow = ''; });
    tr.style.boxShadow = _dropAfter(tr, e) ? 'inset 0 -3px 0 var(--purple)' : 'inset 0 3px 0 var(--purple)';
  });
  document.addEventListener('drop', async e => {
    if (!_dragName) return;
    const tr = _ccRow(e);
    const from = _dragName;
    _dragName = null;
    _clearDropMarks();
    if (!tr || tr.dataset.ccRow === from) return;
    e.preventDefault();
    if (managerSort()) return;
    const as = cc.managerAs;
    await saveShownOrder(as, moveName((as ? rankedClientsFor(as) : rankedClients()).map(r => r.name), from, tr.dataset.ccRow, _dropAfter(tr, e)));
  });
  document.addEventListener('dragend', () => { if (_dragName) { _dragName = null; _clearDropMarks(); } });
}
