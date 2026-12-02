import { test } from 'node:test';
import assert from 'node:assert/strict';
import { furthestRank, computeHiringStats, median, FUNNEL, UNRECORDED } from './hiring-stats-data.js';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const R = Object.fromEntries(FUNNEL.map((s, i) => [s, i]));
const channelOf = (c) => c.channel || 'Other';
const app = (over) => ({ id: over.id || Math.random().toString(36), kind: 'applicant', stage: 'Applied', applied_at: '2026-11-20T10:00:00Z', channel: 'Facebook', ...over });

test('furthestRank takes the furthest of stage, history and timestamps', () => {
  assert.equal(furthestRank(app({ stage: 'Not a Fit' })), R.Applied);
  assert.equal(furthestRank(app({ stage: 'Not a Fit' }), ['Shortlist', 'Interviewed']), R.Interviewed);
  assert.equal(furthestRank(app({ stage: 'Not a Fit', invite_sent_at: '2026-11-21T00:00:00Z' })), R.Invited);
  assert.equal(furthestRank(app({ stage: 'Invited', scorecard: { overall: 3 } })), R.Interviewed);
  assert.equal(furthestRank(app({ stage: 'Declined' })), R['Ready to Hire']);
  assert.equal(furthestRank(app({ stage: 'No Show' })), R['Interview Booked']);
  assert.equal(furthestRank(app({ stage: 'Invited', no_shows: 1 })), R['Interview Booked']);
  assert.equal(furthestRank(app({ stage: 'Not a Fit' }), ['Interviewing']), R.Invited); // retired name
  assert.equal(furthestRank(app({ stage: 'Hired' })), R.Hired);
});

test('median handles odd, even and empty', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
});

test('funnel is cumulative with step %, partners and out-of-range applicants excluded', () => {
  const cands = [
    app({ id: 'a' }),
    app({ id: 'b', stage: 'Not a Fit' }),
    app({ id: 'c', stage: 'Interview Booked', invite_sent_at: '2026-11-22T10:00:00Z', interview_at: '2026-11-25T10:00:00Z' }),
    app({ id: 'd', stage: 'Hired', channel: 'Upwork', invite_sent_at: '2026-11-24T10:00:00Z', interview_at: '2026-11-26T10:00:00Z', scorecard: { overall: 5, verdict: 'Hire' } }),
    app({ id: 'old', applied_at: '2026-09-01T00:00:00Z', stage: 'Hired' }),
    { id: 'p', kind: 'partner', stage: 'In Talks', applied_at: '2026-11-20T00:00:00Z' },
  ];
  const s = computeHiringStats(cands, [{ candidate_id: 'b', body: 'Shortlist' }], { days: 30, now: NOW, channelOf });
  assert.equal(s.total, 4);
  assert.deepEqual(s.funnel.map(f => f.count), [4, 3, 2, 2, 1, 1, 1]);
  assert.equal(s.funnel[0].stepPct, null);
  assert.equal(s.funnel[1].stepPct, 0.75);
  assert.equal(s.bookingRate, 1);
  assert.deepEqual(s.appliedToInvited, { median: 3, n: 2 }); // 2d and 4d
  assert.deepEqual(s.invitedToInterview, { median: 2.5, n: 2 }); // 3d and 2d
  assert.equal(s.score.scored, 1);
  assert.equal(s.score.avgOverall, 5);
  assert.deepEqual(s.score.verdicts, { Hire: 1, Maybe: 0, No: 0 });
  assert.deepEqual(s.channels.map(c => [c.channel, c.applicants, c.interviewed]), [['Facebook', 3, 0], ['Upwork', 1, 1]]);
  assert.equal(s.outcomes.find(o => o.stage === 'Not a Fit').count, 1);
});

test('weekly buckets cover the whole range including empty weeks; all time goes monthly', () => {
  const cands = [app({ applied_at: '2026-11-30T09:00:00Z' }), app({ applied_at: '2026-11-24T09:00:00Z' }), app({ applied_at: '2026-10-05T09:00:00Z' })];
  const s = computeHiringStats(cands, [], { days: 30, now: NOW, channelOf });
  assert.equal(s.gran, 'week');
  assert.equal(s.periods.reduce((n, p) => n + p.total, 0), 2);
  assert.ok(s.periods.some(p => p.total === 0));
  assert.equal(s.periods.at(-1).key, '2026-11-30');
  const q90 = computeHiringStats(cands, [], { days: 90, now: NOW, channelOf });
  assert.equal(q90.periods[0].key, '2026-10-05'); // starts at the first applicant, not 90 days back
  const all = computeHiringStats(cands, [], { days: null, now: NOW, channelOf });
  assert.equal(all.gran, 'month');
  assert.deepEqual(all.periods.map(p => [p.key, p.total]), [['2026-10', 1], ['2026-11', 2], ['2026-12', 0]]);
});

test('reason breakdowns: current stage only, range-bound, Unrecorded last', () => {
  const cands = [
    app({ stage: 'Not a Fit', reject_reason: 'English / communication' }),
    app({ stage: 'Not a Fit', reject_reason: 'English / communication' }),
    app({ stage: 'Not a Fit' }),
    app({ stage: 'Not a Fit', reject_reason: 'Other' }),
    app({ stage: 'Shortlist', reject_reason: 'Other' }), // revived: not counted
    app({ stage: 'Declined', decline_reason: 'Found another job' }),
    app({ stage: 'Declined', decline_reason: 'Found another job', applied_at: '2026-09-01T00:00:00Z' }), // out of range
  ];
  const s = computeHiringStats(cands, [], { days: 30, now: NOW, channelOf });
  assert.deepEqual(s.rejectReasons.rows.map(r => [r.reason, r.count]), [['English / communication', 2], ['Other', 1], [UNRECORDED, 1]]);
  assert.equal(s.rejectReasons.total, 4);
  assert.equal(s.rejectReasons.rows[0].share, 0.5);
  assert.deepEqual(s.declineReasons, { total: 1, rows: [{ reason: 'Found another job', count: 1, share: 1 }] });
});
