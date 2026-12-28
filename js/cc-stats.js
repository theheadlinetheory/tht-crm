// ═══════════════════════════════════════════════════════════
// CC STATS — the Cold Calling tab's numbers, from server-side counts instead of the raw call log
// ═══════════════════════════════════════════════════════════
// Import-free so node can test it (scripts/test-cc-stats.mjs).
//
// The tab used to hold every dial of the last year and count rows. It now holds:
//   core   — dials and connections per day, rep and client       (rpc cc_core_cube; { call_date, agent_email, client_name, n, k })
//   meets  — the rows that carry a meeting: the booked dial on a Lead Tracker deal, or a stand-in when no dial fits
//            (the same objects linkMeetings always produced, so every meeting rule is unchanged)
//   seg    — dials per industry, property type, client and outcome over a range   (rpc cc_segment_cube)
// A "selection" is { core, meets } (or { seg, meets }) already cut down to one rep, client or industry.
// Every function here returns exactly what the old row-counting code returned for the same dials.

export const NO_CONNECTION = new Set(['no_answer', 'voicemail', 'bad_number', 'desk_dq']);

// A dial's industry as the fulfillment dashboard names it; a phone in no fulfillment list falls back to the
// JustCall list's own segment name.
export const industryOf = r => r.fulfillment_industry || r.industry || 'Unclassified';
// r._mtgDay is set on the one row that carries each Lead Tracker meeting.
export const isMeeting = r => r._mtgDay != null;
export const meetingDate = r => r._mtgDay;

// A Lead Tracker row's day: date_added ('M/D/YY' text), else the day the row was created.
export const trackerDay = r => {
  const p = String(r.date_added || '').trim().split('/');
  if (p.length === 3 && p.every(x => /^\d+$/.test(x))) return `${+p[2] < 100 ? 2000 + +p[2] : +p[2]}-${p[0].padStart(2, '0')}-${p[1].padStart(2, '0')}`;
  return String(r.created_at || '').slice(0, 10);
};

// ─── Server rows → the field names the tab already filters on ───
export const coreRow = r => ({ call_date: r.d, agent_email: r.e, client_name: r.c, n: Number(r.n) || 0, k: Number(r.k) || 0 });
// `industry` already holds the industry key and `property_type` the property key, so industryOf(row) and
// row.property_type answer as they did on a dial.
export const segRow = r => ({ industry: r.i, property_type: r.p, client_name: r.c, outcome: r.o, n: Number(r.n) || 0, f: Number(r.f) || 0 });

/**
 * Land a cc_core_cube answer on the rows we hold. A full answer replaces everything; a "changed since" answer
 * replaces only the days it names (a day with no rows left simply disappears). Returns a new array.
 */
export function applyCore(have, resp) {
  const rows = ((resp && resp.rows) || []).map(coreRow);
  if (!resp || resp.full || !Array.isArray(resp.days)) return rows;
  const days = new Set(resp.days);
  return (have || []).filter(r => !days.has(r.call_date)).concat(rows);
}

/**
 * The rows that carry a meeting, from the tracker rows and the dials on their deals.
 * linkMeetings is js/cc-meetings.js (passed in so this file stays import-free).
 * Returns { meets, live }: meets = marked dials in call order, then the stand-ins; live = one entry per meeting.
 */
export function buildMeetings({ tracker, calls, emailForSetter, linkMeetings }) {
  const linked = linkMeetings({ tracker: (tracker || []).map(r => ({ ...r, day: trackerDay(r) })), calls: calls || [], emailForSetter });
  // The mark goes on the dial row itself, as it always did: a change made on screen (Showed / No-show, Remove) then
  // survives being linked again from the same rows.
  const meets = [];
  for (const r of calls || []) {
    r._mtgDay = linked.marks.get(r.call_id) || null;
    if (r._mtgDay) meets.push(r);
  }
  return { meets: meets.concat(linked.extras), live: linked.live };
}

/** Dials made and meetings booked between from and to (inclusive dates; no dates = everything in the selection). */
export function tally(sel, from = '', to = '9999-12-31') {
  let dials = 0, connections = 0;
  for (const r of sel.core || []) {
    if (r.call_date >= from && r.call_date <= to) { dials += r.n; connections += r.k; }
  }
  const booked = (sel.meets || []).filter(r => isMeeting(r) && meetingDate(r) >= from && meetingDate(r) <= to);
  const showed = booked.filter(r => r.show_status === 'showed').length;
  const noShow = booked.filter(r => r.show_status === 'no_show').length;
  return {
    dials, connections, booked: booked.length,
    connectRate: dials ? Math.round(100 * connections / dials) : null,
    showRate: showed + noShow ? Math.round(100 * showed / (showed + noShow)) : null,
    showed, noShow,
  };
}

/** The same numbers for a { seg, meets } selection: the range was applied when the segment counts were read. */
export function segTally(sel) {
  let dials = 0, connections = 0;
  for (const r of sel.seg || []) { dials += r.n; if (!NO_CONNECTION.has(r.outcome)) connections += r.n; }
  const booked = (sel.meets || []).filter(isMeeting);
  const showed = booked.filter(r => r.show_status === 'showed').length;
  const noShow = booked.filter(r => r.show_status === 'no_show').length;
  return {
    dials, connections, booked: booked.length,
    connectRate: dials ? Math.round(100 * connections / dials) : null,
    showRate: showed + noShow ? Math.round(100 * showed / (showed + noShow)) : null,
    showed, noShow,
  };
}

/** How many rows the old call log held for this selection: every dial, plus each stand-in meeting row. */
export const rowCount = sel => (sel.core || sel.seg || []).reduce((s, r) => s + r.n, 0) + (sel.meets || []).filter(r => r._tracker).length;

// ─── Industries: which segment books meetings, ranked from the dials ───
// Ranked on the cautious end of meetings per 100 dials (the 95% Wilson lower bound), so 1 booking in 3 dials can't
// outrank 6 in 380. Ties (every segment at 0 booked) break on under-contract calls (future pipeline), then on the
// share of dials that reached a person, then on the lowest desk-DQ rate (how well the list fits). Segments with
// fewer than MIN_DIALS dials are listed after the rest: too early to rank against them.
export function wilsonLow(k, n, z = 1.96) {
  if (!n) return 0;
  const p = k / n, z2 = z * z;
  return Math.max(0, (p + z2 / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / (1 + z2 / n));
}
export const MIN_DIALS = 50; // below this a segment is shown but flagged as too early to judge

/**
 * One row per segment. sel = { seg, meets }; keyOf names a row's segment (works on a seg row and on a meeting row).
 * Segments and each segment's clients come out in the order their first dial was made, as when rows were counted.
 */
export function segmentRows(sel, keyOf) {
  const groups = new Map();
  const group = k => { if (!groups.has(k)) groups.set(k, { seg: [], meets: [] }); return groups.get(k); };
  for (const r of [...(sel.seg || [])].sort((a, b) => a.f - b.f)) group(keyOf(r) || 'Unclassified').seg.push(r);
  for (const r of sel.meets || []) group(keyOf(r) || 'Unclassified').meets.push(r);
  return [...groups.entries()].map(([name, g]) => {
    const t = segTally(g);
    const n = (o) => g.seg.reduce((s, r) => s + (r.outcome === o ? r.n : 0), 0);
    return {
      name, dials: t.dials, connections: t.connections, booked: t.booked,
      underContract: n('under_contract'), notInterested: n('not_interested'), deskDq: n('desk_dq'), badNumber: n('bad_number'),
      clients: [...new Set([...g.seg, ...g.meets.filter(r => r._tracker)].map(r => r.client_name).filter(Boolean))],
      per100: t.dials ? 100 * t.booked / t.dials : 0,
      low: 100 * wilsonLow(t.booked, t.dials),
      connectRate: t.dials ? t.connections / t.dials : 0,
      dqRate: t.dials ? n('desk_dq') / t.dials : 0,
    };
  }).sort((a, b) => ((a.dials < MIN_DIALS) - (b.dials < MIN_DIALS)) || (b.low - a.low) || (b.underContract / (b.dials || 1) - a.underContract / (a.dials || 1)) ||
    (b.connectRate - a.connectRate) || (a.dqRate - b.dqRate) || (b.dials - a.dials));
}

/**
 * Dials, connections and meetings per hour of day, ready for cc-dial-hours hourTableFromCounts.
 *   rows   cc_hour_table rows ({ e, hp, he, n, k }) for the range
 *   meets  the meeting-carrying dials inside the range, each with its hour read on both clocks ({ email, hp, he })
 *   clock  'eastern' or 'prospect'; rep = '' or one login
 */
export function hourCounts({ rows, meets, clock, rep }) {
  const by = new Map();
  const at = h => { if (!by.has(h)) by.set(h, { hour: h, dials: 0, connects: 0, meetings: 0 }); return by.get(h); };
  for (const r of rows || []) {
    if (rep && r.e !== rep) continue;
    const c = at(clock === 'eastern' ? r.he : r.hp);
    c.dials += Number(r.n) || 0; c.connects += Number(r.k) || 0;
  }
  for (const m of meets || []) {
    if (rep && m.email !== rep) continue;
    at(clock === 'eastern' ? m.he : m.hp).meetings++;
  }
  return [...by.values()];
}
