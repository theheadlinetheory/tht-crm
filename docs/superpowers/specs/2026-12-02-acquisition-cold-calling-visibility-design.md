# Acquisition cold calling visibility, "calling now", and SDR time logged — design

Date: 2026-12-02 · Asked for by Aidan (after talking to Lars) · Status: draft for approval

## Why

Acquisition cold calling (THT calling landscapers to sell our service; Ioannis started 2026-12-02 on
"Acquisition - DC Landscaping - List 1") is invisible in the CRM. 108 calls were logged on day one but nothing
shows them. Aidan wants:

1. Acquisition cold calling as easy to view as client cold calling — dials, connects, outcomes per caller —
   plus the list feedback (what each list's dials turned out to be) so lists can be improved.
2. To see who is calling right now, and when.
3. To track how much time each SDR actually put in (accountability, not pay), and what time of day they call.

## Goals

- An **Acquisition** view inside the Cold Calling tab: leaderboard, outcomes, list feedback, time logged.
- A **"calling now"** strip for managers at the top of the Cold Calling tab.
- **Time logged per SDR per day**, from JustCall's own dialer timing, for client and acquisition separately,
  kept beyond JustCall's 3-month history window.
- **Time of day**: when each SDR's sessions ran.

## Non-goals

- Pay by the hour, $/hr (separate, existing plans).
- A clock-in/out button. Time must come from the dialer, not self-report — self-report defeats the purpose.
- Real-time (sub-minute) "calling now" — JustCall has no event for it (see Approaches).
- Changing how acquisition calls are logged or carded (cold-call-sync, done 2026-12-02).

## Anti-goals (failure even if it works)

- **A client SDR can see anything acquisition** — numbers, leads, lists. Aidan: acquisition must not be visible
  to client SDRs, and acquisition and client data must never mix.
- Acquisition dials leaking into client stats (Leaderboard, SDR Scorecard dials/connects, Industries, My Pay).
  Time logged is the one place both appear, side by side and labelled.

## Constraints and facts found

- **Roles:** `profiles.role` — admins (Aidan, Lars, Tim), `employee` (Ioannis), `sdr` (Marcell, Krisha, the
  leads@ and pentest logins). "Not a client SDR" = `!isSdr()` in the frontend, `not is_sdr()` in SQL.
  Ioannis is the only acquisition caller today; Aidan also dials acquisition from his admin login.
- **Who sees what (Aidan, 2026-12-02):** admins (the managers) see everything — every SDR, client and
  acquisition. Ioannis sees acquisition only (no client SDR activity or time, "for now"). Client SDRs see
  nothing acquisition.
- Client SDRs already cannot read acquisition cards: `deals` has a RESTRICTIVE `sdr_lockout` policy (an SDR
  sees only `lead_source='cold_call'` cards whose `sdr_email` is their own). Same on `activities`,
  `pipeline_leads`. Only `acq_cold_calls` is open.
- Names: an agent's JustCall login email equals their CRM `profiles.email` (Ioannis = contact@…, Marcell =
  marcell.c.tht@…), so `profiles` gives names to any non-SDR viewer.
- **Data:** `acq_cold_calls` has the same columns as `cold_calls` (plus siblings/feedback columns), filled every
  2 min by cold-call-sync. Outcomes are `acq_*` codes (acquisition.ts `ACQ_DISPOSITIONS`): demo, disco,
  callback, not_now, ni_enough_work, ni_has_marketing, ni_other, dq_residential, dq_install, dq_too_small,
  dq_wrong_trade, gatekeeper, wrong_person, dnc, plus shared no_answer / voicemail / bad_number / picked_up.
- **RLS gap:** `acq_cold_calls` policy is `staff_all_access` (has_crm_access) — SDR logins can read it today.
  Must become non-SDR only.
- `sdr_seats` (agent_id, setter, target_hours 6, target_dials) is admin-read only; Ioannis (employee) cannot
  read it, so names for the Acquisition view come from `profiles` by email.
- JustCall agent display name for Ioannis is "Contact The Headline Theory" (login contact@…): always show the
  setter/profile name, never JustCall's `agent_name`.
- **JustCall offers (verified against the live API 2026-12-02):**
  - `GET /v2.1/sales_dialer/analytics?from_date&to_date[&agent_id][&campaign_id]` → per agent:
    `available_time_in_campaign` (time with a campaign running), `pause_time`, `total_call_duration` (talk),
    `total_after_call_work`, `dialed_calls`, `answered_calls`, `campaigns_run`. Durations are "HH:MM:SS".
    Refreshes every 4 h; history 3 months. Example 2026-12-02, Ioannis: 2:28:20 in campaign, 1:17:32 paused,
    0:48:48 talk, 0:21:52 after-call, 108 dials.
  - `GET /v2.1/users` → `on_call` "Yes"/"No" live. Untested whether it flips for Sales Dialer calls.
  - Sales Dialer webhooks fire only on call completed / updated / AI report. No start, ringing, pause or
    session event exists.
- Frontend: raw ES modules, `cold-calling-tab.js` is 1,737 lines — new code goes in new modules, not that file.
  Deploy via `./deploy.sh`. Backend: tht-crm-backend, `supabase functions deploy`; diff live first.
- Supabase 1,000-row cap: page with `.range()`.

## Approaches considered

- **A. Everything from our synced dials** — sessions inferred from gaps between dials (15-min rule, as the
  SDR Scorecard does). Simple, but misses time with the dialer open between dials and can't see pauses.
- **B. Real-time from JustCall** — no Sales Dialer start/session event exists; `on_call` polling is unproven.
  Not available as hoped.
- **Chosen: A for "calling now" and time of day, JustCall analytics for time logged.** JustCall's own
  `available_time_in_campaign` / `pause_time` is the dialer's record of time put in — better than inferring.
  `on_call` gets tested during a live session; if it reflects Sales Dialer calls it is added to "calling now".
  (Aidan picked this after the B investigation, 2026-12-02.)

## Design

### 1. Lock acquisition data to non-SDRs (backend, first)

- Replace `acq_cold_calls` RLS with: read/write only when `has_crm_access() and not is_sdr()`.
- New table `sdr_time_daily` (below): `acquisition` rows readable when `not is_sdr()`; `client` rows admins
  only (`is_admin()`).
- Verify with an authenticated SDR session (service role bypasses RLS), not the service key.

### 2. Time logged — `sdr_time_daily` + `sdr-time-sync` edge function

Table `sdr_time_daily`, one row per (day ET, agent_id, kind):

| column | |
|---|---|
| day | date (America/New_York) |
| agent_id, agent_email | JustCall agent |
| kind | `client` or `acquisition` |
| in_campaign_s, paused_s, talk_s, after_call_s | seconds, from JustCall analytics |
| dials, answered | from JustCall analytics |
| synced_at | |

Primary key (day, agent_id, kind).

`sdr-time-sync` (new edge function, cron hourly): for today and the previous 2 days, call the analytics
endpoint once per campaign that had calls that day (campaign ids from `cold_calls` + `acq_cold_calls`), sum per
agent into `client` / `acquisition` by whether the campaign is an acquisition campaign (`isAcquisitionCampaign`),
upsert. Re-pulling 3 days absorbs JustCall's 4-hour refresh. One-off backfill of the last 90 days on first run.

Shown as **active time = in_campaign − paused** (time the dialer was actually running calls), with paused,
talk and after-call alongside, against the seat's `target_hours` (6 h).

Today's row lags up to 4 h. Until JustCall catches up, the UI shows today's dial-based estimate
(`sdr-metrics.js dayStats`, the 15-min gap rule) labelled "estimate — JustCall updates every 4 h", and swaps
to JustCall's figure once `synced_at` is after the SDR's last dial of the day.

### 3. Time of day

A day timeline per SDR (6am–9pm ET, one row per SDR): bars for each session from that day's dials
(`dayStats` stretches), client and acquisition in different colours, dial count on hover. Built from
`cold_calls` + `acq_cold_calls`. Admins see every SDR, both kinds; Ioannis sees acquisition sessions only.
Pick any day; default today.

### 4. "Calling now" (admins: everyone; Ioannis: acquisition callers only; SDRs: not shown)

Strip at the top of the Cold Calling tab, refreshed with the existing 2-min poll:

```
🟢 Ioannis — calling · Acquisition - DC Landscaping - List 1 · 47 dials since 9:02 · last dial 1 min ago
⚪ Marcell — last dial 2:41 pm (client: Woodys - Housing)
```

Calling = a dial in the last 5 min (cold_calls or acq_cold_calls). "Since" = start of the current session
(15-min gap rule). Only SDRs who dialed today are listed. If `on_call` is confirmed for Sales Dialer, a small
`sdr-live` edge function (verify_jwt, non-SDR only) returns each agent's `on_call` and the strip polls it
every 30 s while the tab is open; otherwise this part is dropped.

### 5. Acquisition view in the Cold Calling tab

New sub-tab **Acquisition**, shown only when `!isSdr()`. Its own module (`acq-cold-calling.js`), loading
`acq_cold_calls` (same paging as `loadAll`). Period picker: today / this week / last week / month.

- **Leaderboard:** per caller — dials, connects (everything except no_answer, voicemail, bad_number),
  connect rate, gatekeepers, decision-maker conversations, discos, demos, callbacks, active time
  (from section 2).
- **Outcomes:** count and share of every outcome for the period.
- **List feedback:** one row per campaign (= list): dials, unique companies, and the share of bad number,
  gatekeeper, wrong person, each DQ reason, not interested, and warm (callback / disco / demo). This is the
  same data already pushed to the fulfillment DB as `acq_call_outcomes`; the CRM reads `acq_cold_calls`
  directly rather than the fulfillment DB.
- **Time logged:** the section 2 table, acquisition rows, plus the section 3 timeline.

### 6. SDR Scorecard

Time logged in the existing SDR Scorecard (Dashboard → Setter Performance, admin-only) switches from the
gap-based estimate to `sdr_time_daily` (client + acquisition, shown separately), keeping the estimate only
for today until JustCall catches up. Dials/connects/bookings there stay client-only.

## Decided by Aidan

- Acquisition is a section of the Cold Calling tab, hidden from client SDRs.
- Time tracking is for accountability: time actually put in, from the dialer.
- Managers (admins) see all SDR activity and time; Ioannis sees acquisition only for now.
- Real-time beyond the 2-min sync only if JustCall's `on_call` proves it covers Sales Dialer calls.

## Builder's calls (Claude's proposals, correctable)

- Gating by role (`sdr` = client SDR) instead of a per-person "acquisition caller" checkbox — the roles already
  split exactly that way.
- An acquisition caller = anyone with acquisition dials in the period (Aidan included). Only agents with an
  `sdr_seats` row are measured against `target_hours`.
- Active time = in_campaign − paused; hourly sync re-pulling 3 days; 90-day backfill.
- 5-minute "calling now" window; timeline hours 6am–9pm ET.
- The Acquisition view reads the CRM table, not the fulfillment DB.

## Left to the builder

Layout and styling (match the existing Cold Calling sub-tabs), chart choice for the timeline, exact module
split, test coverage for the pure functions (time parsing, aggregation, session/"calling now" rules).

## Open

- `on_call` test during Ioannis's next dialing session (2026-12-03).
