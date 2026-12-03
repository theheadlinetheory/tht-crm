// ═══════════════════════════════════════════════════════════
// DEAL INDUSTRY — which trade a lead is in, for the Nurture industry filter. Import-free and pure
// (scripts/test-deal-industry.mjs). deals.vertical is mostly "Other" on older leads (353 of 551 active nurture
// deals on 2026-12-03) even when the campaign name says the trade, so a blank/"Other" vertical falls back
// to reading the campaign name. First rule that matches wins.
// ═══════════════════════════════════════════════════════════
const RULES = [
  ['HVAC', /hvac|heating|air condition/],
  ['Snow Removal', /snow/],
  ['Holiday Lighting', /holiday light|christmas light/],
  ['Landscaping', /landscap|lawn|grounds|turf|tree service/],
  ['Cleaning', /clean/],
  ['Plumbing', /plumb/],
];

export const INDUSTRIES = [...RULES.map(([name]) => name), 'Other'];

// "Other" is the column default, so it can't mean "someone checked". Picking this in the deal modal pins a lead as
// not one of our trades, so the campaign name no longer decides (e.g. an irrigation shop from a landscaping list).
export const OTHER_TRADE = 'Other trade';
/** Choices for the deal modal's Industry select. */
export const INDUSTRY_CHOICES = [...RULES.map(([name]) => name), OTHER_TRADE];
/** Which choice the modal shows as selected: the industry the filter uses, with Other shown as OTHER_TRADE. */
export const industryChoice = (deal) => { const i = dealIndustry(deal); return i === 'Other' ? OTHER_TRADE : i; };

/** vertical: deals.vertical; campaignName: the deal's (or nurture row's) campaign. */
export function dealIndustry({ vertical, campaignName } = {}) {
  if (vertical === OTHER_TRADE) return 'Other';
  if (vertical && vertical !== 'Other') return vertical;
  const txt = String(campaignName || '').toLowerCase();
  const hit = RULES.find(([, re]) => re.test(txt));
  return hit ? hit[0] : 'Other';
}
