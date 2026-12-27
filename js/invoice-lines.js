// ═══════════════════════════════════════════════════════════
// INVOICE LINES — which tracker rows cannot go on an invoice because of their price
// ═══════════════════════════════════════════════════════════
// The server refuses a whole invoice that holds a row without a price (claim_tracker_rows_for_invoice,
// tht-crm-backend). The invoice screens leave those rows off up front and say why, so nothing is missed quietly.
// Pure; tested by scripts/test-invoice-lines.mjs.

/** '' = billable. 'free' = a retainer client's meeting (the retainer pays for it). 'no_price' = price missing: set it first. */
export function noPriceReason(leadCost, billingModel) {
  const n = parseFloat(String(leadCost ?? '').replace(/[^0-9.]/g, ''));
  if (n > 0) return '';
  return String(billingModel ?? '').trim().toLowerCase() === 'retainer' ? 'free' : 'no_price';
}

export const PRICE_LABEL = {
  free: 'Free (retainer client), not billed',
  no_price: 'No price: set the lead cost first',
};

/** Ids of the rows that start unticked and stay that way. */
export const unbillableIds = (entries, billingModel) =>
  new Set(entries.filter(e => noPriceReason(e.leadCost, billingModel)).map(e => e.id));
