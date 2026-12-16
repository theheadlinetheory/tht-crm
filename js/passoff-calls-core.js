// ═══════════════════════════════════════════════════════════
// PASSOFF CALLS (pure part) — which conversations a pass-off is drafted from
// ═══════════════════════════════════════════════════════════
//
// A lead can be spoken to on several calls before the pass-off: a cold call on the Sales Dialer, then callbacks
// from the card's orange Call button (Aidan, 2026-12-16). generate-passoff (mode 'calls') lists the
// conversations; with two or more the card asks which ones Claude should read, all ticked. No DOM in here, so
// node can test it (passoff-calls-core.test.mjs).

const s = v => (v === null || v === undefined ? '' : String(v));

export function fmtCallLength(seconds) {
  const n = Math.max(0, Math.trunc(Number(seconds)) || 0);
  const m = Math.floor(n / 60), r = n % 60;
  return m ? `${m}m ${String(r).padStart(2, '0')}s` : `${r}s`;
}

export function callDay(at) {
  const d = new Date(at);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** One picker row: "Dec 16 · 7m 13s · Callback · Ioannis". */
export function callRowLabel(c) {
  const kind = c.source === 'sales_dialer' ? 'Sales Dialer' : c.inbound ? 'Lead called in' : 'Callback';
  return [callDay(c.at), fmtCallLength(c.seconds), kind, s(c.agent).trim(), c.booked ? s(c.disposition).trim() : '']
    .filter(Boolean).join(' · ');
}

/** The box's title for the ticked calls: "Draft pass-off from 3 calls: Dec 9, Dec 12, Dec 16" (oldest first). */
export function pickerTitle(calls, keys) {
  const on = new Set(keys);
  const used = calls.filter(c => on.has(c.key)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (!used.length) return 'Draft pass-off from which calls?';
  return `Draft pass-off from ${used.length} call${used.length === 1 ? '' : 's'}: ${used.map(c => callDay(c.at)).join(', ')}`;
}

/** The calls to send for speech-to-text before drafting: used, recorded, no transcript yet. */
export function callsToTranscribe(calls, keys) {
  const on = keys ? new Set(keys) : null;
  return calls.filter(c => (!on || on.has(c.key)) && c.recorded && !c.hasTranscript);
}

/** "sd:123" → the function that transcribes it and its call id. */
export function transcribeRequest(key) {
  const [src, id] = s(key).split(':');
  const callId = Number(id);
  if (!Number.isFinite(callId)) return null;
  if (src === 'sd') return { fn: 'cold-call-sync', body: { action: 'transcribe', call_id: callId } };
  if (src === 'jc') return { fn: 'deal-call-transcribe', body: { call_id: callId } };
  return null;
}
