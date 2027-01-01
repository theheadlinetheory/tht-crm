// ═══════════════════════════════════════════════════════════
// CAMPAIGN-MATCH — whose campaign a name is, the same answer as the server's (campaign-match.ts)
// ═══════════════════════════════════════════════════════════
// Import-free so node can test it (scripts/test-campaign-match.mjs). A keyword counts only on a word boundary, the
// longest one wins, and two clients that fit equally well are both returned: nobody is guessed.

const str = v => (v == null ? '' : String(v));

export function clientKeywords(c) {
  return (str(c.campaignKeywords) + ',' + str(c.campaignName)).toLowerCase().split(',').map(k => k.trim()).filter(Boolean);
}

export function keywordHitsCampaign(campaign, kw) {
  let i = campaign.indexOf(kw);
  while (i !== -1) {
    const before = i > 0 ? campaign[i - 1] : ' ';
    const after = campaign[i + kw.length] || ' ';
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true;
    i = campaign.indexOf(kw, i + 1);
  }
  return false;
}

/** Every client whose longest keyword in this name is as long as anyone's: none, one, or a tie. */
export function clientsFitting(campaignName, clients) {
  const cn = str(campaignName).toLowerCase();
  if (!cn) return [];
  const lengths = (clients || []).map(c => Math.max(0, ...clientKeywords(c).filter(kw => keywordHitsCampaign(cn, kw)).map(kw => kw.length)));
  const best = Math.max(0, ...lengths);
  return best ? clients.filter((_, i) => lengths[i] === best) : [];
}
