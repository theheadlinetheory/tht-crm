#!/usr/bin/env node
// Old way vs new way, on a real data set: every number the Cold Calling tab shows.
//
//   OLD  the tab downloaded every dial of the last 365 days and counted rows (the functions below are the old code,
//        copied as it was before the change).
//   NEW  the tab asks the database for counts (cc_core_cube, cc_meta, cc_meeting_inputs, cc_segment_cube,
//        cc_hour_table, cc_day_dials, cc_cap_counts, cc_client_week_meetings) and adds them up with js/cc-stats.js.
//
// The data is exported from a database copy by a script outside this repo (it holds real leads and is never
// committed). Two steps:
//   node scripts/equivalence-cc-stats.mjs plan  <dir> <today YYYY-MM-DD>   → writes the ranges/days/weeks to export
//   node scripts/equivalence-cc-stats.mjs check <dir>                      → compares; exit code 1 on any difference
// Output is counts only: no names, emails or numbers of leads are printed.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { linkMeetings } from '../js/cc-meetings.js';
import { boardPeriods } from '../js/cc-leaderboard.js';
import { hourTable, hourTableFromCounts, ianaOf, EASTERN, hourIn, periodRange, mondayOf } from '../js/cc-dial-hours.js';
import * as S from '../js/cc-stats.js';

const [mode, dir, todayArg] = process.argv.slice(2);
if (!['plan', 'check'].includes(mode) || !dir) { console.error('usage: equivalence-cc-stats.mjs plan <dir> <today> | check <dir>'); process.exit(2); }

// ─── dates, as the tab computes them ───
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const weekStart = (dateStr) => { const d = new Date(dateStr + 'T12:00:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.toISOString().slice(0, 10); };
const CORE_WEEKS = 13;
const anchorsFor = (today) => [today, addDays(today, -6), addDays(today, -23), addDays(today, -40)]; // "today" on four different days

if (mode === 'plan') {
  const today = todayArg;
  const since = (() => { const d = new Date(today + 'T18:00:00Z'); d.setUTCDate(d.getUTCDate() - 365); return d.toISOString().slice(0, 10); })();
  const ranges = new Set(), days = new Set(), weeks = new Set();
  for (const t of anchorsFor(today)) {
    const wk = weekStart(t);
    weeks.add(wk);
    ranges.add(`cc_core_cube ${addDays(wk, -7 * CORE_WEEKS)} -`);
    for (const from of [since, wk, addDays(t, -7), addDays(t, -30), addDays(t, -90)]) ranges.add(`cc_segment_cube ${from > since ? from : since} -`);
    for (const p of ['day', 'week', '30', '90', 'all']) { const r = periodRange(p, t); ranges.add(`cc_hour_table ${r.from && r.from > since ? r.from : since} ${r.to}`); }
    days.add(t); days.add(addDays(t, -1)); days.add(addDays(t, -3));
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ranges.txt'), [...ranges].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'days.txt'), [...days].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'weeks.txt'), [...weeks].join('\n') + '\n');
  console.log(`plan written: ${ranges.size} ranges, ${days.size} days, ${weeks.size} weeks`);
  process.exit(0);
}

const load = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const params = load('params.json');
const rawCalls = load('raw_calls.json'), rawTracker = load('raw_tracker.json'), users = load('users.json'), clients = load('clients.json');
const meta = load('meta.json'), meetingInputs = load('meeting_inputs.json'), capCounts = load('cap_counts.json');
const SINCE = params.since;

// ═══ OLD CODE (cold-calling-tab.js before the change), verbatim ═══
const NO_CONNECTION = new Set(['no_answer', 'voicemail', 'bad_number', 'desk_dq']);
const isMeeting = r => r._mtgDay != null;
const meetingDate = r => r._mtgDay;
const trackerDay = r => {
  const p = String(r.date_added || '').trim().split('/');
  if (p.length === 3 && p.every(x => /^\d+$/.test(x))) return `${+p[2] < 100 ? 2000 + +p[2] : +p[2]}-${p[0].padStart(2, '0')}-${p[1].padStart(2, '0')}`;
  return String(r.created_at || '').slice(0, 10);
};
const industryOf = r => r.fulfillment_industry || r.industry || 'Unclassified';
function oldTally(all, from = '', to = '9999-12-31') {
  const rows = all.filter(r => r.call_date >= from && r.call_date <= to);
  const dials = rows.length;
  const connections = rows.filter(r => !NO_CONNECTION.has(r.outcome)).length;
  const booked = all.filter(r => isMeeting(r) && meetingDate(r) >= from && meetingDate(r) <= to);
  const showed = booked.filter(r => r.show_status === 'showed').length;
  const noShow = booked.filter(r => r.show_status === 'no_show').length;
  return {
    dials, connections, booked: booked.length,
    connectRate: dials ? Math.round(100 * connections / dials) : null,
    showRate: showed + noShow ? Math.round(100 * showed / (showed + noShow)) : null,
    showed, noShow,
  };
}
function wilsonLow(k, n, z = 1.96) {
  if (!n) return 0;
  const p = k / n, z2 = z * z;
  return Math.max(0, (p + z2 / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / (1 + z2 / n));
}
const MIN_DIALS = 50;
function oldSegmentRows(rows, keyOf) {
  const groups = new Map();
  for (const r of rows) {
    const k = keyOf(r) || 'Unclassified';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return [...groups.entries()].map(([name, rs]) => {
    const t = oldTally(rs);
    const n = (o) => rs.filter(r => r.outcome === o).length;
    return {
      name, dials: t.dials, connections: t.connections, booked: t.booked,
      underContract: n('under_contract'), notInterested: n('not_interested'), deskDq: n('desk_dq'), badNumber: n('bad_number'),
      clients: [...new Set(rs.map(r => r.client_name).filter(Boolean))],
      per100: t.dials ? 100 * t.booked / t.dials : 0,
      low: 100 * wilsonLow(t.booked, t.dials),
      connectRate: t.dials ? t.connections / t.dials : 0,
      dqRate: t.dials ? n('desk_dq') / t.dials : 0,
    };
  }).sort((a, b) => ((a.dials < MIN_DIALS) - (b.dials < MIN_DIALS)) || (b.low - a.low) || (b.underContract / (b.dials || 1) - a.underContract / (a.dials || 1)) ||
    (b.connectRate - a.connectRate) || (a.dqRate - b.dqRate) || (b.dials - a.dials));
}
const NOT_A_DIALER = new Set(['leads@theheadlinetheory.com']);
const { setterForEmail } = await import('../js/sdr-money.js');
const TZ_FOLD = { EST: 'Eastern', EDT: 'Eastern', ET: 'Eastern', EASTERN: 'Eastern', CST: 'Central', CDT: 'Central', CT: 'Central', CENTRAL: 'Central',
  MST: 'Mountain', MDT: 'Mountain', MT: 'Mountain', MOUNTAIN: 'Mountain', PST: 'Pacific', PDT: 'Pacific', PT: 'Pacific', PACIFIC: 'Pacific' };
const NO_TZ = 'No time zone set';
const zoneOf = c => { const raw = String((c && c.time_zone) ?? '').trim(); if (!raw) return NO_TZ; return TZ_FOLD[raw.toUpperCase()] || raw.toUpperCase(); };

// ── OLD: load (loadAll before the change)
const assignable = users.map(u => ({ ...u }));
const old = (() => {
  const rows = rawCalls.map(r => ({ ...r }));
  const logins = [...new Set([...assignable.map(u => (u.email || '').toLowerCase()), ...rows.map(r => r.agent_email)])].filter(e => e && !NOT_A_DIALER.has(e));
  const linked = linkMeetings({ tracker: rawTracker.map(r => ({ ...r, day: trackerDay(r) })), calls: rows, emailForSetter: s => logins.find(e => setterForEmail(e) === s) || '' });
  for (const r of rows) r._mtgDay = linked.marks.get(r.call_id) || null;
  return { calls: rows.concat(linked.extras), ltMeetings: linked.live };
})();

// ── NEW: load (loadAll after the change)
const neu = (() => {
  const agents = [...meta.agents].sort((a, b) => a.f - b.f);
  const coreYear = S.applyCore([], load('core_year.json'));
  const logins = [...new Set([...assignable.map(u => (u.email || '').toLowerCase()), ...agents.map(a => a.e), ...coreYear.map(r => r.agent_email)])].filter(e => e && !NOT_A_DIALER.has(e));
  const linked = S.buildMeetings({ tracker: meetingInputs.tracker, calls: meetingInputs.calls, linkMeetings, emailForSetter: s => logins.find(e => setterForEmail(e) === s) || '' });
  return { meta: { ...meta, agents }, meets: linked.meets, ltMeetings: linked.live };
})();

let checks = 0, failures = 0;
const same = (label, a, b) => {
  checks++;
  try { assert.deepStrictEqual(a, b); }
  catch (e) {
    failures++;
    // Where they differ, never what they hold (the rows are real leads).
    const at = Array.isArray(a) && Array.isArray(b) ? ` (lengths ${a.length} / ${b.length}, first difference at index ${a.findIndex((x, i) => JSON.stringify(x) !== JSON.stringify(b[i]))})` : '';
    if (failures <= 15) console.error(`  DIFF  ${label}${at}`);
  }
};
const sortKey = (rows, f) => [...rows].map(f).sort();

// ── 1. Meetings: the same meetings, on the same rows, for the same rep, client and day
same('live meetings', sortKey(old.ltMeetings, m => JSON.stringify([m.client, m.day, m.email, m.deal_id])), sortKey(neu.ltMeetings, m => JSON.stringify([m.client, m.day, m.email, m.deal_id])));
const meetKey = r => JSON.stringify([String(r.call_id), r._mtgDay, r.agent_email, r.client_name, r.show_status || null, r.deal_id || null, r.call_date || null, industryOf(r), r.property_type || null, r.contact_name || null, r.campaign_name || null]);
const oldMeets = old.calls.filter(isMeeting);
// Marked dials: same rows in the same order (by call). Stand-ins: the same set — the old read of the tracker had
// no ORDER BY, so their order was whatever the database returned; the new read orders them by creation.
same('meeting rows: marked dials', oldMeets.filter(r => !r._tracker).map(meetKey), neu.meets.filter(r => !r._tracker).map(meetKey));
same('meeting rows: stand-ins', oldMeets.filter(r => r._tracker).map(meetKey).sort(), neu.meets.filter(r => r._tracker).map(meetKey).sort());
same('meeting rows: stand-ins come last', oldMeets.findIndex(r => r._tracker) === oldMeets.filter(r => !r._tracker).length, neu.meets.findIndex(r => r._tracker) === neu.meets.filter(r => !r._tracker).length);

// ── 2. Year-wide lists
const oldCallers = new Set(); for (const r of old.calls) if (r.agent_email) oldCallers.add(r.agent_email.toLowerCase());
const newCallers = new Set(); for (const a of neu.meta.agents) newCallers.add(a.e.toLowerCase()); for (const r of neu.meets) if (r.agent_email) newCallers.add(r.agent_email.toLowerCase());
same('callers', [...oldCallers].sort(), [...newCallers].sort());
for (const email of oldCallers) {
  const any = old.calls.find(r => r.agent_email === email);
  const a = neu.meta.agents.find(x => x.e === email);
  const anyNew = a ? { agent_name: a.name } : neu.meets.find(r => r.agent_email === email);
  same('rep name fallback', (any && any.agent_name) || email || 'Unknown', (anyNew && anyNew.agent_name) || email || 'Unknown');
  same('has rows', old.calls.some(r => r.agent_email === email), neu.meta.agents.some(x => x.e === email) || neu.meets.some(r => r.agent_email === email));
}
same('total rows', old.calls.length, Number(neu.meta.total) + neu.meets.filter(r => r._tracker).length);
same('last dial', new Date(old.calls.map(r => r.called_at || '').sort().pop()).getTime(), new Date(neu.meta.last_called_at).getTime());
same('first dial day', old.calls.filter(r => r.called_at).reduce((m, c) => (c.call_date < m ? c.call_date : m), '9999-12-31'), neu.meta.first_day || '9999-12-31');
same('client names', [...new Set(old.calls.map(r => r.client_name).filter(Boolean))].sort(), [...new Set([...neu.meta.clients.map(c => c.c), ...neu.meets.map(r => r.client_name)].filter(Boolean))].sort());
same('list names', [...new Set(old.calls.map(r => r.campaign_name).filter(Boolean))].sort(), [...new Set([...neu.meta.campaigns, ...neu.meets.map(r => r.campaign_name)].filter(Boolean))].sort());
same('industries', [...new Set(old.calls.map(industryOf))].filter(i => i !== 'Unclassified').sort(), [...new Set([...neu.meta.industries, ...neu.meets.map(industryOf)])].filter(i => i !== 'Unclassified').sort());
same('dialed (with a time)', [...new Set(old.calls.filter(r => r.called_at).map(r => (r.agent_email || '').toLowerCase()))].sort(), neu.meta.agents.filter(a => Number(a.nt) > 0).map(a => a.e.toLowerCase()).sort());

const allClients = [...new Set(old.calls.map(r => r.client_name).filter(Boolean))];
const zone = new Map(clients.map(c => [c.name, zoneOf(c)]));
const segCache = new Map();
const seg = (from) => { const f = from && from > SINCE ? from : SINCE; if (!segCache.has(f)) segCache.set(f, (load(`cc_segment_cube_${f}_-.json`).rows || []).map(S.segRow)); return segCache.get(f); };

for (const today of anchorsFor(params.today)) {
  const wk = weekStart(today), month = today.slice(0, 8) + '01', last30 = addDays(today, -29);
  const core = S.applyCore([], load(`cc_core_cube_${addDays(wk, -7 * CORE_WEEKS)}_-.json`));
  const pick = pred => ({ core: core.filter(pred), meets: neu.meets.filter(pred) });
  // every period any screen asks for: today, the leaderboard's four, last 30 days, each of the last 12 weeks, each day in them
  const periods = [[today, today], [wk, '9999-12-31'], [last30, '9999-12-31'], ...boardPeriods(today).map(p => [p.from, p.to])];
  for (let i = 0; i < 12; i++) { const f = addDays(wk, -7 * i); periods.push([f, addDays(f, 6)]); for (let k = 0; k < 7; k++) periods.push([addDays(f, k), addDays(f, k)]); }
  periods.push([addDays(wk, -77), addDays(wk, 6)]);

  // ── 3. Per rep (Call Queue numbers, Reps table, $ per dial, leaderboard, trend)
  for (const email of oldCallers) {
    const mineOld = old.calls.filter(r => r.agent_email === email), mineNew = pick(r => r.agent_email === email);
    for (const [f, t] of periods) same(`rep tally ${f}..${t}`, oldTally(mineOld, f, t), S.tally(mineNew, f, t));
    const o = oldTally(mineOld), n = S.tally(mineNew); // "last 365 days" show rate: meetings only
    same('rep all-time show rate', [o.booked, o.showed, o.noShow, o.showRate], [n.booked, n.showed, n.noShow, n.showRate]);
    const since = boardPeriods(today).map(p => p.from).sort()[0];
    same('rep active', mineOld.some(r => r.call_date >= since), mineNew.core.some(r => r.call_date >= since));
    // trend filtered to one client
    for (const c of allClients) {
      const po = mineOld.filter(r => r.client_name === c), pn = { core: mineNew.core.filter(r => r.client_name === c), meets: mineNew.meets.filter(r => r.client_name === c) };
      for (const [f, t] of periods.slice(0, 8)) same('rep × client tally', oldTally(po, f, t), S.tally(pn, f, t));
    }
  }
  // team totals and "who dialed"
  for (const [f, t] of periods) same('team tally', oldTally(old.calls, f, t), S.tally({ core, meets: neu.meets }, f, t));
  same('reps this week', [...new Set(old.calls.filter(r => r.call_date >= wk || r.call_date === today).map(r => r.agent_email).filter(Boolean))].sort(), [...new Set(core.filter(r => r.call_date >= wk || r.call_date === today).map(r => r.agent_email).filter(Boolean))].sort());
  same('reps last 30', [...new Set(old.calls.filter(r => r.call_date >= last30).map(r => r.agent_email).filter(Boolean))].sort(), [...new Set(core.filter(r => r.call_date >= last30).map(r => r.agent_email).filter(Boolean))].sort());
  for (let i = 0; i < 84; i++) { const d = addDays(wk, 6 - i); same('any dial on day', old.calls.some(r => r.call_date === d), core.some(r => r.call_date === d)); }

  // ── 4. Per client (Manager table, weekly cap, month, meetings per week, client pop-up)
  const year = seg('');
  for (const c of allClients) {
    const mineOld = old.calls.filter(r => r.client_name === c), mineNew = pick(r => r.client_name === c);
    same('client week tally', oldTally(mineOld, wk), S.tally(mineNew, wk));
    same('client dials this week', old.calls.filter(r => r.call_date >= wk && r.call_date <= '9999-12-31' && r.client_name === c).length, core.filter(r => r.call_date >= wk && r.client_name === c).reduce((s, r) => s + r.n, 0));
    const yearSel = { seg: year.filter(x => x.client_name === c), meets: mineNew.meets };
    same('client all-time', oldTally(mineOld), S.segTally(yearSel));
    same('client industries', oldSegmentRows(mineOld, industryOf), S.segmentRows(yearSel, industryOf));
    const tm = (lt, from) => lt.filter(r => r.client === c && r.day >= from).length;
    same('client meetings this week', tm(old.ltMeetings, wk), tm(neu.ltMeetings, wk));
    same('client meetings this month', tm(old.ltMeetings, month), tm(neu.ltMeetings, month));
    const sql = (from) => (capCounts.rows || []).filter(r => r.c === c && r.d >= from).reduce((s, r) => s + Number(r.n), 0);
    same('weekly cap, counted by the database', tm(old.ltMeetings, wk), sql(wk));
    same('month, counted by the database', tm(old.ltMeetings, month), sql(month));
    for (let i = 0; i < 8; i++) { const f = addDays(wk, -7 * i), t = addDays(f, 6); const cnt = lt => lt.filter(r => r.client === c && r.day >= f && r.day <= t).length; same('client meetings per week', cnt(old.ltMeetings), cnt(neu.ltMeetings)); }
  }

  // ── 5. Dispositions this week (client × outcome)
  const weekOld = old.calls.filter(r => r.call_date >= wk && r.call_date <= '9999-12-31'), weekNew = seg(wk);
  const outcomes = ['booked', 'under_contract', 'follow_up', 'not_interested', 'manager_not_around', 'picked_up', 'no_answer', 'voicemail', 'bad_number', 'desk_dq'];
  for (const c of [...allClients, null]) {
    const ro = c ? weekOld.filter(x => x.client_name === c) : weekOld, rn = c ? weekNew.filter(x => x.client_name === c) : weekNew;
    same('dispositions dials', ro.length, rn.reduce((s, r) => s + r.n, 0));
    for (const o of outcomes) same('dispositions outcome', ro.filter(r => r.outcome === o).length, rn.filter(r => r.outcome === o).reduce((s, r) => s + r.n, 0));
  }

  // ── 6. Industries (ranking tables, verdict table) for every day filter × client filter
  for (const days of [0, 7, 30, 90]) {
    const since = days ? addDays(today, -days) : '';
    for (const client of ['', ...allClients]) {
      const ro = old.calls.filter(r => (!since || r.call_date >= since) && (!client || r.client_name === client));
      const inClient = r => !client || r.client_name === client;
      const rn = { seg: seg(since).filter(inClient), meets: neu.meets.filter(r => (!since || r.call_date >= since) && inClient(r)) };
      same('industries: dials label', ro.length, S.rowCount(rn));
      same('industries: by industry', oldSegmentRows(ro, industryOf), S.segmentRows(rn, industryOf));
      same('industries: by property type', oldSegmentRows(ro, r => r.property_type), S.segmentRows(rn, r => r.property_type));
    }
  }
  same('verdict: total', oldTally(old.calls), S.segTally({ seg: year, meets: neu.meets }));
  for (const s of oldSegmentRows(old.calls, industryOf)) {
    const ro = old.calls.filter(r => industryOf(r) === s.name), meets = neu.meets.filter(r => industryOf(r) === s.name);
    same('verdict: industry this week', oldTally(ro, wk), S.segTally({ seg: weekNew.filter(r => industryOf(r) === s.name), meets: meets.filter(r => meetingDate(r) >= wk) }));
    same('verdict: industry all', oldTally(ro), S.segTally({ seg: year.filter(r => industryOf(r) === s.name), meets }));
  }

  // ── 7. Meetings booked by hour of day: every period × clock × rep
  const dialRows = old.calls.filter(r => r.called_at).map(r => ({ email: (r.agent_email || '').toLowerCase(), calledAt: r.called_at, day: r.call_date, connected: !NO_CONNECTION.has(r.outcome), meeting: isMeeting(r), zone: zone.get(r.client_name) || '' }));
  for (const p of ['day', 'week', '30', '90', 'all']) {
    const range = periodRange(p, today);
    const from = range.from && range.from > SINCE ? range.from : SINCE;
    const hourRows = load(`cc_hour_table_${from}_${range.to}.json`).rows || [];
    const meets = neu.meets.filter(r => !r._tracker && r.called_at && r.call_date >= range.from && r.call_date <= range.to)
      .map(r => ({ email: (r.agent_email || '').toLowerCase(), hp: hourIn(r.called_at, ianaOf(zone.get(r.client_name) || '')), he: hourIn(r.called_at, EASTERN) }));
    for (const clock of ['prospect', 'eastern']) for (const rep of ['', ...oldCallers]) {
      const rows = dialRows.filter(c => c.day >= range.from && c.day <= range.to && (!rep || c.email === rep))
        .map(c => ({ calledAt: c.calledAt, connected: c.connected, meeting: c.meeting, tz: clock === 'eastern' ? EASTERN : ianaOf(c.zone) }));
      const counts = S.hourCounts({ rows: hourRows, meets, clock, rep });
      same('hours: has dials', rows.length > 0, counts.some(c => c.dials));
      if (rows.length) same(`hours ${p} ${clock}`, hourTable(rows), hourTableFromCounts(counts));
    }
  }

  // ── 8. One day's dials for the bars
  for (const day of [today, addDays(today, -1), addDays(today, -3)]) {
    const dd = load(`cc_day_dials_${day}.json`);
    const monday = mondayOf(day), sunday = addDays(monday, 6);
    const byOld = new Map(); const row = (m, e) => { if (!m.has(e)) m.set(e, []); return m.get(e); };
    for (const c of dialRows) { if (!c.email || c.day < monday || c.day > sunday) continue; const mine = row(byOld, c.email); if (c.day === day) mine.push(c.calledAt); }
    const byNew = new Map();
    for (const e of dd.week_emails) if (e) row(byNew, e);
    for (const c of dd.calls) if (c.e) row(byNew, c.e).push(c.t);
    same('day bars: reps', [...byOld.keys()].sort(), [...byNew.keys()].sort());
    for (const [e, list] of byOld) same('day bars: dials', list.map(t => Date.parse(t)), (byNew.get(e) || []).map(t => Date.parse(t)));
  }
}

// ── 9. The count re-read before a last slot is booked
const trackerDayOf = trackerDay;
for (const w of load('old_week_check.json')) {
  for (const c of allClients) {
    const oldN = (w.rows || []).filter(r => r.client_name === c).filter(r => trackerDayOf(r) >= w.week && String(r.callback_status ?? '').toLowerCase() !== 'called back').length;
    const row = load('client_week.json').find(x => x.client === c && x.week === w.week);
    same('pre-booking count', oldN, row ? Number(row.n) : 0);
  }
}

console.log(`${checks} comparisons, ${failures} differences  (${old.calls.length} rows the old way: ${rawCalls.length} dials + ${old.calls.length - rawCalls.length} stand-ins; ${oldMeets.length} meetings; ${oldCallers.size} reps; ${allClients.length} clients)`);
process.exit(failures ? 1 : 0);
