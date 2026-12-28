// What "Remove lead + its appointment" really does. On a lead the client already has, the Lead Tracker row is kept
// (push-lead-tracker refuses to touch it), so the button changes neither pay nor bill: CB in the Lead Tracker does.
// No imports, so scripts/test-remove-booking-text.mjs can load it.

export const sentToClient = (deal) => !!(deal.forwardedAt || deal.pushedToTracker || deal.pushedToClientSheet);

const NOT_CHANGED = 'This lead was already sent to the client, so the SDR\'s pay and the client\'s bill do NOT change. To stop both, mark it CB in the Lead Tracker.';

export function removeBookingText(deal) {
  const name = deal.company || deal.contact || 'this lead';
  const sent = sentToClient(deal);
  const effect = sent
    ? `${NOT_CHANGED}\n\nThe card leaves the board and its meeting stops counting toward ${deal.stage}'s weekly cap.`
    : `It leaves the board and the lead tracker, and its meeting stops counting toward ${deal.stage}'s weekly cap.`;
  return {
    title: sent
      ? 'Archive this lead and stop its meeting counting toward the weekly cap. Pay and bill do not change (CB does that).'
      : 'Archive this lead and stop its meeting counting toward the client\'s weekly cap and the tracker',
    confirm: `Remove ${name} and its appointment?\n\n${effect}\n\nWhy? (e.g. cancelled, wrong contact, not a real appointment)`,
    failed: 'The meeting no longer counts, but the lead could NOT be archived. Reload and check where the card is.'
      + (sent ? ` ${NOT_CHANGED}` : ''),
  };
}
