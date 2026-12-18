// node scripts/test-call-review-trends.mjs
import assert from 'node:assert/strict';
import { trendsFor, frequencyTag, bestWorst, byRep, workWeek } from '../js/call-review-trends.js';

const bk = (rep, over = {}) => ({ outcome: 'booked', rep, secs: 200, r: {
  real_booking: true, info: { contact_name: 'yes', email: 'yes', phone: 'yes', work_and_frequency: 'yes', address: 'yes' },
  tie_downs: { day_time_confirmed: 'yes', lead_will_be_there: 'yes', invite_mentioned: 'yes' }, decision_maker: 'yes',
  need: 'real', pressure: 'none', asked_current_provider: 'yes', should_not_have_booked: false, at_convenience: false, score: 8, ...over } });

// A miss shows once, as a miss, with its calls; a clean check shows as going well.
{
  const rows = [bk('Krisha'), bk('Krisha', { tie_downs: { day_time_confirmed: 'yes', lead_will_be_there: 'no', invite_mentioned: 'yes' } }), bk('Marcell')];
  const t = trendsFor('booked', rows);
  const onSite = t.filter(x => x.text.includes('on site'));
  assert.equal(onSite.length, 1);
  assert.equal(onSite[0].kind, 'bad');
  assert.equal(onSite[0].calls.length, 1);
  assert.equal(onSite[0].pool.length, 3);
  assert.equal(onSite[0].tag, 'Often');
  assert.equal(byRep(onSite[0].calls, onSite[0].pool), 'Krisha 1 of 2 · Marcell 0 of 1');
  assert.ok(t.some(x => x.kind === 'good' && x.text === 'Got an email'));
  assert.ok(t.findIndex(x => x.kind === 'good') > t.findIndex(x => x.kind === 'bad'), 'misses come first');
}
// A call marked booked with no meeting is its own trend and stays out of the other booked counts.
{
  const rows = [bk('Marcell', { real_booking: false, info: { phone: 'no' } }), bk('Krisha')];
  const t = trendsFor('booked', rows);
  assert.equal(t[0].text, 'Calls were marked booked when no meeting was actually set');
  assert.equal(t[0].pool.length, 2);
  assert.ok(!t.some(x => x.text === "We didn't get a best phone number"));
}
// The property manager is enough: "unclear" on who the meeting is with is not a miss, only a clear "no" is.
{
  assert.ok(!trendsFor('booked', [bk('K', { decision_maker: 'unclear' })]).some(x => x.text.includes('front desk')));
  assert.ok(trendsFor('booked', [bk('K', { decision_maker: 'no' })]).some(x => x.text.includes('front desk')));
}
// Under contract: the notes trend only counts calls where the lead gave a date; no live person is left out.
{
  const uc = r => ({ outcome: 'under_contract', rep: 'K', r: { live_person: true, asked_when_ends: 'no', gave_up_immediately: true, in_notes: 'no', ...r } });
  const t = trendsFor('under_contract', [uc({}), uc({ end_date_said: 'March', in_notes: 'yes' }), uc({ live_person: false })]);
  assert.equal(t.find(x => x.text.includes('ask when')).pool.length, 2);
  assert.ok(!t.some(x => x.text.includes("didn't write it in notes")));
  assert.equal(t.find(x => x.text === 'Wrote the contract end date in notes').pool.length, 1);
}
// Manager not around: unreviewed calls are ignored, tags follow the rate.
{
  const mn = r => ({ outcome: 'manager_not_around', rep: 'K', r: { live_person: true, confirmed_right_person: 'no', got_name: false, got_callback_time: true, said_reason_for_call: 'yes', notes_useful: true, tried_to_reach_right_person: 'not applicable', ...r } });
  const t = trendsFor('manager_not_around', [mn({}), mn({}), { outcome: 'manager_not_around', rep: 'K', r: null }]);
  assert.equal(t[0].pool.length, 2);
  assert.equal(t[0].tag, 'Most calls');
}
assert.equal(frequencyTag(20, 104), 'Sometimes');
assert.equal(frequencyTag(1, 30), 'A few times');
assert.equal(frequencyTag(2, 5), 'Often');
// Best and worst are booked calls only, whatever the other outcomes scored.
{
  const rows = [bk('K', { score: 6 }), bk('M', { score: 2 }), { outcome: 'under_contract', rep: 'M', r: { score: 9 } }, { outcome: 'under_contract', rep: 'M', r: { score: 1 } }];
  const { best, worst } = bestWorst(rows);
  assert.equal(best.r.score, 6); assert.equal(best.outcome, 'booked');
  assert.equal(worst.r.score, 2); assert.equal(worst.outcome, 'booked');
  assert.deepEqual(bestWorst([rows[2]]), { best: null, worst: null });
  assert.equal(bestWorst([rows[0]]).worst, null);
}
assert.deepEqual(workWeek('2026-12-18').map(d => d.day), ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
assert.equal(workWeek('2026-12-20')[0].day, '2026-12-14'); // Sunday belongs to the week that just ended
assert.equal(workWeek('2026-12-18', 1)[4].day, '2026-12-11');
console.log('call-review-trends: all passed');
