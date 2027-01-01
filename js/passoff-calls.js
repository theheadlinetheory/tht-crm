// ═══════════════════════════════════════════════════════════
// PASSOFF CALLS — "Draft pass-off from 3 calls: Dec 9, Dec 12, Dec 16"
// ═══════════════════════════════════════════════════════════
//
// Before a draft, generate-passoff (mode 'calls') says which conversations it will read. With two or more
// (a cold call plus callbacks from the orange Call button, say) this box asks which to use, all ticked
// (Aidan, 2026-12-16). With one call, the usual case, nothing is asked and the draft runs as before.
// The ticked calls that have no transcript yet are transcribed first, each in its own request.

import { clientIdOf } from './client-info.js?v=20270102004109';
import { invokeEdgeFunction } from './api.js?v=20270102004109';
import { invokeEdgeFunctionAsUser } from './edge-auth.js?v=20270102004109';
import { esc } from './utils.js?v=20270102004109';
import { callRowLabel, callsToTranscribe, pickerTitle, transcribeRequest } from './passoff-calls-core.js?v=20270102004109';

const OVERLAY_ID = 'passoff-calls-overlay';
const TRANSCRIBE_WAIT_MS = 75000;

const lastUsed = new Map(); // deal id -> { keys, label } of the last draft (this session)

/** The `calls` field for a revise, so "Ask Claude" keeps reading the calls the draft was made from. */
export const callsBody = (dealId) => (lastUsed.get(String(dealId))?.keys ? { calls: lastUsed.get(String(dealId)).keys } : {});

/** Remember what generate-passoff says it read. */
export function rememberCalls(dealId, resp) {
  if (resp && Array.isArray(resp.callsUsed)) lastUsed.set(String(dealId), { keys: resp.callsUsed, label: resp.callsLabel || '' });
  else lastUsed.delete(String(dealId));
}

/** "Drafted from 3 calls: Dec 9, Dec 12, Dec 16" under a cold-call draft made from more than one call. */
export function renderCallsUsed(deal) {
  const u = lastUsed.get(String(deal.id));
  if (!u || !u.label || u.keys.length < 2) return '';
  return `<div style="font-size:11px;color:#6b7280;margin:0 0 8px 0">Drafted from <b>${esc(u.label)}</b>.</div>`;
}

function askWhich(calls) {
  return new Promise(resolve => {
    document.getElementById(OVERLAY_ID)?.remove();
    const keys = new Set(calls.map(c => c.key));
    const overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.className = 'modal-overlay';
    overlay.style.zIndex = '10050'; // above the card it was opened from
    const done = (result) => { overlay.remove(); resolve(result); };
    const paint = () => {
      overlay.querySelector('#passoff-calls-title').textContent = pickerTitle(calls, [...keys]);
      overlay.querySelector('#passoff-calls-go').disabled = keys.size === 0;
    };
    overlay.innerHTML = `<div class="modal" style="width:460px">
      <div class="modal-header"><div id="passoff-calls-title" style="font-size:15px;font-weight:700"></div></div>
      <div class="modal-body" style="padding:8px 20px">
        ${calls.map((c, i) => `<label style="display:flex;align-items:center;gap:10px;padding:8px 0;${i ? 'border-top:1px solid var(--border);' : ''}font-size:13px;cursor:pointer">
          <input type="checkbox" checked data-key="${esc(c.key)}" style="width:16px;height:16px;flex:none">
          <span>${esc(callRowLabel(c))}</span></label>`).join('')}
      </div>
      <div class="modal-footer" style="justify-content:flex-end;gap:8px">
        <button id="passoff-calls-cancel" class="btn" style="background:#f9fafb;color:#6b7280;border:1px solid #e5e7eb">Cancel</button>
        <button id="passoff-calls-go" class="btn btn-primary" style="background:#7c3aed;border-color:#7c3aed">Draft</button>
      </div></div>`;
    overlay.addEventListener('change', e => {
      const key = e.target && e.target.dataset && e.target.dataset.key;
      if (!key) return;
      if (e.target.checked) keys.add(key); else keys.delete(key);
      paint();
    });
    overlay.querySelector('#passoff-calls-cancel').onclick = () => done(null);
    overlay.querySelector('#passoff-calls-go').onclick = () => done(calls.filter(c => keys.has(c.key)).map(c => c.key));
    overlay.onmousedown = e => { overlay._downOnBackdrop = (e.target === overlay); };
    overlay.onclick = e => { if (e.target === overlay && overlay._downOnBackdrop) done(null); };
    document.body.appendChild(overlay);
    paint();
  });
}

/** Transcribe the calls that need it, together, waiting at most TRANSCRIBE_WAIT_MS. Never throws: a call that
 *  cannot be transcribed is drafted without its transcript. */
async function transcribeFirst(calls, keys) {
  const jobs = callsToTranscribe(calls, keys).map(c => {
    const req = transcribeRequest(c.key);
    if (!req) return null;
    return invokeEdgeFunctionAsUser(req.fn, req.body).catch(e => console.warn('[passoff-calls] no transcript for', c.key, e && e.message));
  }).filter(Boolean);
  if (!jobs.length) return;
  await Promise.race([Promise.all(jobs), new Promise(r => setTimeout(r, TRANSCRIBE_WAIT_MS))]);
}

/**
 * Before a draft. Returns:
 *   { cancelled: true }  the box was closed: draft nothing;
 *   { keys: null }       one call or none: draft the usual way;
 *   { keys: [...] }      draft from these conversations (their transcripts are ready where they could be made).
 * `extra` = the email lead's call/email switch, so the server asks only when the draft comes from a call.
 */
export async function chooseCalls(dealId, clientName, extra = {}) {
  let list;
  try {
    list = await invokeEdgeFunction('generate-passoff', { dealId, clientId: clientIdOf(clientName), clientName, mode: 'calls', ...extra });
  } catch (e) {
    console.warn('[passoff-calls] could not list the calls, drafting the usual way', e && e.message);
    return { keys: null };
  }
  const calls = list && Array.isArray(list.calls) ? list.calls : [];
  if (!calls.length) return { keys: null };
  let keys = calls.map(c => c.key);
  if (list.ask) {
    keys = await askWhich(calls);
    if (!keys) return { cancelled: true };
  }
  await transcribeFirst(calls, keys);
  return { keys };
}
