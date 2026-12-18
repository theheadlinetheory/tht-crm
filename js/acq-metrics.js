// ═══════════════════════════════════════════════════════════
// ACQUISITION METRICS — the numbers behind Cold Calling → Acquisition (THT cold calling landscapers to sell our
// service). Rows are acq_cold_calls (outcome = the acq_* code cold-call-sync maps from the JustCall disposition).
// Import-free and pure; tested by scripts/test-acq-metrics.mjs.
// ═══════════════════════════════════════════════════════════

/** Outcome code -> the JustCall disposition it came from (backend cold-call-sync/acquisition.ts ACQ_DISPOSITIONS). */
export const ACQ_OUTCOME_LABELS = {
  acq_demo: 'Demo booked',
  acq_disco: 'Disco booked',
  acq_callback: 'Interested - call back',
  acq_not_now: 'Not right now',
  acq_ni_not_pitched: 'Owner - not pitched - not interested',
  acq_ni_pitched: 'Owner - pitched - not interested',
  acq_ni_enough_work: 'Not interested - has enough work',
  acq_ni_has_marketing: 'Not interested - has lead gen/marketing',
  acq_ni_other: 'Not interested - other',
  acq_dq_owner_not_fit: 'Owner - not a fit',
  acq_dq_residential: 'Residential only',
  acq_dq_install: 'Install/hardscape/construction only',
  acq_dq_too_small: 'Too small/solo operator',
  acq_dq_wrong_trade: 'Wrong trade/tree only',
  acq_gatekeeper: 'Gatekeeper - owner unavailable',
  acq_wrong_person: 'Wrong person/owner left',
  acq_dnc: 'Do not call',
  acq_dm_spoke: 'Spoke to decision maker',
  acq_desk_dq: 'Desk DQ',
  no_answer: 'No answer',
  voicemail: 'Left voicemail',
  bad_number: 'Bad / wrong number',
  picked_up: 'Picked up (no disposition)',
};

/** Nobody picked up, or the company was ruled out from its site with no conversation (desk DQ). */
const NOT_CONNECTED = new Set(['no_answer', 'voicemail', 'bad_number', 'acq_desk_dq']);
/** Someone picked up but not the decider (same rule as the Funnel, backend _shared/cold-call-channel.ts). */
const NOT_DM = new Set(['acq_gatekeeper', 'acq_wrong_person', 'acq_dnc', 'picked_up']);
const NOT_INTERESTED = new Set(['acq_ni_not_pitched', 'acq_ni_pitched', 'acq_ni_enough_work', 'acq_ni_has_marketing', 'acq_ni_other']);
const WARM = new Set(['acq_callback', 'acq_disco', 'acq_demo']);

export const isConnect = (outcome) => !NOT_CONNECTED.has(outcome);

/** Disposition text -> outcome code. A desk DQ keeps the rep's reason in its disposition (install-only and
 *  wrong-trade picked on a call nobody answered become desk DQs: backend acquisition.ts SITE_DQ). */
const OUTCOME_OF_LABEL = new Map(Object.entries(ACQ_OUTCOME_LABELS).map(([code, label]) => [label.toLowerCase(), code]));
/** Why the company was wrong: the outcome, or for a desk DQ the reason the rep picked. */
const reasonOf = (r) => (r.outcome === 'acq_desk_dq' && OUTCOME_OF_LABEL.get(String(r.disposition || '').trim().toLowerCase())) || r.outcome;

const ratio = (a, b) => (b ? a / b : 0);
const countOf = (rows, pred) => rows.filter((r) => pred(r.outcome)).length;
/** "Roche Landscaping (1/2)" and "roche landscaping" are one company. */
const companyKey = (r) => String(r.company || r.phone10 || '').replace(/\s*\(\d+\/\d+\)\s*$/, '').trim().toLowerCase();
/** Decision-maker conversations: each company whose decider we spoke to, once. */
const dmCompanies = (rows) => new Set(rows.filter((r) => isConnect(r.outcome) && !NOT_DM.has(r.outcome)).map(companyKey)).size;
function groupBy(rows, keyOf) {
  const m = new Map();
  for (const r of rows) { const k = keyOf(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return m;
}

/** names: Map<lowercased login email, person's name>. */
export function acqLeaderboard(rows, names) {
  return [...groupBy(rows, (r) => String(r.agent_email || '').toLowerCase())].map(([email, mine]) => {
    const connects = countOf(mine, isConnect);
    return {
      email, name: names.get(email) || email, dials: mine.length, connects, connectRate: ratio(connects, mine.length),
      gatekeepers: countOf(mine, (o) => o === 'acq_gatekeeper'),
      dmConversations: dmCompanies(mine),
      discos: countOf(mine, (o) => o === 'acq_disco'),
      demos: countOf(mine, (o) => o === 'acq_demo'),
      callbacks: countOf(mine, (o) => o === 'acq_callback'),
    };
  }).sort((a, b) => b.dials - a.dials);
}

export function acqOutcomes(rows) {
  return [...groupBy(rows, (r) => r.outcome || 'no_answer')]
    .map(([outcome, xs]) => ({ outcome, label: ACQ_OUTCOME_LABELS[outcome] || outcome, count: xs.length, share: ratio(xs.length, rows.length) }))
    .sort((a, b) => b.count - a.count);
}

/** One row per list (campaign): what its dials turned out to be, as shares of its dials. */
export function listFeedback(rows) {
  return [...groupBy(rows, (r) => r.campaign_name || '(no list)')].map(([list, xs]) => {
    const share = (pred) => ratio(countOf(xs, pred), xs.length);
    const reasonShare = (code) => ratio(xs.filter((r) => reasonOf(r) === code).length, xs.length);
    return {
      list, dials: xs.length,
      companies: new Set(xs.map((r) => r.company || r.phone10)).size,
      badNumber: share((o) => o === 'bad_number'),
      gatekeeper: share((o) => o === 'acq_gatekeeper'),
      wrongPerson: share((o) => o === 'acq_wrong_person'),
      deskDq: share((o) => o === 'acq_desk_dq'),
      dq: {
        residential: reasonShare('acq_dq_residential'),
        install: reasonShare('acq_dq_install'),
        tooSmall: reasonShare('acq_dq_too_small'),
        wrongTrade: reasonShare('acq_dq_wrong_trade'),
      },
      notInterested: share((o) => NOT_INTERESTED.has(o)),
      warm: share((o) => WARM.has(o)),
    };
  }).sort((a, b) => b.dials - a.dials);
}
