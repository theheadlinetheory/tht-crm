// ═══════════════════════════════════════════════════════════
// STATE — Centralized state management
// ═══════════════════════════════════════════════════════════
// All mutations go through store.* methods to prevent direct
// state tampering and ensure consistent re-renders.

import { ExpiringSet } from './write-safety.js?v=20270101180000';
import { render, refreshModal } from './render.js?v=20270101180000';

// ─── Raw State (private — modules should use store.*) ───
/** Cold Calling sub-tabs a #cold_calling/<id> link can open ('queue' is the bare #cold_calling). */
export const COLD_CALL_SUBTABS = ['pipeline','callbacks','leaderboard','tracker','industries','feedback','manager','acquisition','mypay'];

export const state = {
  deals: [],
  activities: [],
  clients: [],
  appointments: [],
  pipeline: (() => { try { const h=location.hash.replace('#','').split('/')[0]; if(h==='archive'||h==='nurture'){location.hash='acquisition';return 'acquisition';} if(h==='renewals'){location.hash=location.hash.includes('/schedule')?'acquisition/journey/schedule':'acquisition/journey';return 'acquisition';} return ['dashboard','acquisition','client_leads'].includes(h)?h:'dashboard'; } catch(e){ return 'acquisition'; } })(),
  selectedDeal: null,
  showNew: false,
  showAddClient: false,
  onboardingModal: null,
  showSop: false,
  dragId: null,
  overCol: null,
  synced: false,
  syncing: false,
  loadFailed: false,
  loadError: '',
  searchQuery: "",
  searchResults: null,
  savedSettings: null,
  storedSettings: null, // crm_settings as last read from or written to the database, without defaults or unsaved edits
  dashboardTab: 'client_leads',
  dashboardMonth: new Date().toISOString().slice(0,7),
  dashboardWeek: null, // Monday of the selected week, 'YYYY-MM-DD' (null = current week)
  setterChannel: 'all', // Setter Performance channel: 'all' | 'email' | 'cold_call'
  sdrPeriod: 'week', // SDR Scorecard period: 'day' | 'week' | 'month'
  sdrAnchor: null, // SDR Scorecard: an ET day inside the shown period (null = today)
  sdrData: null, // SDR Scorecard: { from, at, seats, calls } | { loading } | { error }
  rerunQueue: [],
  rerunLoading: false,
  nurtureFilterCampaign: '',
  nurtureFilterBucket: '',
  nurtureFilterIndustry: '', // Nurture → Manual and Automated (deal-industry.js)
  satSelected: new Set(),
  satSelectAll: false,
  archiveData: [],
  archiveLoaded: false,
  archiveFilterPipeline: '',
  archiveFilterStatus: '',
  archiveFilterClient: '',
  archiveFilterLeftAt: '',   // funnel level the lead left at (archive-journey.js)
  archiveFilterWhy: '',      // why it left
  archiveSortDir: 'newest',
  archiveSearch: '',
  archiveShown: 0, // how many archived leads are drawn (archive-page.js)
  nurtureShown: {}, // how many rows each Nurture table draws, by table (rerun.js)
  showEmployeeArchive: false,
  showPastClients: false,
  bulkMode: false,
  bulkSelected: new Set(),
  viewMode: 'board',
  campaignAssignments: {},
  routingRules: [],
  acquisitionFilter: [],
  showAcqFilterDropdown: false,
  verticalFilter: [],
  showVerticalFilterDropdown: false,
  channelFilter: [],
  showChannelFilterDropdown: false,
  countryFilter: (() => { try { const v = JSON.parse(localStorage.getItem('tht_countryFilter') || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } })(),
  showCountryFilterDropdown: false,
  acquisitionSubTab: (() => { try { const parts = location.hash.replace('#','').split('/'); if (parts[0] === 'acquisition' && parts[1]) { const valid = ['pipeline','nurture','demo_tracker','journey']; return valid.includes(parts[1]) ? parts[1] : 'pipeline'; } return 'pipeline'; } catch { return 'pipeline'; } })(),
  // Mirrored in the URL (#client_leads/analysis) like acquisitionSubTab, so the
  // sub-tab survives a reload — including the automatic one a new deploy
  // triggers. Without this any reload silently dropped you back on Pipeline.
  // Acquisition → Client Journey: 'pipeline' (the journey board) or 'schedule' (the retainer renewal table), mirrored in #acquisition/journey/schedule.
  renewalsSubTab: (() => { try { const parts = location.hash.replace('#','').split('/'); return parts[0] === 'acquisition' && parts[1] === 'journey' && parts[2] === 'schedule' ? 'schedule' : 'pipeline'; } catch { return 'pipeline'; } })(),
  // Check-ins tab: the client whose pre-call brief is open, mirrored in #client_leads/checkins/<name>.
  checkinClient: (() => { try { const parts = location.hash.replace('#','').split('/'); return parts[0] === 'client_leads' && parts[1] === 'checkins' && parts[2] ? decodeURIComponent(parts[2]) : ''; } catch { return ''; } })(),
  clientLeadsSubTab: (() => { try { const parts = location.hash.replace('#','').split('/'); if (parts[0] === 'client_leads' && parts[1]) { const valid = ['pipeline','checkins','lead_tracker','weekly_updates','analysis']; return valid.includes(parts[1]) ? parts[1] : 'pipeline'; } return 'pipeline'; } catch { return 'pipeline'; } })(),
  // Cold Calling tab: 'queue' | 'pipeline' | 'tracker' | 'manager', mirrored in #cold_calling/<sub>.
  coldCallSubTab: (() => { try { const parts = location.hash.replace('#','').split('/'); return parts[0] === 'cold_calling' && COLD_CALL_SUBTABS.includes(parts[1]) ? parts[1] : 'queue'; } catch { return 'queue'; } })(),
  ccRepFilter: '', // admin's rep picker on the Cold Calling board: '' = all reps, an email, or 'none'
  ccAllLeads: false, // manager toggle on the Cold Calling board: every lead in those client columns, not only cold-call ones
  analysis: null, // Analysis tab run state — see analysis.js getA()
  assignableUsers: [],
  myDealsFilter: false,
  trackerEntries: [],
  analysisPeriod: 'meetings', // Analysis tab opens on the live Meetings view ('week' / 'month' = the Smartlead passes)
  trackerLoaded: false,
  trackerFilters: { search: '', client: '', setter: '', source: '', paidStatus: '', leadQuality: '', dateFrom: '', dateTo: '', dateBasis: 'appt' },
  trackerSort: { field: 'dateAdded', dir: 'desc' }, // newest lead first
  trackerShown: 0, // how many rows the Lead Tracker draws (archive-page.js)
  trackerEditingCell: null,
  trackerDispute: null,
  hiringKind: 'applicant', // applicant | partner — which board the Hiring tab shows
  hiringContactType: null, // partner board filter: null = all, '' = unsorted, company | individual
  hiringOpenId: null,
  hiringDraft: null, // open hiring card's unsaved typing (hiring-modal.js)
  hiringDragId: null,
  hiringSearch: '',
  hiringStarredOnly: false,
  hiringShowArchived: false, // Hiring: the archive stage being listed (Declined / Backup / No Show / No Response / Not a Fit / Passed) instead of the board, or false
  hiringView: (() => { try { return localStorage.getItem('hiringView') || 'board'; } catch { return 'board'; } })(), // board | list (hiring-list.js)
  trackerView: 'entries',
  trendsClients: [],           // Trends: clients picked in the filter (empty = all)
  showTrendsClientDropdown: false,
  trendsMetric: 'meetings',   // all-time cells: 'meetings' or 'revenue' (admin only)
  trackerSelected: new Set(),
  trackerBulkField: '',
  trackerBulkValue: '',
  passOffs: [],
  passOffsLoaded: false,
  stoppedPassoffs: new Set(), // deal ids whose pass-off needs a person (board badge)
  passOffsFilters: { client: '', dateFrom: '', dateTo: '' },
  passOffsSort: { field: 'datePassed', dir: 'desc' },
  invoiceModal: null,
  demoEntries: [],
  demoLoaded: false,
  demoFilters: { month: '', showStatus: '', outcome: '', dateFrom: '', dateTo: '', bookedBy: '' },
  demoSort: { field: 'callDate', dir: 'desc' },
  demoEditingCell: null,
  demoSelected: new Set(),
};

// ─── Pending writes guard ───
export const pendingWrites = { value: 0 };
export const pendingDealFields = {};
// Bumped whenever state.deals changes without the array itself being replaced (realtime pushes,
// splices and in-place merges), so a cache keyed on the array can tell it went stale.
export const dealsVersion = { value: 0 };

// ─── In-flight activity guard ───
export const inFlightActivityIds = new Set();

// ─── Deletion/completion caches ───
// These only stop a read that started before a save from bringing the old state back, so they are kept in memory and
// lapse. They used to be kept in localStorage for good, which hid a failed delete or completion in that browser.
const IN_FLIGHT_MS = 2 * 60000;
export const deletedDealIds = new ExpiringSet(IN_FLIGHT_MS);
export const deletedActivityIds = new ExpiringSet(IN_FLIGHT_MS);
export const completedActivityIds = new ExpiringSet(IN_FLIGHT_MS);
try { for (const k of ['tht_deletedDeals', 'tht_deletedActs', 'tht_completedActs']) localStorage.removeItem(k); } catch (_) { /* no storage */ }
export const deletedClientIds = new Set();

// ─── Scroll preservation ───
export let savedScrollLeft = 0;
export function setSavedScrollLeft(v){ savedScrollLeft = v; }

// ─── Settings state ───
export let settingsOpen = false;
export function setSettingsOpen(v){ settingsOpen = v; }
export let settingsTab = 'pipeline';
export function setSettingsTab(v){ settingsTab = v; }
export let clientsSubTab = 'notifications';
export function setClientsSubTab(v){ clientsSubTab = v; }
export let settingsDraft = null;
export function setSettingsDraft(v){ settingsDraft = v; }

// ─── Store: centralized mutation API ───
// All list mutations and field sets go through here.
// Callers pass { silent: true } to skip auto-render.

export const store = {
  // ── List operations ──
  addDeal(deal, opts) {
    state.deals.push(deal);
    if (!opts?.silent) render();
  },
  updateDeal(id, fields, opts) {
    const idx = state.deals.findIndex(d => String(d.id) === String(id));
    if (idx >= 0) state.deals[idx] = { ...state.deals[idx], ...fields };
    if (!opts?.silent) render();
  },
  removeDeal(id, opts) {
    state.deals = state.deals.filter(d => String(d.id) !== String(id));
    if (!opts?.silent) render();
  },
  setDeals(deals, opts) {
    state.deals = deals;
    if (!opts?.silent) render();
  },

  addActivity(activity, opts) {
    state.activities.push(activity);
    if (!opts?.silent) render();
  },
  removeActivity(id, opts) {
    state.activities = state.activities.filter(a => String(a.id) !== String(id));
    if (!opts?.silent) render();
  },
  removeActivitiesForDeal(dealId, opts) {
    state.activities = state.activities.filter(a => String(a.dealId) !== String(dealId));
    if (!opts?.silent) render();
  },
  setActivities(activities, opts) {
    state.activities = activities;
    if (!opts?.silent) render();
  },

  addClient(client, opts) {
    state.clients.push(client);
    if (!opts?.silent) render();
  },
  removeClient(name, opts) {
    state.clients = state.clients.filter(c => c.name !== name);
    if (!opts?.silent) render();
  },
  setClients(clients, opts) {
    state.clients = clients;
    if (!opts?.silent) render();
  },

  addAppointment(appt, opts) {
    state.appointments.push(appt);
    if (!opts?.silent) render();
  },
  removeAppointment(id, opts) {
    state.appointments = state.appointments.filter(a => String(a.id) !== String(id));
    if (!opts?.silent) render();
  },
  setAppointments(appointments, opts) {
    state.appointments = appointments;
    if (!opts?.silent) render();
  },

  addRerunItem(item, opts) {
    state.rerunQueue.push(item);
    if (!opts?.silent) render();
  },
  setRerunQueue(queue, opts) {
    state.rerunQueue = queue;
    if (!opts?.silent) render();
  },

  setArchiveData(data, opts) {
    state.archiveData = data;
    if (!opts?.silent) render();
  },
  removeArchiveItem(id, opts) {
    state.archiveData = state.archiveData.filter(d => String(d.id) !== String(id));
    if (!opts?.silent) render();
  },


  // ── Field setters (UI state) ──
  set(fields, opts) {
    Object.assign(state, fields);
    if (!opts?.silent) {
      if (state.selectedDeal && fields.selectedDeal !== undefined) refreshModal();
      else render();
    }
  },
};

// Warn user before closing if writes are still in flight
window.addEventListener('beforeunload', e => {
  if(pendingWrites.value > 0){ e.preventDefault(); e.returnValue=''; }
});
