// ═══════════════════════════════════════════════════════════
// LEAD PAYOUT — what the appointment setter earns per Lead Tracker lead
// ═══════════════════════════════════════════════════════════
// Priced by the channel the lead came from (lead_tracker.lead_source, copied
// from the deal on push) at the setter's own rates (SETTERS in lead-setter.js).
// Payroll itself is paid from the tht-payroll ledger, whose employees rows hold
// the same rates (per_lead / cold_call_per_lead) — change both together.
// Defaults = Ioannis's rates, for a setter with none on file.
const EMAIL_LEAD_PAY = 27;
const COLD_CALL_LEAD_PAY = 50;

/**
 * paidMeetings: how many of the setter's meetings pay in the month being priced (called-back ones do not count).
 * A setter with a tier ({ at, pay }, Ali 2026-12-17) gets `pay` for EVERY meeting of a month that reaches `at`;
 * below it, or with no count given, their normal rates. The count starts again each month.
 */
export function setterRates(setter, paidMeetings = 0) {
  const t = setter?.tier;
  if (t && paidMeetings >= t.at) return { email: t.pay, coldCall: t.pay };
  return { email: setter?.emailPay ?? EMAIL_LEAD_PAY, coldCall: setter?.coldCallPay ?? COLD_CALL_LEAD_PAY };
}

export function isColdCallLead(entry) {
  return entry.leadSource === 'cold_call';
}

export function leadPayout(entry, setter, paidMeetings = 0) {
  const rates = setterRates(setter, paidMeetings);
  return isColdCallLead(entry) ? rates.coldCall : rates.email;
}
