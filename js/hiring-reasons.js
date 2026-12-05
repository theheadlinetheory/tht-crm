// ═══════════════════════════════════════════════════════════
// HIRING REASONS — why applicants leave the funnel (Aidan, 2026-12-01).
// Declined Offer (they turned us down) and Not a Fit (we turned them down)
// each need a reason from a fixed list, plus an optional note. Stored on the
// card (hiring_candidates decline_* / reject_*, tht-crm-backend migration
// 20261201000200_hiring_reasons.sql) and on that move's 'stage' row
// (hiring_activities.reason; body stays the bare stage id).
// - Declined: moving there (drag, modal, bulk) opens the small box below.
// - Not a Fit: the picker sits in the rejection email box (hiring-email-box.js).
// Reasons are INTERNAL: they never go into any email. Hiring Stats breaks
// them down. The card modal shows and edits the current stage's reason.
// ═══════════════════════════════════════════════════════════
import { render } from './render.js?v=20261205141428';
import { esc, escAttr, jsArg, str } from './utils.js?v=20261205141428';
import { STAGES, stageLabel, findCandidate, applyMove, saveFields } from './hiring.js?v=20261205141428';

export const REASONS = {
  Declined: {
    reason: 'decline_reason', note: 'decline_note', question: 'Why did they decline the offer?',
    options: ['Pay too low / wants a base salary', 'Commission-only not for them', 'Found another job', 'Hours / schedule don\'t work', 'Went silent after offer', 'Other'],
  },
  'Not a Fit': {
    reason: 'reject_reason', note: 'reject_note', question: 'Why not a fit? (internal, never emailed)',
    options: ['English / communication', 'No or weak Loom video', 'Incomplete application', 'Can\'t commit to 200 dials / hours', 'Low interview score', 'No-show / never booked', 'Agency, not an individual', 'Other'],
  },
};
const INPUT = 'width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-family:var(--font);box-sizing:border-box';

export const needsReason = (c, stage) => c.kind === 'applicant' && !!REASONS[stage];
export const newReasonDraft = () => ({ reason: '', note: '' });

/** What a move with this draft writes: card columns + the stage row's `reason`. */
export function reasonMove(stage, draft) {
  const cfg = REASONS[stage];
  const note = str(draft.note).trim() || null;
  return { fields: { [cfg.reason]: draft.reason, [cfg.note]: note }, logged: note ? `${draft.reason} — ${note}` : draft.reason };
}

/** Required reason + optional note. `set` is a global handler taking (key, value). */
export function reasonPickerHtml(stage, draft, set) {
  const cfg = REASONS[stage];
  return `<div style="margin-bottom:12px">
    <div style="font-weight:700;margin-bottom:6px">${esc(cfg.question)}</div>
    <select onchange="${set}('reason', this.value)" style="${INPUT};margin-bottom:6px">
      <option value="">Pick a reason…</option>
      ${cfg.options.map(o => `<option value="${escAttr(o)}" ${o === draft.reason ? 'selected' : ''}>${esc(o)}</option>`).join('')}
    </select>
    <textarea placeholder="Note (optional)" oninput="${set}('note', this.value)" style="${INPUT};min-height:48px;resize:vertical">${esc(draft.note)}</textarea>
  </div>`;
}

// ─── Declined reason box (Not a Fit uses the email box instead) ───
let _box = null; // { stage, ids, onConfirm, draft }

export function openReasonBox(ids, stage, onConfirm = null) {
  _box = { stage, ids, onConfirm, draft: newReasonDraft() };
  render();
}

async function confirmReasonBox() {
  const box = _box;
  if (!box || !box.draft.reason) return;
  _box = null;
  box.onConfirm?.();
  render();
  const why = reasonMove(box.stage, box.draft);
  for (const c of box.ids.map(findCandidate).filter(Boolean)) {
    if (c.stage !== box.stage) await applyMove(c, box.stage, why);
  }
  render();
}

export function renderReasonBox() {
  if (!_box) return '';
  const people = _box.ids.map(findCandidate).filter(Boolean);
  const who = people.length === 1 ? esc(people[0].name || people[0].email) : `${people.length} people`;
  return `<div class="modal-overlay">
    <div class="modal" style="width:460px;max-width:95vw">
      <div class="modal-header"><h3>Move ${who} to ${esc(stageLabel(STAGES.applicant.find(s => s.id === _box.stage)))}</h3>
        <button class="modal-close" onclick="hiringReasonCancel()">×</button></div>
      <div class="modal-body" style="font-size:13px">${reasonPickerHtml(_box.stage, _box.draft, 'hiringReasonDraft')}</div>
      <div class="modal-footer"><span></span><div style="display:flex;gap:8px">
        <button class="btn" style="background:#f9fafb;color:#6b7280;border:1px solid #e5e7eb" onclick="hiringReasonCancel()">Cancel</button>
        <button class="btn btn-primary" ${_box.draft.reason ? '' : 'disabled'} onclick="hiringReasonConfirm()">Move</button>
      </div></div>
    </div>
  </div>`;
}

// ─── Card modal: show + edit the reason for the stage they're in ───
// The dropdown saves at once; the note rides the modal's state-backed draft
// (hiringDraftField) and saves with the card's Save / close.
export function reasonSectionHtml(c, d) {
  const cfg = c.kind === 'applicant' && REASONS[c.stage];
  if (!cfg) return '';
  const note = d.fields[cfg.note] ?? str(c[cfg.note]);
  return `<div style="border:1px solid var(--border);border-radius:8px;padding:10px;margin-bottom:12px;font-size:12px">
    <div style="font-weight:700;margin-bottom:6px">${esc(cfg.question)}</div>
    <select onchange="hiringReasonSave(${jsArg(c.id)}, this.value)" style="${INPUT};font-size:12px;margin-bottom:6px">
      <option value="">— Not recorded —</option>
      ${cfg.options.map(o => `<option value="${escAttr(o)}" ${o === c[cfg.reason] ? 'selected' : ''}>${esc(o)}</option>`).join('')}
    </select>
    <textarea placeholder="Note (optional)" oninput="hiringDraftField('${cfg.note}', this.value)" style="${INPUT};font-size:12px;min-height:40px;resize:vertical">${esc(note)}</textarea>
  </div>`;
}

// ─── Handlers. Typing never re-renders; picking a reason does (enables Move). ───
window.hiringReasonDraft = (key, v) => { if (!_box) return; _box.draft[key] = v; if (key === 'reason') render(); };
window.hiringReasonCancel = () => { _box = null; render(); };
window.hiringReasonConfirm = () => confirmReasonBox();
window.hiringReasonSave = (id, v) => {
  const c = findCandidate(id);
  const cfg = c && REASONS[c.stage];
  if (cfg) saveFields(c, { [cfg.reason]: v || null });
};
