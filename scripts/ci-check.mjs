#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// Deploy guardrail — runs in CI before GitHub Pages publishes `main`.
//
// It exists because a commit ("Remove reply notification emails", 14c25a7)
// once silently deleted the entire Weekly Updates tab out of render.js as
// collateral, and — with no checks and instant auto-deploy — it went straight
// to the live client-facing CRM and stayed broken for a week.
//
// Three cheap, high-signal checks. Any failure exits non-zero and blocks deploy:
//   1. SYNTAX      — every js/*.js parses as an ES module.
//   2. INVENTORY   — a curated list of critical UI features still exists.
//                    Deleting a feature now REQUIRES editing this list too,
//                    which makes the removal a visible, intentional diff.
//   3. CACHE-TOKENS — every local module import carries a ?v= token AND they are
//                     all identical, so a stale or missing token can't spawn a
//                     duplicate module instance. A MISSING token is the worse of
//                     the two: that URL is cached forever and drags its whole
//                     stale dependency tree in behind it (deal-modal.js shipped
//                     two such imports and ran a second copy of the app).
//
// To intentionally remove a feature: delete its line from REQUIRED_FEATURES.
// ─────────────────────────────────────────────────────────────────────────────
import { readFileSync, readdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const jsDir = join(ROOT, 'js');
const jsFiles = readdirSync(jsDir).filter(f => f.endsWith('.js')).sort();

let failures = 0;
const fail = (check, msg) => { failures++; console.error(`  ✗ [${check}] ${msg}`); };

// ── 1. SYNTAX ────────────────────────────────────────────────────────────────
// node --check parses ES-module syntax when fed via stdin with --input-type.
console.log('1. Syntax (ES module parse) …');
for (const f of jsFiles) {
  try {
    execSync('node --check --input-type=module', { input: readFileSync(join(jsDir, f)) });
  } catch (e) {
    fail('syntax', `js/${f} failed to parse:\n${(e.stderr || e.message).toString().trim()}`);
  }
}
console.log(`   checked ${jsFiles.length} files`);

// ── 2. FEATURE INVENTORY ─────────────────────────────────────────────────────
// Each entry: a substring that MUST still exist in the given file. These are
// stable structural anchors for whole features/tabs — not cosmetic strings.
const REQUIRED_FEATURES = [
  // Cold Calling → Manager → Call Reviews: nightly Claude reviews of booked / under-contract / manager-not-around calls — Lars, 2026-12-18
  { file: 'cold-calling-tab.js', needle: 'function managerViewHtml()', feature: 'Cold Calling Manager: Call Reviews view (Lars and Aidan only)' },
  { file: 'call-reviews.js', needle: 'export function renderCallReviews(', feature: 'Call Reviews: trends, best / worst booked call, booked meeting reviews (screen)' },
  { file: 'call-review-trends.js', needle: 'export function trendsFor(', feature: 'Call Reviews: trend math (tested)' },
  // Funnel trend chart: Pick dates (any past window, not only ranges ending today) — Aidan, 2026-12-15
  { file: 'funnel-daily.js', needle: "rangeCalendar({ id: 'funnel-daily-pick',", feature: 'Funnel trend: Pick dates window' },
  // Cold Calling → Manager: when each rep was dialing (day bar) + meetings booked by hour of day — Aidan, 2026-12-15
  { file: 'cold-calling-tab.js', needle: 'h += dialTimesHtml();', feature: 'Cold Calling Manager: dialing-time bar + booking rate by hour' },
  { file: 'cc-dial-times.js', needle: 'export function renderDialTimes(', feature: 'Cold Calling Manager: dialing-time bar + booking rate by hour (screen)' },
  { file: 'cc-dial-hours.js', needle: 'export function hourTable(', feature: 'Cold Calling Manager: hour-of-day math (tested)' },
  { file: 'cc-meetings.js', needle: 'export function linkMeetings(', feature: 'Cold Calling: one meeting rule for every number (Lead Tracker, not Called Back; tested)' },
  { file: 'cold-calling-tab.js', needle: 'const linked = buildMeetings({', feature: 'Cold Calling: meetings linked from the Lead Tracker on every load' },
  { file: 'cold-calling-tab.js', needle: 'const planning = () =>', feature: 'Cold Calling: next week\'s SDR assignments planned apart from this week\'s' },
  { file: 'cc-leaderboard.js', needle: 'export function rankByBooked(', feature: 'Cold Calling Leaderboard: meetings-booked ranking, admins off the board (tested)' },
  { file: 'cold-calling-tab.js', needle: '${callingNowHtml()}${standingsStripHtml()}', feature: 'Cold Calling: this week\'s standings on top of every sub-tab' },
  // Client call card, Properties tab: three resizable columns incl. the approved-vendor list (Aidan, 2026-12-07)
  { file: 'client-call-card.js', needle: "ed('call_approved_vendors', cl, violet)", feature: 'Client call card: Approved vendor with + three-column Properties tab' },
  // Offboard: the preview names the acquisition markets that open up, and the record step frees them
  { file: 'client-offboard.js', needle: '...marketTasks(markets),',            feature: 'Offboard: frees the client\'s acquisition markets' },
  // $ per dial on Cold Calling → Manager (what each rep makes every time they click dial)
  { file: 'cold-calling-tab.js', needle: 'renderDollarsPerDial(reps30.map(', feature: 'Cold Calling Manager: $ per dial' },
  // Per-rep call priority: Manager table and the rep's Call Queue both come from rankedClientsFor → repQueue
  { file: 'cold-calling-tab.js', needle: 'const ranked = as ? rankedClientsFor(as) : everyone;', feature: 'Cold Calling Manager: per-rep call priority' },
  // Manager "All meetings" column: cold-call (as the cap counts) + email (as Analysis counts), display only
  { file: 'cold-calling-tab.js', needle: 'const allMeetings = allMeetingsThisWeek({ clients: ranked,', feature: 'Cold Calling Manager: All meetings column' },
  { file: 'meetings-scorecard.js', needle: 'export function allMeetingsThisWeek(', feature: 'All meetings this week = cold-call booked + scorecard emailWeek' },
  // Assign reps from a client's row: same rules + same re-read-then-write save as Manager → SDR assignments
  { file: 'cold-calling-tab.js', needle: '${rowAssignHtml(r, people)}</td>', feature: 'Cold Calling Manager: rep picker on each client row' },
  // Time zone has its own column on the Manager client table and the rep's Call Queue (not the sub-line)
  { file: 'cold-calling-tab.js', needle: '${zoneCell(r.client)}', feature: 'Cold Calling: Time zone column (Manager clients + Call Queue)' },
  { file: 'cold-calling-tab.js', needle: "const entry = applyRepChange(latest, email, change, stamp)[k];", feature: 'Cold Calling SDR assignments: re-read before write (no clobber)' },
  { file: 'cold-call-assign.js', needle: 'export function toggleChosenClient(', feature: 'Cold Calling SDR assignments: tested assignment rules' },
  { file: 'cold-calling-tab.js', needle: 'const ranked = rankedClientsFor(viewer);', feature: 'Cold Calling Call Queue: uses the rep\'s own order' },
  // Service-area map hover: county under the cursor, whole vs part, its ZIPs inside the area
  { file: 'maps.js',           needle: 'attachCountyHover(map, layers, polygon);', feature: 'Service area map: county + ZIP hover' },
  // SDR Scorecard under Setter Performance (admin-only dials/connects/bookings per SDR)
  { file: 'dashboard.js',      needle: 'if (isAdmin()) h += renderSdrScorecard();', feature: 'Dashboard: SDR Scorecard' },
  // Realtime UPDATEs merge into the row we hold (a replace blanked large columns → dead "Send pass-off" button)
  { file: 'api.js',            needle: 'applyRealtimeUpdate(list[idx], newRow', feature: 'Realtime: UPDATE merges, never replaces, the held row' },
  { file: 'realtime-merge.js', needle: 'Object.assign(have, mergeRealtimeUpdate(have, incoming))', feature: 'Realtime: UPDATE merges into the held row in place' },
  // Lead Tracker: every passed lead opens its deal card (PPM Meetings icon, Retainer Leads company link)
  { file: 'lead-card.js',      needle: 'window.openLeadCard',                 feature: 'Lead Tracker: open a lead\'s deal card' },
  { file: 'lead-tracker.js',   needle: 'leadCardIcon(leadCardId(entry))',     feature: 'PPM Meetings: open-card icon on Lead Name' },
  { file: 'cold-calling-tab.js', needle: "supabase.from('deal_calls').select(OWN_CALL_COLS)", feature: 'Deal card calls box: callback calls (orange Call button) next to Sales Dialer calls' },
  { file: 'deal-modal.js',       needle: "'At Your Convenience (no meeting time)'", feature: 'Cold-call card: At Your Convenience button in the Calendly booking box' },
  { file: 'passoff.js',          needle: 'const pick = await chooseCalls(dealId, clientName,', feature: 'Pass-off: asks which calls to draft from when a lead has several' },
  { file: 'cold-calling-tab.js', needle: 'openLeadCard(${jsArg(cardId)})',    feature: 'Cold Calling Lead Tracker: property opens its deal card' },
  { file: 'api.js',            needle: 'Count up BEFORE removing the old set',  feature: 'Realtime reconnect does not loop (no re-sync every 3s)' },
  { file: 'lead-tracker.js',   needle: 'trackerFilterSource(this.value)',     feature: 'PPM Meetings: Source filter (Email / Cold Calling)' },
  { file: 'pass-offs.js',      needle: "openLeadCard(${jsArg(leadCardId(entry))})", feature: 'Retainer Leads: company opens the deal card' },
  { file: 'render.js',         needle: 'a lead\'s card (openLeadCard) has to be added here', feature: 'Lead Tracker: deal modal rendered on the tracker screen' },
  // Client Leads sub-tabs + the Weekly Updates feature (the one that got deleted)
  // The sub-tab buttons route through switchClientLeadsTab(), which also writes
  // the URL hash so the tab survives a reload — don't go back to setting
  // state.clientLeadsSubTab inline.
  { file: 'render.js',         needle: "switchClientLeadsTab('pipeline')",       feature: 'Client Leads: Pipeline tab' },
  { file: 'render.js',         needle: "switchClientLeadsTab('lead_tracker')",   feature: 'Client Leads: Lead Tracker tab' },
  { file: 'render.js',         needle: "switchClientLeadsTab('weekly_updates')", feature: 'Client Leads: Weekly Updates tab button' },
  { file: 'render.js',         needle: "location.hash = tab === 'pipeline' ? 'client_leads'", feature: 'Client Leads: sub-tab mirrored into the URL' },
  { file: 'state.js',          needle: "parts[0] === 'client_leads' && parts[1]", feature: 'Client Leads: sub-tab restored from the URL on load' },
  { file: 'render.js',         needle: "clSubTab === 'weekly_updates'",      feature: 'Client Leads: Weekly Updates render dispatch' },
  { file: 'weekly-updates.js', needle: 'export function renderWeeklyUpdates', feature: 'Weekly Updates: module entrypoint' },
  { file: 'weekly-updates.js', needle: 'window.weeklyPrepare',               feature: 'Weekly Updates: Prepare handler wired to window' },
  // Adding an extra CC recipient must stay self-serve — it used to need a dev.
  { file: 'weekly-updates.js', needle: 'window.weeklyClientCcChange',        feature: 'Weekly Updates: add-a-CC on the idle client checklist' },
  // The email text rules live in the import-free weekly-template.js so node
  // can test them (scripts/test-weekly-template.mjs). Losing either silently
  // changes what every client reads on Friday.
  { file: 'weekly-template.js', needle: 'export function weeklyGreeting',    feature: 'Weekly Updates: "Hey Team" when >1 client address is on the email (To or Cc)' },
  { file: 'weekly-template.js', needle: "'{PPM_NOTE}': ctx.ppm ? PPM_NOTE : ''", feature: 'Weekly Updates: {PPM_NOTE} sentence for pay-per-meeting clients only' },
  { file: 'weekly-updates.js', needle: 'weeklyGreeting(first, p.to, ccList, b.client.weeklyUpdateGreeting)', feature: 'Weekly Updates: greeting resolved from To AND Cc at Prepare' },
  { file: 'weekly-updates.js', needle: 'mergeWeeklyGroups(perClient)', feature: 'Weekly Updates: clients sharing a Weekly Update Group get ONE email, stats per location (Timesavers Tampa + Orlando)' },
  { file: 'weekly-template.js', needle: 'export function applyWeeklyGroupTemplate', feature: 'Weekly Updates: per-location stats lines in a grouped email' },
  { file: 'client-panel.js',       needle: "editableBlock('otherContacts', cl)",         feature: 'Client card: Weekly Update CCs field' },
  // The update's TO line is its own field, not the lead-delivery address
  // (Denair delivers leads to an attribution inbox nobody reads).
  { file: 'settings.js',       needle: "'weeklyUpdateEmails',this.value",    feature: 'Settings → Clients: Weekly Update Emails (weekly-update TO) field' },
  // Clients on one calendar (clients.calendar_group — Timesavers Tampa + Orlando, one owner) must see each
  // other's upcoming meetings wherever a rep books, or the owner gets double-booked. The rule is in the
  // import-light shared-calendar.js (scripts/test-shared-calendar.mjs).
  { file: 'shared-calendar.js', needle: 'export function calendarAppointments',  feature: 'Shared calendar: one function for "meetings on this client\'s calendar"' },
  { file: 'activities.js',      needle: 'calendarAppointments(state.appointments, state.deals, state.clients, clientName', feature: 'Shared calendar: deal card Upcoming Appointments' },
  { file: 'client-panel.js',    needle: 'calendarAppointments(state.appointments, state.deals, state.clients, clientName', feature: 'Shared calendar: client card Scheduled Meetings' },
  { file: 'client-call-card.js', needle: "rpc('client_calendar_appointments'",   feature: 'Shared calendar: client card Appointments + Calendar tabs' },
  { file: 'client-call-card.js', needle: "rpc('client_appointments'",            feature: 'Shared calendar: old RPC fallback while the new one is missing' },
  { file: 'warm-call.js',       needle: 'calNames.includes(d.stage)',            feature: 'Shared calendar: schedule prompt same-day warning' },
  { file: 'settings.js',        needle: '${renderCalendarShareField(c)}',        feature: 'Settings → Clients: Shares calendar with' },
  // Top-level tabs
  { file: 'render.js',         needle: "state.pipeline==='dashboard'",  feature: 'Dashboard tab' },
  { file: 'render.js',         needle: "state.pipeline==='acquisition'", feature: 'Acquisition tab' },
  { file: 'render.js',         needle: "state.pipeline==='client_leads'", feature: 'Client Leads tab' },
  // Acquisition sub-tabs
  { file: 'render.js',         needle: "switchAcqSubTab('demo_tracker')", feature: 'Acquisition: Demo Tracker sub-tab' },
  // Lead Tracker views
  { file: 'render.js',         needle: "switchTrackerView('trends')",   feature: 'Lead Tracker: Trends view' },
  { file: 'render.js',         needle: "switchTrackerView('passoffs')", feature: 'Lead Tracker: Retainer Leads (pass-offs) view' },
  // Weekly KPI targets (>=1 booked meeting / >=5 positive replies per week)
  { file: 'dashboard.js',      needle: 'export function renderKpiTargetBar', feature: 'Weekly KPI targets: banner' },
  { file: 'dashboard.js',      needle: '${renderKpiTargetBar(selWeek)}',     feature: 'Weekly KPI targets: shown on the dashboard' },
  // Retainer Leads rendered a blank Date column and an always-empty date filter
  // for as long as this mapping was missing — normalizeRow left the column as
  // date_passed, so entry.datePassed was undefined everywhere.
  { file: 'api.js',            needle: "date_passed: 'datePassed'", feature: 'Retainer Leads: date_passed → datePassed field mapping' },
  // Analysis tab (why a client missed their weekly KPI)
  { file: 'render.js',         needle: "switchClientLeadsTab('analysis')", feature: 'Client Leads: Analysis tab button' },
  { file: 'render.js',         needle: "clSubTab === 'analysis'",          feature: 'Client Leads: Analysis render dispatch' },
  // A throw in renderAnalysis must stay inside the tab: render() is one big
  // try/catch, so an unguarded throw aborts before app.innerHTML is assigned
  // and silently leaves the previous screen up.
  { file: 'render.js',         needle: "Analysis render failed",           feature: 'Analysis: render failure contained inside the tab' },
  { file: 'analysis.js',       needle: 'function normalizeRow',            feature: 'Analysis: cached rows coerced to the current shape' },
  { file: 'analysis.js',       needle: 'export function renderAnalysis', feature: 'Analysis: module entrypoint' },
  { file: 'analysis.js',       needle: "action: 'client_week_breakdown'", feature: 'Analysis: weekly Smartlead breakdown pull' },
  // Retainer billing — losing any of these silently changes who gets invoiced.
  { file: 'retainer-billing.js', needle: 'export function renderRetainerBilling', feature: 'Settings → Clients: Retainer Billing card' },
  { file: 'retainer-billing.js', needle: 'export function prepaidNote',           feature: 'Prepaid retainer: term note shared by Settings + Won modal' },
  { file: 'settings.js',         needle: 'renderRetainerBilling(c)',              feature: 'Settings → Clients: Retainer Billing card mounted' },
  { file: 'settings.js',         needle: "prepaidMonths:str(c.prepaidMonths",     feature: 'Settings → Clients: prepaid months saved with the client' },
  { file: 'won-modal.js',        needle: 'id="won-prepaid"',                      feature: 'Close Won: prepaid retainer checkbox' },
  { file: 'api.js',              needle: "prepaid_months: 'prepaidMonths'",       feature: 'Prepaid retainer: prepaid_months field mapping' },
  // Month-to-month: no renewal day means no 7/3/1 notices, so the client is
  // charged with no warning. The field and its warning are load-bearing.
  { file: 'retainer-billing.js', needle: 'export function renewalDayNote',        feature: 'Month-to-month: renewal day note + missing-day warning' },
  { file: 'settings.js',         needle: 'renewalDay:str(c.renewalDay',           feature: 'Settings → Clients: renewal day saved with the client' },
  { file: 'api.js',              needle: "renewal_day: 'renewalDay'",             feature: 'Month-to-month: renewal_day field mapping' },
  // Client terms — cadence, initial term, extensions.
  { file: 'won-modal.js',        needle: 'id="won-term-length"',                  feature: 'Close Won: initial term length' },
  { file: 'won-modal.js',        needle: "sel('won-terms', PAYMENT_CADENCES)",    feature: 'Close Won: payment terms dropdown' },
  { file: 'retainer-billing.js', needle: 'function renderTermsFields',             feature: 'Settings → Clients: payment terms + initial term' },
  { file: 'api.js',              needle: "initial_term_length: 'initialTermLength'", feature: 'Client terms: initial_term_length field mapping' },
  { file: 'settings.js',         needle: 'initialTermLength:str(c.initialTermLength', feature: 'Settings → Clients: initial term saved with the client' },
  { file: 'renewals.js',         needle: 'function termCell',                     feature: 'Renewals: Term ends column + Extend button' },
  // A won Acquisition deal must land on the Renewal board, not just disappear into the archive (Aidan, 2026-10-14).
  { file: 'deals.js',            needle: 'm.createRenewalCard(deal',              feature: 'Renewal pipeline: Closed Won hands the client to the Renewal board' },
  { file: 'render.js',           needle: 'renderRenewalPipeline()',               feature: 'Client Journey: board rendered under Acquisition' },
  // Client Journey (Aidan, 2026-11-18): churned clients drop off, pay-per-meeting clients never get renewal stages.
  { file: 'renewal-pipeline.js', needle: "const isChurned = (d) => clientFor(d.company)?.status === 'inactive'", feature: 'Client Journey: churned clients hidden via the client record' },
  { file: 'renewal-pipeline.js', needle: 'if (!stageFits(stage, deal.company))',  feature: 'Client Journey: renewal stages are retainer-only' },
  { file: 'term-extensions.js',  needle: 'export async function saveTermExtension', feature: 'Renewals: save a term extension' },
  // Acquisition booking — one list per call type, shared by the deal modal and
  // the power dialer. Dropping a person here silently removes their calendar.
  { file: 'config.js',           needle: 'export const ACQ_STRATEGY_BOOKERS',     feature: 'Acquisition: strategy-call booker list' },
  { file: 'config.js',           needle: 'export const ACQ_DEMO_BOOKERS',         feature: 'Acquisition: demo-call booker list' },
  { file: 'config.js',           needle: 'demo_ioannis:',                         feature: "Acquisition: Ioannis's demo Calendly link" },
];
console.log('2. Feature inventory …');
const fileCache = {};
const readJs = f => (fileCache[f] ??= readFileSync(join(jsDir, f), 'utf8'));
for (const { file, needle, feature } of REQUIRED_FEATURES) {
  let src;
  try { src = readJs(file); } catch { fail('inventory', `expected file js/${file} is missing (feature: ${feature})`); continue; }
  if (!src.includes(needle)) {
    fail('inventory', `MISSING FEATURE "${feature}" — expected \`${needle}\` in js/${file}. ` +
      `If this removal is intentional, delete this entry from REQUIRED_FEATURES in scripts/ci-check.mjs.`);
  }
}
console.log(`   checked ${REQUIRED_FEATURES.length} feature anchors`);

// ── 3. CACHE-TOKEN CONSISTENCY ───────────────────────────────────────────────
// All module imports must share one ?v= token. A drifting token makes the
// browser fetch a second copy of a module under a different cache key — a
// duplicate instance with its own module-level state (subtle, nasty bugs).
// Standalone data scripts (service_area_data*) are excluded — not ES modules.
//
// Compare the WHOLE token, not just its date. This used to capture (\d{8}[a-z]?),
// so every token minted on the same day collapsed to one value and any drift
// within a day reported as "in sync" — which is how a stale
// `import('./render.js?v=…')` in dialer.js rode along for a day of green deploys
// before failing the moment the date rolled over (2026-08-26). deploy.sh heals
// drift via bump-tokens.mjs before this runs, so anything still mismatched here
// was hand-edited and genuinely wants blocking.
console.log('3. Cache-token consistency …');
// An import that carries NO ?v= at all is invisible to the token comparison
// below, and far worse than a mismatched one: the browser serves that URL from
// cache indefinitely, and the stale copy pulls in ITS whole dependency tree at
// whatever token was current when it was cached. On 2026-09-08 two such imports
// in deal-modal.js (blooio.js, demo-tracker.js) had a complete second copy of
// the app running alongside the real one — a second state object, a second
// delegate registry, duplicate realtime subscriptions.
// Covers all three forms: `from './x.js'`, `import('./x.js')` and the bare
// side-effect `import './x.js'` — which is the one that actually shipped.
const UNTOKENIZED_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.[\w./-]*\.js)['"]/g;
const untokenized = [];
for (const rel of ['index.html', ...jsFiles.map(f => join('js', f))]) {
  let src;
  try { src = readFileSync(join(ROOT, rel), 'utf8'); } catch { continue; }
  for (const m of src.matchAll(UNTOKENIZED_RE)) untokenized.push(`${rel} → ${m[1]}`);
}
if (untokenized.length) {
  fail('cache-tokens', 'local module imports with no ?v= cache token — these are served stale from cache forever:');
  for (const u of untokenized) console.error(`      ${u}`);
} else {
  console.log('   every local module import carries a cache token');
}

const TOKEN_RE = /([\w./-]+\.(?:js|css))\?v=([0-9A-Za-z]+)/g;
const tokens = new Map(); // token -> [ "file: importedThing", ... ]
const scan = ['index.html', ...jsFiles.map(f => join('js', f))];
for (const rel of scan) {
  let src;
  try { src = readFileSync(join(ROOT, rel), 'utf8'); } catch { continue; }
  for (const m of src.matchAll(TOKEN_RE)) {
    const [, target, token] = m;
    if (target.includes('service_area_data')) continue; // standalone, own cadence
    if (!tokens.has(token)) tokens.set(token, []);
    tokens.get(token).push(`${rel} → ${target}`);
  }
}
if (tokens.size > 1) {
  const sorted = [...tokens.entries()].sort((a, b) => b[1].length - a[1].length);
  const [majority] = sorted[0];
  fail('cache-tokens', `module cache tokens are not in sync — expected all to be "${majority}". Offenders:`);
  for (const [tok, uses] of sorted.slice(1)) {
    for (const u of uses) console.error(`      ${tok}   ${u}`);
  }
} else {
  console.log(`   all module imports on token ${[...tokens.keys()][0] || '(none found)'}`);
}

// ── 4. SINGLE APP ENTRY ──────────────────────────────────────────────────────
// index.html must import app.js under EXACTLY the URL every module uses (./app.js?v=<token>
// resolves to js/app.js?v=<token>). It used to import app.js?t=<now>: a different URL is a
// second module instance, so every tab booted twice — two startup syncs, two 2-minute sync
// loops, racing realtime subscriptions (Tim, 2026-11-12). Step 3 checks the token matches.
console.log('4. Single app entry …');
{
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const entries = [...html.matchAll(/import\s*\(\s*['"]([^'"]*app\.js[^'"]*)['"]/g)].map(m => m[1]);
  const good = entries.filter(u => /^\.\/js\/app\.js\?v=[0-9A-Za-z]+$/.test(u));
  if (entries.length !== 1 || good.length !== 1) {
    fail('app-entry', `index.html must import app.js exactly once as './js/app.js?v=<token>' — found: ${entries.map(u => `'${u}'`).join(', ') || 'none'}`);
  } else {
    console.log(`   index.html → ${good[0]}`);
  }
}

// ── 5. NAMES ─────────────────────────────────────────────────────────────────
// Every name a file uses is imported, declared or on `window` (scripts/check-names.mjs). A lost import parses fine
// and only throws when that line runs, often for one role only.
console.log('5. Names used but not imported or defined …');
{
  const { checkSite } = await import('./check-names.mjs');
  const r = checkSite(ROOT);
  for (const p of r.problems) fail('names', `${p.where}: "${p.name}" is ${p.how}`);
  console.log(`   checked ${r.files} files and ${r.handlers} inline handlers, and ${r.imports} imported names against the files they come from`);
}

// ── result ───────────────────────────────────────────────────────────────────
if (failures) {
  console.error(`\n✗ Deploy guardrail FAILED with ${failures} problem(s). Not deploying.`);
  process.exit(1);
}
console.log('\n✓ Deploy guardrail passed.');
