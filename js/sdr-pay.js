// ═══════════════════════════════════════════════════════════
// SDR PAY — what a setter is owed for a month, the same way payroll pays it.
// Pure and import-free; tested by scripts/test-sdr-pay.mjs. Used by my-pay.js and lead-tracker.js.
// Mirrors tht-payroll ledger-sync: a lead pays in the month of its appointment
// (date_added if there is none), a called-back lead pays nothing, and the base is
// one line a month. Change both together.
// ═══════════════════════════════════════════════════════════

/** Lead Tracker dates are M/D/YY → 'YYYY-MM-DD' (null if unreadable). */
export function mdyToIso(v) {
  const p = String(v || '').trim().split('/');
  if (p.length !== 3 || p.some((x) => !/^\d+$/.test(x))) return null;
  const y = +p[2] < 100 ? 2000 + +p[2] : +p[2];
  return `${y}-${p[0].padStart(2, '0')}-${p[1].padStart(2, '0')}`;
}

export const payDay = (row) => mdyToIso(String(row.appt_date || '').includes('/') ? row.appt_date : row.date_added);

/** Mon–Fri days from `from` to `to`, both 'YYYY-MM-DD' and included. */
function businessDays(from, to) {
  let n = 0;
  for (const d = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T00:00:00Z`); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() % 6 !== 0) n++;
  }
  return n;
}

/** One month of base, prorated by business days when the setter started or left partway. Mirrors payroll ledger-sync base.ts. */
export function proratedBase(monthly, ym, start, end) {
  const [y, m] = ym.split('-').map(Number);
  const first = `${ym}-01`, last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const total = businessDays(first, last);
  const worked = businessDays(start && start > first ? start : first, end && end < last ? end : last);
  return { amount: Math.round(monthly * worked / total * 100) / 100, worked, total };
}

const calledBack = (row) => String(row.callback_status || '').trim().toLowerCase() === 'called back';

/**
 * rows: the setter's own lead_tracker rows. rates: { email, coldCall }. monthlyBase: number.
 * ym: 'YYYY-MM'. today: 'YYYY-MM-DD'. tier (optional): { at, pay } = once `at` meetings pay in the month, every
 * meeting of that month pays `pay` (lead-payout.js setterRates). Earned counts the held meetings alone, on track counts
 * held + upcoming, so "earned so far" never assumes a meeting that has not happened; each lead's `pay` is the on-track one.
 * Each lead gets a status: 'held' (appointment has happened), 'upcoming', or 'called_back' (pays $0).
 */
export function monthPay(rows, { rates, monthlyBase, ym, today, tier }) {
  const rateOf = (r, n) => (tier && n >= tier.at ? tier.pay : r.lead_source === 'cold_call' ? rates.coldCall : rates.email);
  const dated = rows
    .map((r) => ({ ...r, day: payDay(r) }))
    .filter((r) => r.day && r.day.slice(0, 7) === ym)
    .map((r) => ({ ...r, status: calledBack(r) ? 'called_back' : r.day <= today ? 'held' : 'upcoming' }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const count = (status) => dated.filter((l) => l.status === status).length;
  const heldCount = count('held');
  const paidCount = heldCount + count('upcoming');
  const leads = dated.map((l) => ({ ...l, pay: l.status === 'called_back' ? 0 : rateOf(l, paidCount) }));
  const held = dated.filter((l) => l.status === 'held').reduce((t, l) => t + rateOf(l, heldCount), 0);
  const all = leads.reduce((t, l) => t + l.pay, 0);
  return {
    leads, base: monthlyBase, held, upcoming: all - held,
    heldCount, upcomingCount: paidCount - heldCount, calledBackCount: count('called_back'),
    earned: monthlyBase + held,
    onTrack: monthlyBase + all,
  };
}

/** 'YYYY-MM' of the month before ym. */
export function prevMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
