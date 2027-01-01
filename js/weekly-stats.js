// WEEKLY STATS — which campaign's numbers belong to which client, and what a refresh changes on a review screen that
// is already being edited. Import-free, like weekly-template.js; tests in scripts/test-weekly-stats.mjs.

import { clientKeywords, clientsFitting } from './campaign-match.js?v=20270101210601';
import { clientOfCampaign } from './client-identity.js?v=20270101210601';
export { clientKeywords };

const str = v => (v == null ? '' : String(v));
const FIELDS = ['sent', 'replies', 'positives'];

/**
 * campaigns: the stats service's rows. runClients: the clients in this run; activeClients: every active client.
 * byClient[name] = {client, sent, replies, positives, campaigns, incomplete}; incomplete = one of the client's
 * campaigns came back with an error, so the totals are too low.
 */
export function tallyStats(campaigns, runClients, activeClients) {
  const byClient = {}, unmatched = [];
  for (const c of runClients) byClient[c.name] = { client: c, sent: 0, replies: 0, positives: 0, campaigns: [], incomplete: false };
  // The board's rule, over every client who could claim a campaign: ticked for this run or not.
  const everyone = [...new Set([...runClients, ...activeClients])];
  for (const camp of campaigns) {
    const linked = clientOfCampaign(everyone, camp.id);
    const fits = linked ? [linked] : clientsFitting(camp.name, everyone);
    const owner = fits.length === 1 ? runClients.find(c => c === fits[0]) : null;
    if (camp.error) {
      for (const c of fits) if (byClient[c.name]) byClient[c.name].incomplete = true;
      continue;
    }
    if (owner) {
      const b = byClient[owner.name];
      for (const f of FIELDS) b[f] += camp[f] || 0;
      if (camp.sent > 0) b.campaigns.push(camp.name);
    } else if ((camp.sent || 0) > 0 && fits.length !== 1) {
      // Campaigns no client, or two clients equally, claim are a problem. A campaign of an active client that simply is
      // not ticked for this run is not.
      unmatched.push(`${camp.name} (${camp.sent} sent${fits.length ? ', fits two clients' : ''})`);
    }
  }
  return { byClient, unmatched, errors: campaigns.filter(c => c.error).map(c => c.name + ': ' + c.error) };
}

/**
 * Put fresh numbers on the rows. An email nobody edited is written again with them; an edited one keeps its text and
 * is marked (row.statsNote), because its text may still name the old numbers. Rows already sent, and rows whose fresh
 * numbers are incomplete, stay as they are. Returns {changed, edited, kept}.
 */
export function refreshRows(rows, byClient, buildBody) {
  const out = { changed: 0, edited: 0, kept: 0 };
  for (const row of rows) {
    if (row.sendStatus === 'sent') continue;
    const fresh = (row.members || [row.name]).map(n => byClient[n]);
    if (fresh.some(b => !b || b.incomplete)) { out.kept++; continue; }
    const sum = f => fresh.reduce((t, b) => t + b[f], 0);
    const was = Object.fromEntries(FIELDS.map(f => [f, row[f] || 0]));
    const partsMoved = (row.parts || []).some(p => FIELDS.some(f => (p[f] || 0) !== byClient[p.name][f]));
    if (!partsMoved && FIELDS.every(f => was[f] === sum(f))) continue;
    for (const f of FIELDS) row[f] = sum(f);
    for (const p of row.parts || []) for (const f of FIELDS) p[f] = byClient[p.name][f];
    row.campaigns = fresh.flatMap(b => b.campaigns);
    if (!was.sent !== !row.sent) row.include = row.sent > 0 && !!row.to; // the rule a new run uses
    out.changed++;
    if (row.body === row.autoBody) { row.body = row.autoBody = buildBody(row); row.statsNote = ''; }
    else { out.edited++; row.statsNote = `Was ${was.sent} sent, ${was.replies} replies, ${was.positives} positive when you edited this email.`; }
  }
  return out;
}
