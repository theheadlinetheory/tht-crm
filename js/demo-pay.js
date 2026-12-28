// ═══════════════════════════════════════════════════════════
// DEMO PAY — what a demo pays the person who booked it. Every figure comes from that person's
// pay plan (pay-plans.js); none is kept here. Mirrored in tht-payroll ledger-sync.
// No imports, so node can test it (scripts/test-demo-pay.mjs).
// ═══════════════════════════════════════════════════════════

/** The show rate and close bonus that apply to a demo held on callDate. No date yet = a new booking. */
export function demoRates(terms, callDate) {
  const d = String(callDate || '');
  return terms.from && d && d < terms.from
    ? { show: terms.priorShow, bonus: terms.priorBonus }
    : { show: terms.show, bonus: terms.bonus };
}

/**
 * 0 when the demo earns nothing, whoever booked it. null when it would earn something but that
 * cannot be worked out, because bookedBy has no pay plan: unknown, never zero.
 */
export function demoPayout(plan, { showStatus, outcome, bookedBy, callDate }) {
  if (!bookedBy || showStatus !== 'Showed') return 0;
  if (!outcome || !String(outcome).startsWith('Qualified')) return 0;
  if (!plan) return null;
  if (!plan.demo) return 0;
  const { show, bonus } = demoRates(plan.demo, callDate);
  return outcome === 'Qualified — Closed Won' ? show + bonus : show;
}
