// ═══════════════════════════════════════════════════════════
// HIRING STATS DATA — how the SDR applicant funnel performs, pure
// (Aidan, 2026-12-01). hiring-stats.js draws it.
//
// Reads hiring_candidates (applicants only, never partners) and the 'stage'
// rows of hiring_activities. Nothing here touches deals/activities, so hiring
// never reaches acquisition or client stats. Never reads `gender`.
//
// "Reached" = the furthest step a person is known to have got to, from every
// piece of evidence: their current stage, every stage they were ever moved to
// (history starts 2026-11-06; the first 45 imports have none), and the
// timestamps the emails/Calendly write. Steps are cumulative, so someone
// invited straight from Applied counts as past Shortlist too.
// Cohort = applicants whose applied_at falls in the range.
// Imports nothing browser-side (channelOf is passed in) so
// hiring-stats-data.test.mjs can pin it with node:test.
// ═══════════════════════════════════════════════════════════
import { mondayOf, monthOf, weekLabel, monthLabel } from './funnel-trend-group.js?v=20261204135800';

export const FUNNEL = ['Applied', 'Shortlist', 'Invited', 'Interview Booked', 'Interviewed', 'Ready to Hire', 'Hired'];
const RANK = Object.fromEntries(FUNNEL.map((s, i) => [s, i]));
// Stages off the main line (and names retired 2026-11-24 that old history still
// holds), mapped to the furthest step they prove. Not a Fit proves nothing.
const IMPLIED = {
  Interviewing: RANK.Invited, 'No Response': RANK.Invited,
  'No Show': RANK['Interview Booked'],
  'Final Round': RANK.Interviewed, Backup: RANK.Interviewed,
  'Reached Out': RANK['Ready to Hire'], 'Contract Sent': RANK['Ready to Hire'], Declined: RANK['Ready to Hire'],
};
// Columns the hiring emails and hiring-interview-sync write, and the step each proves.
const FIELD_RANK = [
  ['invite_sent_at', RANK.Invited],
  ['interview_at', RANK['Interview Booked']],
  ['scorecard', RANK.Interviewed],
  ['hold_sent_at', RANK['Ready to Hire']],
  ['reachout_sent_at', RANK['Ready to Hire']],
];
// Where people leave the funnel; counted by current stage.
export const OUTCOMES = ['Not a Fit', 'Backup', 'No Response', 'No Show', 'Declined'];
export const VERDICTS = ['Hire', 'Maybe', 'No'];
// Why people leave (hiring-reasons.js): who is in the stage now, by its reason column.
export const UNRECORDED = 'Unrecorded';
const REASON_COLUMNS = { Declined: 'decline_reason', 'Not a Fit': 'reject_reason' };
export const RANGES = [{ key: '30', label: 'Last 30 days', days: 30 }, { key: '90', label: 'Last 90 days', days: 90 }, { key: 'all', label: 'All time', days: null }];
const DAY_MS = 864e5;

const stageRank = (stage) => RANK[stage] ?? IMPLIED[stage] ?? 0;
const appliedAt = (c) => c.applied_at || c.created_at;
const ymdOf = (t) => new Date(t).toISOString().slice(0, 10); // UTC day

export function furthestRank(c, seenStages = []) {
  const ranks = [stageRank(c.stage), ...seenStages.map(stageRank)];
  FIELD_RANK.forEach(([field, rank]) => { if (c[field]) ranks.push(rank); });
  if (c.no_shows > 0) ranks.push(RANK['Interview Booked']);
  return Math.max(...ranks);
}

/** candidate id → every stage they were moved to. */
export function stagesByCandidate(stageRows) {
  const map = new Map();
  stageRows.forEach((r) => { if (!map.has(r.candidate_id)) map.set(r.candidate_id, []); map.get(r.candidate_id).push(r.body); });
  return map;
}

export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b), mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Days between two timestamp columns, for people who have both (in that order).
function gapDays(people, fromField, toField) {
  const gaps = people.filter((p) => p.c[fromField] && p.c[toField])
    .map((p) => (Date.parse(p.c[toField]) - Date.parse(p.c[fromField])) / DAY_MS)
    .filter((d) => d >= 0);
  return { median: median(gaps), n: gaps.length };
}

function funnelRows(people) {
  return FUNNEL.map((stage, i) => {
    const count = people.filter((p) => p.rank >= i).length;
    const prev = i ? people.filter((p) => p.rank >= i - 1).length : null;
    return { stage, count, stepPct: prev ? count / prev : null };
  });
}

function scoreSummary(people) {
  const cards = people.map((p) => p.c.scorecard).filter(Boolean);
  const overall = cards.map((s) => Number(s.overall)).filter((n) => n > 0);
  const verdicts = Object.fromEntries(VERDICTS.map((v) => [v, cards.filter((s) => s.verdict === v).length]));
  return { scored: cards.length, avgOverall: overall.length ? overall.reduce((a, b) => a + b, 0) / overall.length : null, verdicts };
}

function channelRow(channel, people) {
  const reached = (stage) => people.filter((p) => p.rank >= RANK[stage]).length;
  return { channel, applicants: people.length, invited: reached('Invited'), booked: reached('Interview Booked'), interviewed: reached('Interviewed'), ...scoreSummary(people) };
}

function byChannel(people) {
  const groups = new Map();
  people.forEach((p) => { if (!groups.has(p.channel)) groups.set(p.channel, []); groups.get(p.channel).push(p); });
  return [...groups].map(([ch, ps]) => channelRow(ch, ps)).sort((a, b) => b.applicants - a.applicants);
}

// One bucket per week (≤ 90 days) or month (all time) from the range start to today, empty ones included.
function periods(people, startMs, nowMs, gran) {
  const keyOf = gran === 'week' ? mondayOf : monthOf;
  const labelOf = gran === 'week' ? weekLabel : monthLabel;
  const buckets = new Map();
  for (let t = startMs; t <= nowMs; t += DAY_MS) {
    const key = keyOf(ymdOf(t));
    if (!buckets.has(key)) buckets.set(key, { key, label: labelOf(key), total: 0, byChannel: {} });
  }
  people.forEach((p) => {
    const b = buckets.get(keyOf(ymdOf(p.appliedMs)));
    if (!b) return;
    b.total++;
    b.byChannel[p.channel] = (b.byChannel[p.channel] || 0) + 1;
  });
  return [...buckets.values()];
}

// People in `stage` now, grouped by reason, biggest first; Unrecorded (rows from
// before reasons were tracked, 2026-12-01) always last.
export function reasonBreakdown(people, stage) {
  const here = people.filter((p) => p.c.stage === stage);
  const counts = new Map();
  here.forEach((p) => { const r = p.c[REASON_COLUMNS[stage]] || UNRECORDED; counts.set(r, (counts.get(r) || 0) + 1); });
  const rows = [...counts].map(([reason, count]) => ({ reason, count, share: count / here.length }))
    .sort((a, b) => (a.reason === UNRECORDED) - (b.reason === UNRECORDED) || b.count - a.count);
  return { total: here.length, rows };
}

/**
 * Everything the Stats view shows, for applicants who applied in the range.
 * days = 30 / 90 / null (all time); now = ms; channelOf(c) = the card's channel
 * (hiring-channel.js candidateChannel in the app).
 */
export function computeHiringStats(candidates, stageRows, { days, now, channelOf }) {
  const seen = stagesByCandidate(stageRows);
  const all = candidates.filter((c) => c.kind === 'applicant' && appliedAt(c))
    .map((c) => ({ c, appliedMs: Date.parse(appliedAt(c)), channel: channelOf(c), rank: furthestRank(c, seen.get(c.id)) }));
  const firstMs = Math.min(now, ...all.map((p) => p.appliedMs));
  const startMs = days ? now - days * DAY_MS : firstMs;
  const people = all.filter((p) => p.appliedMs >= startMs && p.appliedMs <= now);
  const funnel = funnelRows(people);
  const at = (stage) => funnel[RANK[stage]].count;
  const gran = days && days <= 90 ? 'week' : 'month';
  return {
    total: people.length,
    funnel,
    bookingRate: at('Invited') ? at('Interview Booked') / at('Invited') : null,
    noShows: { people: people.filter((p) => p.c.no_shows > 0).length, of: at('Interview Booked') },
    appliedToInvited: gapDays(people, 'applied_at', 'invite_sent_at'),
    invitedToInterview: gapDays(people, 'invite_sent_at', 'interview_at'),
    score: scoreSummary(people),
    channels: byChannel(people),
    gran,
    periods: periods(people, Math.max(startMs, firstMs), now, gran), // no empty weeks before the first applicant ever
    outcomes: OUTCOMES.map((stage) => ({ stage, count: people.filter((p) => p.c.stage === stage).length })),
    rejectionEmails: people.filter((p) => p.c.rejection_sent_at).length,
    declineReasons: reasonBreakdown(people, 'Declined'),
    rejectReasons: reasonBreakdown(people, 'Not a Fit'),
  };
}
