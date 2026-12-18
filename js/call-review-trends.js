// Call Reviews math (Lars, 2026-12-18). Import-free so node can test it: scripts/test-call-review-trends.mjs.
// A row is one reviewed call: { id, outcome, email, rep, secs, r } where r is the review Claude wrote for it
// (shape per outcome: tht-crm-backend supabase/functions/cold-call-review/prompts.ts).
// A trend is one thing a good call of that outcome needs: how many calls it applies to (pool), how many missed
// it, how many did it, and the sentence for each. The screen leads with these, not with a list of calls.

const yes = v => v === 'yes' || v === true;
const no = v => v === 'no' || v === false;
const real = c => c.r.real_booking !== false;
const live = c => c.r.live_person !== false;

export const TRENDS = {
  booked: [
    { pool: () => true, miss: c => !real(c), ok: real, bad: 'Calls were marked booked when no meeting was actually set', good: 'Every booked call had a real meeting set' },
    { pool: real, miss: c => no(c.r.tie_downs?.lead_will_be_there), ok: c => yes(c.r.tie_downs?.lead_will_be_there), bad: "We didn't confirm the lead would be there on site", good: 'Confirmed the lead would be there on site' },
    { pool: real, miss: c => no(c.r.tie_downs?.day_time_confirmed), ok: c => yes(c.r.tie_downs?.day_time_confirmed), bad: "We didn't confirm the day and time back to the lead", good: 'Confirmed the day and time' },
    { pool: real, miss: c => no(c.r.tie_downs?.invite_mentioned), ok: c => yes(c.r.tie_downs?.invite_mentioned), bad: "We didn't mention the calendar invite", good: 'Mentioned the calendar invite' },
    { pool: real, miss: c => no(c.r.info?.work_and_frequency), ok: c => yes(c.r.info?.work_and_frequency), bad: "We didn't confirm the type of work and frequency", good: 'Confirmed the type of work and frequency' },
    { pool: real, miss: c => no(c.r.info?.contact_name), ok: c => yes(c.r.info?.contact_name), bad: "We didn't get the contact's name", good: "Got the contact's name" },
    { pool: real, miss: c => no(c.r.info?.email), ok: c => yes(c.r.info?.email), bad: "We didn't get an email", good: 'Got an email' },
    { pool: real, miss: c => no(c.r.info?.phone), ok: c => yes(c.r.info?.phone), bad: "We didn't get a best phone number", good: 'Got a best phone number' },
    { pool: real, miss: c => no(c.r.info?.address), ok: c => yes(c.r.info?.address), bad: "We didn't confirm the address", good: 'Confirmed the address' },
    // Lars, 2026-12-18: the property manager is enough. Only front desk, a receptionist or a secretary is a miss.
    { pool: real, miss: c => no(c.r.decision_maker), ok: c => yes(c.r.decision_maker), bad: 'We booked with front desk or a receptionist instead of the manager', good: 'Booked with the property manager or above' },
    { pool: real, miss: c => no(c.r.asked_current_provider), ok: c => yes(c.r.asked_current_provider), bad: "We didn't ask if they have a landscaper or when the contract ends", good: 'Asked about the current landscaper' },
    { pool: real, miss: c => c.r.need !== 'real', ok: c => c.r.need === 'real', bad: "The lead didn't show a real need for a quote", good: 'The lead had a real need for a quote' },
    { pool: real, miss: c => c.r.pressure !== 'none', ok: c => c.r.pressure === 'none', bad: 'The lead was pushed into the meeting', good: 'No lead was pushed into a meeting' },
    { pool: real, miss: c => c.r.should_not_have_booked === true, ok: () => false, bad: 'We booked a lead whose contract has 4 or more months left' },
    { pool: real, miss: c => c.r.at_convenience === true && !c.r.multiple_properties, ok: () => false, bad: 'We booked an at-your-convenience visit for a single property' },
  ],
  under_contract: [
    { pool: live, miss: c => no(c.r.asked_when_ends), ok: c => yes(c.r.asked_when_ends), bad: "We didn't ask when the contract ends", good: 'Asked when the contract ends' },
    { pool: live, miss: c => c.r.gave_up_immediately === true, ok: c => c.r.gave_up_immediately === false, bad: 'We ended the call as soon as they said they have someone', good: 'Kept the call going after they said they have someone' },
    { pool: c => live(c) && !!c.r.end_date_said, miss: c => c.r.in_notes !== 'yes', ok: c => c.r.in_notes === 'yes', bad: "The lead said when the contract ends and we didn't write it in notes", good: 'Wrote the contract end date in notes' },
    { pool: c => live(c) && c.r.ends_within_4_months === true, miss: c => c.r.offered_quote_now !== 'yes', ok: c => c.r.offered_quote_now === 'yes', bad: "The contract ends within 4 months and we didn't offer a quote now", good: 'Offered a quote now when the contract ends within 4 months' },
    { pool: () => true, miss: c => c.r.right_outcome === false, ok: () => false, bad: 'The call was logged under the wrong outcome' },
  ],
  manager_not_around: [
    { pool: live, miss: c => !yes(c.r.confirmed_right_person), ok: c => yes(c.r.confirmed_right_person), bad: "We didn't confirm the manager is the right person for landscaping", good: 'Confirmed the manager is the right person for landscaping' },
    { pool: c => live(c) && c.r.tried_to_reach_right_person !== 'not applicable', miss: c => no(c.r.tried_to_reach_right_person), ok: c => yes(c.r.tried_to_reach_right_person), bad: "We didn't try to get through to the right person", good: 'Tried to get through to the right person' },
    { pool: live, miss: c => !c.r.got_name, ok: c => !!c.r.got_name, bad: "We didn't get the right person's name", good: "Got the right person's name" },
    { pool: live, miss: c => !c.r.got_callback_time, ok: c => !!c.r.got_callback_time, bad: "We didn't get a good time to call back", good: 'Got a good time to call back' },
    { pool: live, miss: c => no(c.r.said_reason_for_call), ok: c => yes(c.r.said_reason_for_call), bad: "We didn't say what the call was about", good: 'Said what the call was about' },
    { pool: live, miss: c => c.r.turned_down_offered_help === true, ok: () => false, bad: 'They offered to take a message or help and we turned it down' },
    { pool: live, miss: c => !c.r.notes_useful, ok: c => !!c.r.notes_useful, bad: 'We left no useful notes on the call', good: 'Left useful notes on the call' },
  ],
};

export const OUTCOME_TITLES = { booked: 'Booked meetings', under_contract: 'Under contract', manager_not_around: 'Manager not around' };

/** How often a miss happened, in the words the manager repeats to the team. */
export function frequencyTag(count, of) {
  const rate = of ? count / of : 0;
  if (rate >= 0.6) return 'Most calls';
  if (rate >= 0.3) return 'Often';
  return count <= 3 ? 'A few times' : 'Sometimes';
}

/**
 * The trend lines for one outcome: every miss that happened at least once (most frequent first), then what every
 * applicable call did right. rows = reviewed calls of any outcome; unreviewed ones (no r) are ignored.
 * → [{ id, kind: 'bad' | 'good', text, tag, calls, pool }]
 */
export function trendsFor(outcome, rows) {
  const mine = rows.filter(c => c.outcome === outcome && c.r);
  const bad = [], good = [];
  (TRENDS[outcome] || []).forEach((t, i) => {
    const pool = mine.filter(t.pool);
    if (!pool.length) return;
    const miss = pool.filter(t.miss);
    if (miss.length) bad.push({ id: `${outcome}-${i}-bad`, kind: 'bad', text: t.bad, tag: frequencyTag(miss.length, pool.length), calls: miss, pool });
    else if (t.good && pool.every(t.ok)) good.push({ id: `${outcome}-${i}-good`, kind: 'good', text: t.good, tag: 'Going well', calls: pool, pool });
  });
  bad.sort((a, b) => b.calls.length / b.pool.length - a.calls.length / a.pool.length);
  return [...bad, ...good];
}

/** "Krisha 3 of 5 · Marcell 1 of 2": a trend split by rep, in the order the reps appear in the pool. */
export function byRep(calls, pool) {
  const reps = [...new Set(pool.map(c => c.rep))];
  return reps.map(r => `${r} ${calls.filter(c => c.rep === r).length} of ${pool.filter(c => c.rep === r).length}`).join(' · ');
}

/** Best and worst call of the period. Booked calls only (Lars, 2026-12-18): never another outcome. */
export function bestWorst(rows) {
  const bk = rows.filter(c => c.outcome === 'booked' && c.r && Number.isFinite(Number(c.r.score)));
  if (!bk.length) return { best: null, worst: null };
  const best = [...bk].sort((a, b) => b.r.score - a.r.score || (b.secs || 0) - (a.secs || 0))[0];
  const worst = [...bk].sort((a, b) => a.r.score - b.r.score || (b.secs || 0) - (a.secs || 0))[0];
  return { best, worst: worst === best ? null : worst };
}

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Monday to Friday of the week holding `day` (YYYY-MM-DD), shifted by whole weeks. → [{ day, label }] */
export function workWeek(day, weeksBack = 0) {
  const d = new Date(day + 'T12:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7 * weeksBack);
  return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((label, i) => { const x = new Date(d); x.setDate(d.getDate() + i); return { day: iso(x), label }; });
}
