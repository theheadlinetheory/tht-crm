# Acquisition Cold Calling Visibility + Calling Now + SDR Time Logged — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make acquisition cold calling visible in the CRM (Cold Calling → Acquisition), show managers who is calling now, and record each SDR's real dialer time per day from JustCall.

**Architecture:** Backend (tht-crm-backend): lock `acq_cold_calls` to non-SDRs, add `sdr_time_daily` filled hourly by a new `sdr-time-sync` edge function from JustCall Sales Dialer analytics. Frontend (tht-crm-repo): pure, import-free metric modules tested with node scripts, plus thin UI modules that render them inside the existing Cold Calling tab and SDR Scorecard.

**Tech Stack:** Supabase Postgres + RLS, Deno edge functions (`deno test`), raw ES modules in the browser (node `scripts/test-*.mjs`), JustCall API v2.1.

**Spec:** `docs/superpowers/specs/2026-12-02-acquisition-cold-calling-visibility-design.md` (tht-crm-repo). Read it first.

## Global Constraints

- Repos: backend `~/THT/CRM_Project/tht-crm-backend` (push to `main`; deploy with `supabase functions deploy <slug> --project-ref vjwkafnlgqidftxbeqjp`; download live and diff before redeploying an existing function). Frontend `~/THT/CRM_Project/tht-crm-repo` (deploy ONLY with `./deploy.sh "<msg>"`; pull first).
- Visibility: admins see everything; Ioannis (role `employee`) sees acquisition only; role `sdr` sees nothing acquisition. Frontend gate `!isSdr()` / `isAdmin()` from `js/auth.js`; SQL gate `not public.is_sdr()` / `public.is_admin()`.
- Acquisition and client data never mix: acquisition dials never count in Leaderboard, Industries, My Pay, or Scorecard dials/connects. Time logged shows both, labelled separately.
- Names: show `profiles.name` looked up by agent email (JustCall's `agent_name` for Ioannis is "Contact The Headline Theory" — never show it). `sdr_seats` is admin-read only.
- Days are America/New_York (`etDay` in `js/sdr-metrics.js`).
- Supabase caps reads at 1,000 rows: page with `.range()` (`js/paging.js selectAllPages`).
- New tables: `select public.grant_data_api('<table>');` right after `CREATE TABLE`.
- RLS is verified as an authenticated SDR (claims set in SQL), never with the service role.
- Connect = every outcome except `no_answer`, `voicemail`, `bad_number`. Session break = gap > 15 min (`GAP_MIN`). Calling now = a dial within the last 5 minutes. Timeline 6am–9pm ET. Active time = `in_campaign_s − paused_s`. Target = `sdr_seats.target_hours` (6).
- `cold-calling-tab.js` is 1,737 lines: add only the sub-tab entry and hooks there; new code goes in new modules.
- Commit after every task; end commit messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Ioannis opens Acquisition** — he cannot read `sdr_seats` or client rows of `sdr_time_daily`; the tab must render (names from `profiles`, no target bar) rather than error or blank. Pinned in Task 6 (`acqLeaderboard` with no seats) and Task 1 (RLS check as employee).
2. **An agent dials client AND acquisition campaigns on one day** — time must split by campaign kind with no double count and no loss. Pinned in Task 2 (`splitByKind`).
3. **JustCall duration strings** — `"00:48:48"`, `"25:03:10"`, `""`, `null`, `"0"` must parse to seconds or 0, never NaN. Pinned in Task 2 (`hms`).
4. **A client SDR hits acquisition through the API** — `acq_cold_calls` and acquisition `sdr_time_daily` rows return 0 rows; the Acquisition sub-tab and calling-now strip don't render for `sdr`. Pinned in Task 1 (RLS as sdr) and Task 7 (sub-tab filter).
5. **Today's JustCall figure is stale** (4-h refresh) — show the dial-based estimate, labelled, until `synced_at` is after the SDR's last dial. Pinned in Task 5 (`timeForDay`).

---

### Task 1: Lock acquisition data + `sdr_time_daily` table (backend)

**Files:**
- Create: `supabase/migrations/20261203000100_acq_visibility_sdr_time.sql`

**Interfaces:**
- Produces: table `public.sdr_time_daily(day date, agent_id bigint, agent_email text, kind text check (kind in ('client','acquisition')), in_campaign_s int, paused_s int, talk_s int, after_call_s int, dials int, answered int, synced_at timestamptz default now(), primary key (day, agent_id, kind))`.

- [ ] **Step 1:** Write the migration:
  - drop policy `staff_all_access` on `acq_cold_calls`; create `staff_non_sdr` FOR ALL TO authenticated USING / WITH CHECK `(select has_crm_access()) and not (select is_sdr())`;
  - create `sdr_time_daily` as above, enable RLS, `select public.grant_data_api('sdr_time_daily')`;
  - SELECT policy: `(kind = 'acquisition' and (select has_crm_access()) and not (select is_sdr())) or (select is_admin())`. No insert/update/delete policies (only the service role writes).
- [ ] **Step 2:** Apply it via the Management API SQL endpoint (`POST /v1/projects/vjwkafnlgqidftxbeqjp/database/query`, token `SUPABASE_ACCESS_TOKEN`), the way this repo's recent migrations were applied.
- [ ] **Step 3: Verify RLS as real roles.** In one SQL transaction per role: `set local role authenticated; select set_config('request.jwt.claims', json_build_object('sub', <profile id>, 'email', <email>, 'role','authenticated')::text, true);` then count rows.
  Expected: as Marcell (sdr) → `acq_cold_calls` 0, `sdr_time_daily` 0; as Ioannis (employee) → `acq_cold_calls` = total, `sdr_time_daily` only `kind='acquisition'`; as Aidan (admin) → all.
- [ ] **Step 4:** Commit (`git add supabase/migrations/...; git commit -m "acq_cold_calls: non-SDR only; sdr_time_daily"`) and push to `main`.

### Task 2: Pure JustCall-time helpers (backend)

**Files:**
- Create: `supabase/functions/sdr-time-sync/time.ts`
- Test: `supabase/functions/sdr-time-sync/time.test.ts`

**Interfaces:**
- Consumes: `isAcquisitionCampaign(name)` from `../cold-call-sync/acquisition.ts`.
- Produces:
  - `hms(s: unknown): number` — "HH:MM:SS" → seconds; anything else → 0.
  - `type AgentStats = { agent_id: number; agent_email: string | null; available_time_in_campaign: string; pause_time: string; total_call_duration: string; total_after_call_work: string; dialed_calls: number; answered_calls: number }` (JustCall analytics row).
  - `type Campaign = { id: number; name: string }`.
  - `splitByKind(day: string, perCampaign: { campaign: Campaign; rows: AgentStats[] }[]): SdrTimeRow[]` — sums every campaign's rows per (agent_id, kind), kind = `isAcquisitionCampaign(name) ? 'acquisition' : 'client'`.
  - `type SdrTimeRow` = the `sdr_time_daily` columns minus `synced_at`.

- [ ] **Step 1: Write failing tests** `time.test.ts`:
  - `hms`: `"00:48:48"→2928`, `"25:03:10"→90190`, `""→0`, `null→0`, `"0"→0`, `"1:02"→0`.
  - `splitByKind("2026-12-02", [{campaign:{id:1,name:"Acquisition - DC Landscaping - List 1"}, rows:[ioannis("02:00:00","01:00:00",100)]}, {campaign:{id:2,name:"Woodys - Housing"}, rows:[ioannis("00:30:00","00:05:00",20)]}, {campaign:{id:3,name:"Acquisition - Chicago"}, rows:[ioannis("00:28:20","00:17:32",8)]}])` → two rows: acquisition `{in_campaign_s: 8900, paused_s: 4652, dials: 108}`, client `{in_campaign_s: 1800, paused_s: 300, dials: 20}`; both `day: "2026-12-02", agent_id: 493398`.
  - An agent with `dialed_calls: 0` and `available_time_in_campaign: "00:00:00"` in every campaign produces no row.
- [ ] **Step 2:** `cd supabase/functions/sdr-time-sync && deno test time.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `time.ts`.
- [ ] **Step 4:** `deno test time.test.ts` → PASS.
- [ ] **Step 5:** Commit.

### Task 3: `sdr-time-sync` edge function + hourly cron + backfill (backend)

**Files:**
- Create: `supabase/functions/sdr-time-sync/index.ts`
- Modify: `supabase/config.toml` (add `[functions.sdr-time-sync] verify_jwt = true`)
- Create: `supabase/migrations/20261203000200_sdr_time_sync_cron.sql`

**Interfaces:**
- Consumes: Task 2 `hms`, `splitByKind`; env `JUSTCALL_API_KEY`, `JUSTCALL_API_SECRET` (already set for cold-call-sync — read how cold-call-sync builds its auth header and reuse that helper from `../cold-call-sync/lib.ts` if exported, else copy its 3 lines).
- Produces: `POST /functions/v1/sdr-time-sync` body `{ days?: number }` (default 3, max 90) → `{ ok: true, days: string[], rows: number }`.

- [ ] **Step 1:** Implement: for each ET day in the last `days` days, campaigns = distinct `(campaign_id, campaign_name)` from `cold_calls` and `acq_cold_calls` with `call_date = day` (paged); for each, `GET https://api.justcall.io/v2.1/sales_dialer/analytics?from_date=<day>&to_date=<day>&campaign_id=<id>` (retry once on 429 after 2 s); `splitByKind`; upsert into `sdr_time_daily` on `(day,agent_id,kind)` with `synced_at = now()`. Look up `agent_email` from the analytics row.
- [ ] **Step 2: Check the day boundary assumption.** Run it for `days: 2` and compare, per agent and day, `sum(dials)` with `count(*)` of that agent's rows in `cold_calls`+`acq_cold_calls` for the same `call_date`. Expected: equal (±2). If off by a time-zone shift, note JustCall's day boundary in a comment and align `call_date` selection to it.
- [ ] **Step 3:** Deploy; invoke once with `{ "days": 90 }` (backfill); confirm `select day, count(*) from sdr_time_daily group by 1 order by 1` covers the dialing days since Sales Dialer started.
- [ ] **Step 4:** Cron migration: `select cron.schedule('sdr-time-sync', '7 * * * *', $$ select public.fn_invoke_edge_wait('sdr-time-sync', 120000) $$);` (same helper cold-call-sync's cron uses). Apply, then confirm a 200 in `net._http_response` after the next :07.
- [ ] **Step 5:** Commit + push to `main`; re-download the deployed function and diff against `main` (empty diff).

### Task 4: Sessions + calling now (frontend, pure)

**Files:**
- Modify: `js/sdr-metrics.js` (add exports; make `dayStats` use `sessionsOf` so the 15-min rule lives once)
- Test: `scripts/test-sdr-metrics.mjs`

**Interfaces:**
- Produces:
  - `sessionsOf(calls: {calledAt: string, durationS?: number, kind?: 'client'|'acquisition', campaign?: string}[]): {startMs, endMs, dials, kind}[]` — 15-min gap rule; a session's `kind` is the kind of most of its dials.
  - `CALLING_NOW_MIN = 5`
  - `callingNow(callsByAgent: Map<string, calls[]>, nowMs: number): {agent, calling: boolean, lastMs, sessionStartMs, sessionDials, lastCampaign, lastKind}[]` — only agents with a dial today (ET), calling ones first, then by last dial desc.

- [ ] **Step 1: Failing tests:** dials at 9:00, 9:05, 9:30 (gap 25 min) → two sessions (2 dials, 1 dial); 3 acquisition + 1 client dial in one session → kind `acquisition`; `callingNow` at 9:34 → calling, sessionStart 9:30, sessionDials 1; at 9:36 → not calling; an agent whose last dial was yesterday is absent. Existing `dayStats` tests still pass unchanged.
- [ ] **Step 2:** `node scripts/test-sdr-metrics.mjs` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `node scripts/test-sdr-metrics.mjs` → all ok.
- [ ] **Step 5:** Commit (do not deploy yet).

### Task 5: Time-logged view model (frontend, pure)

**Files:**
- Create: `js/sdr-time.js` (import-free)
- Test: `scripts/test-sdr-time.mjs`

**Interfaces:**
- Consumes: `dayStats` from `js/sdr-metrics.js` (estimate).
- Produces: `timeForDay({ row, calls, targetHours }): { source: 'justcall'|'estimate', activeS, pausedS, talkS, afterCallS, targetS|null }` — `row` is a `sdr_time_daily` row or null; uses the row when `row && Date.parse(row.synced_at) > lastDialMs(calls)`, else the dial estimate (`activeS` from `dayStats`, others null). `targetS = targetHours ? targetHours*3600 : null`.

- [ ] **Step 1: Failing tests:** row synced after last dial → `source 'justcall'`, `activeS = in_campaign_s − paused_s`; row synced before last dial → `'estimate'`; no row → `'estimate'`; `targetHours` undefined → `targetS null`.
- [ ] **Step 2:** `node scripts/test-sdr-time.mjs` → FAIL. **Step 3:** implement. **Step 4:** → ok. **Step 5:** commit.

### Task 6: Acquisition metrics (frontend, pure)

**Files:**
- Create: `js/acq-metrics.js` (import-free)
- Test: `scripts/test-acq-metrics.mjs`

**Interfaces:**
- Consumes: `acq_cold_calls` rows `{agent_email, campaign_name, company, phone10, outcome, called_at, call_date}`.
- Produces:
  - `ACQ_OUTCOME_LABELS` — every code in the spec's outcome list → its JustCall label (copy from backend `ACQ_DISPOSITIONS`, inverted), plus `picked_up: 'Picked up (no disposition)'`.
  - `isConnect(outcome)` — false only for `no_answer`, `voicemail`, `bad_number`.
  - `acqLeaderboard(rows, names: Map<email,name>): {email, name, dials, connects, connectRate, gatekeepers, dmConversations, discos, demos, callbacks}[]` sorted by dials desc; `dmConversations` = connects minus `acq_gatekeeper`, `acq_wrong_person`; `name` falls back to the email when missing from `names`.
  - `acqOutcomes(rows): {outcome, label, count, share}[]`.
  - `listFeedback(rows): {list, dials, companies, badNumber, gatekeeper, wrongPerson, dq: {residential, install, tooSmall, wrongTrade}, notInterested, warm}[]` — shares are fractions of the list's dials; `companies` = distinct `company` (fallback `phone10`); `warm` = callback + disco + demo; `notInterested` = the three `acq_ni_*`.

- [ ] **Step 1: Failing tests** with 10 fixture rows over two lists and two agents (one agent missing from `names`): exact counts for each field, `connectRate` 0.6 on the fixture, the missing-name agent shows its email.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** `node scripts/test-acq-metrics.mjs` → ok. **Step 5:** commit.

### Task 7: Acquisition sub-tab (frontend UI)

**Files:**
- Create: `js/acq-cold-calling.js`
- Create: `js/sdr-timeline.js` (renders sessions on a 6am–9pm ET axis; shared by Tasks 7 and 9)
- Modify: `js/cold-calling-tab.js` (SUBTABS entry `{ id: 'acquisition', label: 'Acquisition', hideForSdr: true }`, the filter at the sub-tab button render, and the branch that renders the sub-tab body)

**Interfaces:**
- Consumes: Tasks 4–6; `selectAllPages` from `js/paging.js`; `isSdr`, `isAdmin`.
- Produces: `renderAcquisitionTab(): string`, `ensureAcqData(): void` (loads `acq_cold_calls` for the last 365 days, `sdr_time_daily` kind acquisition for the period, `profiles(email,name)`; polls every 2 min while open, like `ensureColdCallData`); `renderTimeline(sessionsByName: Map<string, session[]>): string` in `sdr-timeline.js`.

- [ ] **Step 1:** Build the module: period picker (today / this week / last week / month), then Leaderboard, Outcomes, List feedback, Time logged (per caller: `timeForDay` per day summed over the period, "estimate" label when any day used it; target bar only when `isAdmin()` and a seat exists), and the timeline for the chosen day (acquisition sessions only). Match the existing sub-tabs' card/table styles (`CARD`, `statCard`).
- [ ] **Step 2:** Add the SUBTABS entry; the existing filter becomes `t.managerOnly ? !isSdr() : t.hideForSdr ? !isSdr() : (!t.sdrOnly || isSdr())`.
- [ ] **Step 3:** Run all node tests (`for f in scripts/test-*.mjs; do node $f || exit 1; done`) and `node scripts/ci-check.mjs` → pass.
- [ ] **Step 4:** Deploy `./deploy.sh "Cold Calling: Acquisition sub-tab"`; confirm the GitHub Action is green.
- [ ] **Step 5: Verify in the live CRM** (claude-in-chrome, Aidan's session): Acquisition tab shows 2026-12-02 = 108 dials for Ioannis, list "Acquisition - DC Landscaping - List 1", 1 disco; numbers match `select outcome, count(*) from acq_cold_calls where call_date='2026-12-02' group by 1`.

### Task 8: "Calling now" strip (frontend UI)

**Files:**
- Create: `js/calling-now.js`
- Modify: `js/cold-calling-tab.js` (`renderColdCallingHeader` — insert the strip above the sub-tab buttons when `!isSdr()`)

**Interfaces:**
- Consumes: Task 4 `callingNow`; `cc.calls` (client, admins only) and Task 7's acquisition rows; `profiles` names.
- Produces: `renderCallingNow({ clientCalls, acqCalls, names, nowMs, admin }): string`. Non-admin: acquisition calls only.

- [ ] **Step 1:** Implement; lines exactly in the spec's shape: `🟢 <name> — calling · <campaign> · <n> dials since <h:mm> · last dial <m> min ago` / `⚪ <name> — last dial <h:mm am/pm> (<client|acquisition>: <campaign>)`. Nothing rendered when no one dialed today.
- [ ] **Step 2:** Tests + ci-check pass; deploy with `./deploy.sh`; Action green.
- [ ] **Step 3:** Verify live during a dialing session: an SDR shows 🟢 within 2–3 min of starting, ⚪ about 5 min after stopping.

### Task 9: SDR Scorecard uses JustCall time (frontend UI)

**Files:**
- Modify: `js/sdr-scorecard.js` (time-on-phone figures + add the day timeline)

**Interfaces:**
- Consumes: Task 5 `timeForDay`, Task 7 `renderTimeline`, `sdr_time_daily` (both kinds; the Scorecard is admin-only).

- [ ] **Step 1:** Replace the gap-based hours with `timeForDay` per SDR per day, shown as client and acquisition separately plus total, with paused / talk / after-call alongside; keep dials / connects / bookings client-only exactly as now. Add the day timeline (both kinds, colours differ) under the table when the period is Day.
- [ ] **Step 2:** Tests + ci-check; deploy; Action green.
- [ ] **Step 3:** Verify live: Ioannis on 2026-12-02 shows acquisition active ≈ 1h 11m (2:28:20 − 1:17:32), source JustCall.

### Task 10 (2026-12-03, during Ioannis's session): `on_call` check

- [ ] **Step 1:** While he is dialing, poll `GET https://api.justcall.io/v2.1/users/493398` every 10 s for 5 min (credentials via `Custom Client Lists/cold-call-qualify/scripts/justcall_format.py justcall_auth()`), logging `on_call` next to his newest `acq_cold_calls.called_at`.
- [ ] **Step 2:** If `on_call` is "Yes" during calls → write a follow-up mini-plan for `sdr-live` (spec §4). If it never flips → record in the spec's Open section that `on_call` doesn't cover the Sales Dialer, and close it.
