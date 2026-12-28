// ═══════════════════════════════════════════════════════════
// REMOVAL REASON — why an acquisition lead left the board
// ═══════════════════════════════════════════════════════════
//
// The sales pipeline needs to know WHY a positive reply leaves the board, and
// the answer belongs in a different place depending on how far the lead got:
//
//   before any discovery call   level 02's denominator. Desk DQ, Miscategorized
//                               and Duplicate mean WE removed them and they leave
//                               the level; Lost means THEY dropped and stays in.
//                               Written as a Timeline Note: "Removed — Desk DQ".
//   after a discovery call      level 03 (scheduled → conducted) owns this, through the outcome dropdown
//   after a demo                on the meeting touchpoint (levels 03 and 05).
//
// ONE source of truth for a lost meeting (Lars, 2026-09-04): the touchpoint
// dropdown. If the rep already answered it, archiving does not ask again — it
// shows that answer and archives on a click (Aidan, 2026-11-16: never axed
// without a disposition on screen). If not, archiving shows the dropdown's own list — the same
// DISCO_OUTCOMES / DEMO_OUTCOMES the timeline and the outcome queue use — and
// writes the same mark through the same function. Nothing is ever asked twice
// and no second vocabulary exists.
//
// The archive button, the drag-to-delete zone and bulk archive all route
// acquisition deals here (deal-modal.js, deals.js). Everything is read from the
// deal's Timeline at click time — nothing new is stored.

import { state } from './app.js?v=20261231100400';
import { esc } from './utils.js?v=20261231100400';
import { sbCreateInteraction, sbGetInteractions, showToast } from './api.js?v=20261231100400';
import { markDisco, markDemo, openNurture, OUTCOME_PREFIX, DEMO_OUTCOME_PREFIX, HELD, DISCO_OUTCOMES, DEMO_OUTCOMES } from './disco-outcome.js?v=20261231100400';

export const REMOVAL_PREFIX = 'Removed — ';

// Pre-disco reasons. label = the archive status · note = what follows the prefix
// on the Timeline (pipeline-leads reads it) · hint = examples under the label.
export const ACQ_REMOVAL_REASONS = [
  { label: 'Desk DQ',        note: 'Desk DQ',        tone: 'dq',   hint: 'remote / small town · out of ICP · too small · no website' },
  { label: 'Miscategorized', note: 'Miscategorized', tone: 'dq',   hint: 'the AI tagged a non-positive reply as positive — Smartlead is updated for you' },
  { label: 'Duplicate',      note: 'Duplicate',      tone: 'dq',   hint: 'this company is already on the board' },
  { label: 'Lost',           note: 'Lost',           tone: 'lost', hint: 'not interested, or no response after we worked it' },
];

// Why a lead was desk-DQ'd (Aidan, 2026-11-04): October's 108 desk DQs carried no reason, so nobody could tell
// which lists bring in leads we would never work. The note becomes "Desk DQ: <reason>"; pipeline-leads still
// reads it as removed by us (it matches ^Desk DQ) and keeps the full text in removed_reason.
export const DESK_DQ_REASONS = [
  'No website / social page only',
  'Wrong trade (not maintenance / HVAC)',
  'Residential only / solo operator',
  'Install / hardscape / construction only',
  'Tree / plant care only',
  'Remote / small town',
  'Outside our market (country / region)',
  'Too small / not established',
  'Language barrier', // e.g. French-only Quebec replies (Ioannis's backfill, 2026-11-08)
];
export const deskDqNote = (reason) => 'Desk DQ: ' + reason;

// How a lead was lost (Aidan, 2026-11-04): "Lost" mixed up leads that went quiet with leads that said no, so a
// follow-up email that stops converting (Ioannis: HVAC goes silent) was invisible. pipeline-leads still reads
// "Lost: …" as a loss (they dropped); the text lands in removed_reason.
export const LOST_REASONS = [
  { reason: 'Went silent', hint: 'replied positive, we followed up, no answer' },
  { reason: 'Said no',     hint: 'told us they are not interested' },
];
export const lostNote = (reason) => 'Lost: ' + reason;
// Why they said no — the offer signal (Aidan, 2026-11-04). Written "Lost: Said no — <why>".
export const SAID_NO_REASONS = ['Price', 'Has enough work', "Doesn't want a retainer / wants pay-per-lead", 'Bad timing'];
export const saidNoNote = (why) => lostNote('Said no — ' + why);

// Stages a deal cannot reach without a demo having been booked.
const DEMO_STAGES = new Set(['Demo Scheduled', 'Under Review', 'No Show', 'Waiting for Payment/Contract', 'Closed Won']);
const HELD_MARKS = new Set(['demo booked', 'not interested', 'disqualified', 'not right now']);

// What the archive status becomes for each answer.
const PHONE_DQ_STATUS = 'Disqualified on a phone call'; // pipeline-leads reads this status as removed-by-us
const PHONE_NO_STATUS = 'Not interested on a phone call'; // …and this one as a loss (they dropped)
const DISCO_STATUS = (o) => 'Discovery — ' + o;
const DEMO_STATUS = (o) => /Closed Won|^Won$/.test(o) ? 'Closed Won' : 'Demo — ' + o;
// Which answers WE gave (leave the level) vs THEY gave — only for the colour.
const DQ_ANSWERS = new Set(['Disqualified', 'Not qualified', 'Not Qualified']);
const KEEP_ANSWERS = new Set(['Not right now', 'Demo booked', 'Won', 'Qualified — Not Right Now', 'Qualified — Pending', 'Qualified — Closed Won']);
const NURTURE_ANSWERS = new Set(['Not right now', 'Qualified — Not Right Now']);

const TONE = {
  dq:    'background:#fef9c3;color:#a16207;border:1px solid #fde68a',
  lost:  'background:#fef2f2;color:#dc2626;border:1px solid #fecaca',
  keep:  'background:#f0fdf4;color:#059669;border:1px solid #a7f3d0',
  other: 'background:#eff6ff;color:#2563eb;border:1px solid #bfdbfe',
};

/** The Timeline note for a pre-disco removal. Written BEFORE the deal is archived
 *  so the reason and the removal can never be separated. Failure is logged,
 *  never fatal — losing a note must not block the rep from archiving. */
export async function writeRemovalNote(dealId, note, opts) {
  try {
    // opts.asOf (YYYY-MM-DD): recorded later from a Funnel list row — the ledger dates the removal to that day.
    await sbCreateInteraction({ deal_id: dealId, type: 'Note', content: REMOVAL_PREFIX + note + ' · marked in the CRM' + (opts && opts.asOf ? ' · as of ' + opts.asOf : '') });
    return true;
  } catch (e) {
    // Say so: a swallowed failure turned the Funnel row green while the answer was lost (hardening review, 2026-09-15).
    console.warn('[removal-reason] note not saved for', dealId, e && e.message);
    showToast('Could not save the reason: ' + (e && e.message || e), 'error');
    return false;
  }
}

/** A deal closed Won through the pipeline (drag to Won, the Won modal) had a
 *  demo; record "Qualified — Closed Won" on that demo touchpoint if no final
 *  answer is there yet, so the Timeline stays the one record and the ledger
 *  writes it into the Demo Tracker. Fire-and-forget: never blocks the close. */
export async function recordWonOnTimeline(dealId, opts) {
  try {
    const info = await leadStage(dealId, opts && opts.deal);
    if (info.stage !== 'demo') return;
    if (info.demoMark && !/Pending/i.test(info.demoMark)) return;
    // opts.asOf (YYYY-MM-DD): the day they said yes, from the Won modal — the ledger dates the close there, not at
    // whenever the rep got round to logging it (2026-09-18).
    const asOf = opts && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.asOf || '')) ? ' · as of ' + opts.asOf : '';
    await sbCreateInteraction({ deal_id: dealId, type: 'Meeting', content: DEMO_OUTCOME_PREFIX + 'Qualified — Closed Won · marked in the CRM' + asOf });
  } catch (e) {
    console.warn('[removal-reason] won mark not written for', dealId, e && e.message);
  }
}

/** Where the lead is, read off its Timeline, and any outcome already recorded:
 *  { stage: 'demo' | 'disco' | 'disco_pending' | 'pre', when, discoMark, demoMark }.
 *  Mirrors the classification in pipeline-leads. */
export async function leadStage(dealId, knownDeal) {
  // knownDeal: the card as it was, for a caller whose card has already left the board (recordWonOnTimeline).
  const deal = knownDeal || state.deals.find(d => String(d.id) === String(dealId));
  let rows = [];
  try { rows = (await sbGetInteractions(dealId)) || []; } catch (e) { console.warn('[removal-reason] timeline unavailable', e && e.message); }
  const head = (r) => String(r.content || '').split('\n')[0];
  const now = new Date().toISOString();
  let demo = !!(deal && DEMO_STAGES.has(deal.stage));
  let disco = false, discoMark = null, demoMark = null;
  // The latest JustCall disposition that settled the lead on a call that never
  // became a disco — "Disco NOT Conducted: DQ - Out of ICP" (we removed them)
  // or "… Not Interested" (they dropped). That IS the archive reason: the
  // setter logged it in JustCall already, so archiving must not ask again
  // (Lars, 2026-09-08). Busy / No Answer / Gatekeeper / Disco Scheduled are
  // not answers, so the list still comes up for those.
  let phoneDq = null, phoneNo = false;
  const bookings = new Map(); // meeting time → cancelled?
  let pendingFor = null;
  // rows arrive newest first; the first mark seen is the latest answer.
  for (const r of rows) {
    const h = head(r);
    if (r.type === 'Call' && h.includes('Disco Conducted:')) disco = true;
    if (r.type === 'Call' && !phoneDq && !phoneNo) {
      if (/NOT Conducted: DQ/i.test(h)) phoneDq = h.split(' — ')[1]?.split(' · ')[0]?.trim() || 'DQ';
      else if (/NOT Conducted: Not Interested/i.test(h)) phoneNo = true;
    }
    if (r.type !== 'Meeting') continue;
    if (h.startsWith(DEMO_OUTCOME_PREFIX)) {
      demo = true;
      if (!demoMark) demoMark = h.slice(DEMO_OUTCOME_PREFIX.length).split(' · ')[0].trim();
    } else if (h.startsWith('Demo scheduled')) demo = true;
    else if (h.startsWith('Discovery call scheduled — for ')) {
      const when = h.slice('Discovery call scheduled — for '.length, 'Discovery call scheduled — for '.length + 16);
      if (!bookings.has(when)) bookings.set(when, false);
    } else if (h.startsWith('Discovery call cancelled — was for ')) {
      bookings.set(h.slice('Discovery call cancelled — was for '.length, 'Discovery call cancelled — was for '.length + 16), true);
    } else if (h.startsWith(OUTCOME_PREFIX) || h.startsWith(HELD)) {
      const v = h.startsWith(HELD) ? 'held' : h.slice(OUTCOME_PREFIX.length).split(' · ')[0].trim();
      if (!discoMark) discoMark = v;
      if (HELD_MARKS.has(v.toLowerCase()) || v === 'held') disco = true;
    }
  }
  for (const [when, cancelled] of bookings) {
    if (!cancelled && when.replace(' ', 'T') + ':00Z' < now) pendingFor = pendingFor || when;
  }
  const stage = demo ? 'demo' : disco ? 'disco' : pendingFor ? 'disco_pending' : 'pre';
  // A "Not right now" answer moves the deal to Nurture. If it is still on the
  // Acquisition board, that move never finished (the Nurture modal was closed),
  // so the answer must not archive it silently (Antioquia, 2026-10-22).
  const nurtureUnfinished = !!(deal && deal.pipeline === 'Acquisition');
  return { stage, when: pendingFor, discoMark, demoMark, phoneDq, phoneNo, nurtureUnfinished };
}

/** The archive status a recorded answer maps to, or null when nothing is recorded. */
function recordedStatus(info) {
  const unfinished = (mark) => info.nurtureUnfinished && NURTURE_ANSWERS.has(mark);
  // Any final demo answer counts as recorded (older words included); a
  // "Qualified — Pending" mark is not final, so the rep is asked.
  if (info.stage === 'demo' && info.demoMark && !/Pending/i.test(info.demoMark) && !unfinished(info.demoMark)) return DEMO_STATUS(info.demoMark.split(': ')[0]);
  if ((info.stage === 'disco' || info.stage === 'disco_pending') && info.discoMark && !unfinished(info.discoMark)) {
    if (info.discoMark === 'held') return DISCO_STATUS('held');
    if (DISCO_OUTCOMES.includes(info.discoMark)) return DISCO_STATUS(info.discoMark);
  }
  // Settled on a phone call before any disco: the JustCall disposition on the
  // timeline is the reason. No note is written — the ledger reads the call.
  if (info.stage === 'pre' && info.phoneDq) return PHONE_DQ_STATUS;
  if (info.stage === 'pre' && info.phoneNo) return PHONE_NO_STATUS;
  return null;
}

/** An answer is already on the Timeline: show it and archive only on an explicit click. onChange (single deal)
 *  opens the full list instead, and the new pick is written as the latest answer. */
function confirmRecorded(statuses, onConfirm, onChange) {
  const div = document.createElement('div');
  div.id = 'archive-reason-picker';
  div.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.5);display:flex;justify-content:center;align-items:center';
  div.onclick = (e) => { if (e.target === div) div.remove(); };
  const counts = new Map();
  statuses.forEach(s => counts.set(s, (counts.get(s) || 0) + 1));
  const lines = [...counts].map(([s, n]) => `<div style="font-size:13px;font-weight:600;padding:8px 12px;border-radius:6px;${TONE.other}">${esc(s)}${statuses.length > 1 ? ' · ' + n : ''}</div>`).join('');
  const box = document.createElement('div');
  box.style.cssText = 'background:#fff;border-radius:12px;padding:24px;width:360px;box-shadow:0 8px 30px rgba(0,0,0,.2)';
  box.innerHTML = `<h3 style="margin:0 0 4px;font-size:16px">${statuses.length > 1 ? 'Archive these leads with the answers already recorded?' : 'Archive with the answer already recorded?'}</h3>
    <div style="font-size:11px;color:#6b7280;margin-bottom:14px">From the Timeline (the outcome dropdown, the Demo Tracker or a JustCall disposition).</div>
    <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:14px">${lines}</div>`;
  const btn = (text, style, handler) => {
    const b = document.createElement('button');
    b.className = 'btn'; b.textContent = text;
    b.style.cssText = 'width:100%;justify-content:center;padding:10px 14px;margin-top:8px;' + style;
    b.onclick = () => { div.remove(); handler(); };
    box.appendChild(b);
  };
  btn(statuses.length > 1 ? 'Archive ' + statuses.length + ' leads' : 'Archive as ' + statuses[0], 'background:#dc2626;color:#fff;border:1px solid #dc2626', onConfirm);
  if (onChange) btn('Not right — pick the answer', TONE.other, onChange);
  btn('Cancel', 'background:#fff;color:#6b7280;border:1px solid #e5e7eb', () => {});
  div.appendChild(box);
  document.body.appendChild(div);
}

/**
 * The picker, for one or many acquisition deals.
 *   onPick(label)  runs after the reason is recorded — the caller archives.
 *   onNurture()    "Move to Nurture" instead of archiving (pre-disco only).
 *   onPurge()      "Delete permanently" for test/junk — no reason, counts nowhere (admins; single deal).
 */
export async function showAcquisitionRemovalPicker(dealIds, opts) {
  const { onPick, onNurture, onPurge } = opts;
  const existing = document.getElementById('archive-reason-picker');
  if (existing) existing.remove();

  const infos = await Promise.all(dealIds.map(id => leadStage(id)));
  // A Reactivating lead's old disco/demo answer is history, not why it leaves
  // now — always ask, with Move to Nurture on offer (Elements, 2026-11-04).
  infos.forEach((info, i) => {
    const deal = state.deals.find(d => String(d.id) === String(dealIds[i]));
    if (deal && deal.stage === 'Reactivating') info.stage = 'reactivating';
  });

  // Already answered on the touchpoint: nothing is asked twice, but the answer is SHOWN and confirmed —
  // "there always has to be a disposition before something gets axed" (Aidan, 2026-11-16). S&B Mechanical
  // vanished with no dialog because a Demo Tracker edit had written a demo answer two hours before the demo,
  // and this used to archive on it silently.
  if (dealIds.length === 1) {
    const done = recordedStatus(infos[0]);
    if (done && !opts.skipRecorded) {
      confirmRecorded([done], () => onPick(done), () => showAcquisitionRemovalPicker(dealIds, { ...opts, skipRecorded: true }));
      return;
    }
  } else {
    // Bulk: leads whose outcome is already recorded go through with it; leads
    // that never had a call share one answer; anything else must be done alone.
    const unanswered = dealIds.filter((_, i) => infos[i].stage !== 'pre' && !recordedStatus(infos[i]));
    if (unanswered.length) {
      alert(unanswered.length + ' of these leads had a discovery call or a demo with no outcome recorded yet. Archive those one at a time (or answer the dropdown on the timeline first); the rest can be bulk-archived.');
      return;
    }
    const answered = dealIds.filter((_, i) => infos[i].stage !== 'pre');
    if (answered.length === dealIds.length) {
      confirmRecorded(infos.map(recordedStatus), () => onPick('Outcome on timeline'), null);
      return;
    }
    // Mixed: fall through with the pre-disco list for the rest; the answered
    // ones archive under the same status label (their mark is on the timeline).
  }
  const { stage, when, demoMark, discoMark } = infos[0];
  const dealId = dealIds[0];

  const div = document.createElement('div');
  div.id = 'archive-reason-picker';
  div.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.5);display:flex;justify-content:center;align-items:center';
  div.onclick = (e) => { if (e.target === div) div.remove(); };
  const box = document.createElement('div');
  box.style.cssText = 'background:#fff;border-radius:12px;padding:24px;width:360px;box-shadow:0 8px 30px rgba(0,0,0,.2)';
  const list = document.createElement('div');
  list.style.cssText = 'display:flex;flex-direction:column;gap:8px';

  const heading = (title, sub) => {
    box.innerHTML = `<h3 style="margin:0 0 4px;font-size:16px">${esc(title)}</h3>
      <div style="font-size:11px;color:#6b7280;margin-bottom:14px">${esc(sub)}</div>`;
  };
  const button = (text, tone, handler, hint) => {
    const b = document.createElement('button');
    b.className = 'btn';
    b.style.cssText = 'width:100%;justify-content:start;padding:10px 14px;flex-direction:column;align-items:flex-start;gap:2px;' + TONE[tone];
    const main = document.createElement('span'); main.textContent = text; b.appendChild(main);
    if (hint) { const h = document.createElement('span'); h.style.cssText = 'font-size:10px;font-weight:400;opacity:.8;text-align:left'; h.textContent = hint; b.appendChild(h); }
    b.onclick = handler;
    list.appendChild(b);
  };
  const finish = async (label, work) => {
    div.remove();
    let ok = true;
    try { ok = (await work()) !== false; } catch (e) { console.warn('[removal-reason]', e && e.message); }
    if (ok && label !== null) onPick(label);
  };
  const toneFor = (o) => DQ_ANSWERS.has(o) ? 'dq' : KEEP_ANSWERS.has(o) ? 'keep' : 'lost';
  // Re-picking the "Not right now" already on the Timeline reopens the Nurture
  // modal instead of writing the same mark twice.
  const answer = (o, mark, write) => NURTURE_ANSWERS.has(o) && o === mark ? () => openNurture(dealId, stage === 'demo') : write;

  if (stage === 'demo') {
    heading('This lead had a demo. How did it end?', 'The same answers as the demo dropdown on the Timeline — recorded once, there.');
    // Exactly DEMO_OUTCOMES. markDemo writes the mark; "Not right now" opens the
    // Move to Nurture modal itself, so no archive follows it.
    DEMO_OUTCOMES.forEach(o => button(o, toneFor(o), () => finish(NURTURE_ANSWERS.has(o) ? null : DEMO_STATUS(o), answer(o, demoMark, () => markDemo(dealId, o)))));
  } else if (stage === 'disco' || stage === 'disco_pending') {
    heading(stage === 'disco' ? 'This lead had a discovery call. How did it end?' : `A discovery call was booked for ${when}. What happened?`,
            'The same answers as the outcome dropdown on the Timeline — recorded once, there.');
    // Exactly DISCO_OUTCOMES, same rule for "Not right now".
    DISCO_OUTCOMES.forEach(o => button(o, toneFor(o), () => finish(NURTURE_ANSWERS.has(o) ? null : DISCO_STATUS(o), answer(o, discoMark, () => markDisco(dealId, o)))));
  } else if (stage === 'reactivating') {
    heading('Reactivation finished — where does this lead go?', 'Move to Nurture brings it back on a follow-up date. Archive only if it is done for good.');
    if (onNurture) button('Move to Nurture', 'keep', () => { div.remove(); onNurture(); }, 'Pick when to hit them up again');
    button('Lost — no response to reactivation', 'lost', () => finish('Lost — no reactivation response', async () => {}));
    button('Other…', 'other', () => {
      const r = prompt('Reason:');
      if (r && r.trim()) finish(r.trim(), async () => {});
    });
  } else {
    const n = dealIds.length;
    heading(`Why is ${n === 1 ? 'this lead' : n + ' leads'} being removed?`, 'Feeds level 02 of the sales pipeline. Desk DQ / Miscategorized / Duplicate = we removed them. Lost = they dropped.');
    const preIds = dealIds.filter((_, i) => infos[i].stage === 'pre');
    const record = (label, note) => finish(label, () => Promise.all(preIds.map(id => writeRemovalNote(id, note))));
    // Desk DQ and Lost ask one more question; nothing is saved until it is answered.
    const askSub = (title, sub, label, tone, options, toNote, otherPrompt) => () => {
      list.innerHTML = '';
      heading(title, sub);
      options.forEach(o => button(o.reason, tone, o.next || (() => record(label, toNote(o.reason))), o.hint));
      if (otherPrompt) button('Other…', 'other', () => {
        const r = prompt(otherPrompt);
        if (r && r.trim()) record(label, toNote('Other: ' + r.trim()));
      });
      box.appendChild(list);
      box.appendChild(cancel); // heading() rebuilt the box
    };
    const SUB_STEPS = {
      'Desk DQ': askSub('Why is it a desk DQ?', 'Tracked per list, so we can see which lists bring in leads we would never work.',
        'Desk DQ', 'dq', DESK_DQ_REASONS.map(reason => ({ reason })), deskDqNote, 'Desk DQ reason:'),
      'Lost': askSub('How was it lost?', 'Tells a follow-up that goes quiet apart from a real no.', 'Lost', 'lost',
        LOST_REASONS.map(o => o.reason !== 'Said no' ? o : { ...o, next: askSub('Why did they say no?', 'Shows whether the offer or the price is the problem.',
          'Lost', 'lost', SAID_NO_REASONS.map(reason => ({ reason })), saidNoNote, 'Why did they say no?') }), lostNote, null),
    };
    ACQ_REMOVAL_REASONS.forEach(r => button(r.label, r.tone, SUB_STEPS[r.note] || (() => record(r.label, r.note)), r.hint));
    if (onNurture) button('Move to Nurture', 'keep', () => { div.remove(); onNurture(); });
    button('Other…', 'other', () => {
      const r = prompt('Reason:');
      if (r && r.trim()) finish(r.trim(), () => Promise.all(preIds.map(id => writeRemovalNote(id, 'Other: ' + r.trim()))));
    });
  }

  box.appendChild(list);
  if (onPurge && dealIds.length === 1) {
    const purge = document.createElement('button');
    purge.className = 'btn';
    purge.style.cssText = 'width:100%;margin-top:14px;font-size:12px;justify-content:center;background:#fff;color:#dc2626;border:1px dashed #fca5a5';
    purge.textContent = 'Delete permanently (test / junk)';
    purge.onclick = () => {
      if (!confirm('Permanently delete this deal?\n\nIt will be erased from the CRM, the archive and every metric, as if it was never here. This cannot be undone.')) return;
      div.remove();
      onPurge();
    };
    box.appendChild(purge);
  }
  const cancel = document.createElement('button');
  cancel.className = 'btn btn-ghost';
  cancel.style.cssText = 'width:100%;margin-top:12px;font-size:12px';
  cancel.textContent = 'Cancel';
  cancel.onclick = () => div.remove();
  box.appendChild(cancel);
  div.appendChild(box);
  document.body.appendChild(div);
}
