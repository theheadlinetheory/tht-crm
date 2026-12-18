// One definition of a cold-call meeting for the whole Cold Calling tab (Lars, 2026-12-18: "get all this synced up").
// Import-free so node can test it: scripts/test-cc-meetings.mjs.
//
// A meeting = a Lead Tracker row with lead_source cold_call that is not "Called Back" and whose card was not removed
// (Remove lead + its appointment stamps "Removed: …" on the deal's dials). Same rows the invoice and My Pay count.
// It belongs to the tracker row's client, the tracker row's setter and the tracker row's day.
// A JustCall "Appointment Booked" click that never became a tracker row is not a meeting.
//
// Every screen reads meetings off the dial rows, so each meeting is pinned to one row: the booked dial on its deal
// when that dial has the same rep and client, otherwise a stand-in row that is a meeting and not a dial.

const isCalledBack = t => String(t.callback_status || '').trim().toLowerCase() === 'called back';
const isRemoved = c => /^Removed:/i.test(String(c.not_counted || ''));
const isBookedDial = c => c.outcome === 'booked' || !!c.booked_on;

/**
 * tracker: lead_tracker rows ({ id, deal_id, client_name, lead_name, setter, callback_status, day }).
 * calls:   cold_calls rows. emailForSetter: 'Krisha' → her login ('' when unknown).
 * Returns { live, marks, extras }:
 *   live   — the meetings ({ client, day, email, deal_id }), what a per-client count reads;
 *   marks  — call_id → day, for the dials that carry a meeting;
 *   extras — stand-in rows for meetings with no matching dial (no call_date, so never counted as a dial).
 */
export function linkMeetings({ tracker, calls, emailForSetter }) {
  const byDeal = new Map();
  for (const c of calls) {
    if (!c.deal_id) continue;
    if (!byDeal.has(c.deal_id)) byDeal.set(c.deal_id, []);
    byDeal.get(c.deal_id).push(c);
  }
  const live = [], marks = new Map(), extras = [];
  for (const t of tracker) {
    if (isCalledBack(t)) continue;
    const dials = (t.deal_id && byDeal.get(t.deal_id)) || [];
    if (dials.some(isRemoved)) continue;
    const booked = dials.filter(isBookedDial);
    const email = String(emailForSetter(t.setter) || (booked[0] && booked[0].agent_email) || '').toLowerCase();
    const fits = c => !marks.has(c.call_id) && !c.not_counted && c.client_name === t.client_name && String(c.agent_email || '').toLowerCase() === email;
    const pick = booked.find(fits) || dials.find(fits);
    if (pick) marks.set(pick.call_id, t.day);
    else extras.push({
      call_id: 'lt-' + t.id, _tracker: true, _mtgDay: t.day, deal_id: t.deal_id || null,
      client_name: t.client_name, agent_email: email, agent_name: t.setter || '', contact_name: t.lead_name || '', company: t.lead_name || '',
      campaign_name: '', outcome: 'booked', show_status: (dials.find(d => d.show_status) || {}).show_status || null,
      industry: (dials[0] || {}).industry, fulfillment_industry: (dials[0] || {}).fulfillment_industry, property_type: (dials[0] || {}).property_type,
    });
    live.push({ client: t.client_name, day: t.day, email, deal_id: t.deal_id || null });
  }
  return { live, marks, extras };
}
