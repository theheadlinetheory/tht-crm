// ═══════════════════════════════════════════════════════════
// DEAL-TIMELINE — one list for the cold-call deal card's Timeline
// ═══════════════════════════════════════════════════════════
//
// The cold-call card (deal-modal.js, coldCallCardLayout) shows ONE timeline: the
// logged touchpoints and the card's own events (created, forwarded, booked, the
// pushes, last updated) that used to sit in a second "Lead Timeline" list at the
// bottom of the card. Import-free so node can test it (scripts/test-deal-timeline.mjs).

/** The events only the old bottom "Lead Timeline" listed. Same labels it used. */
export function pushEvents(deal) {
  const events = [];
  const add = (date, content) => { if (date) events.push({ type: 'System', content, date, system: true }); };
  add(deal.pushedToTracker, 'Pushed to Lead Tracker');
  add(deal.pushedToClientSheet, 'Pushed to Client Sheet');
  add(deal.pushedToGhl, 'Pushed to GHL');
  if (deal.lastUpdated && deal.lastUpdated !== deal.createdDate) add(deal.lastUpdated, 'Last updated');
  return events;
}

/** Milliseconds for sorting; NaN when the value is not a usable date (an old TRUE flag). */
export function eventTime(ev) {
  const raw = ev.date || ev.createdAt;
  if (typeof raw !== 'string' && !(raw instanceof Date)) return NaN;
  return new Date(raw).getTime();
}

const dayOf = (t) => { const d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
const labelOf = (ev) => String(ev.content || '').split('\n')[0].split(' — ')[0].toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Touchpoints + card events, newest first, each event once.
 * The same event from both sources (same wording, same day) keeps the logged touchpoint,
 * since that one can be edited. Undated events go last.
 */
export function mergeTimeline(interactions, lifecycle) {
  const seen = new Set();
  const out = [];
  for (const ev of [...(interactions || []), ...(lifecycle || [])]) {
    const t = eventTime(ev);
    const key = labelOf(ev) + '|' + (isNaN(t) ? 'undated' : dayOf(t));
    // Two touchpoints a rep logged with the same words on one day are both real; only a card event is dropped.
    if (ev.system && seen.has(key)) continue;
    seen.add(key);
    out.push(isNaN(t) ? { ...ev, undated: true } : ev);
  }
  return out.sort((a, b) => {
    const ta = eventTime(a), tb = eventTime(b);
    if (isNaN(ta) || isNaN(tb)) return (isNaN(ta) ? 1 : 0) - (isNaN(tb) ? 1 : 0);
    return tb - ta;
  });
}
