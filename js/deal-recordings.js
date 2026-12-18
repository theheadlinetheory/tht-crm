// ═══════════════════════════════════════════════════════════
// DEAL-RECORDINGS — call recordings uploaded onto an acquisition card
// ═══════════════════════════════════════════════════════════
// Aidan (2026-12-18): most acquisition calls happen on his own phone and get
// recorded in Voice Memos on his Mac, so JustCall (deal_calls) never sees them.
// This section takes those files — pick them or drag them straight out of
// Voice Memos — and lists them on the card with an inline player.
//
// Staff only (RLS blocks SDRs, so the section is hidden for them too).
// Inside the deal modal, so handlers are inline onclick + window.* functions:
// the modal stops click propagation, data-action never fires there.
// The section repaints itself by id: no refreshModal(), so nothing typed
// elsewhere in the card is touched.

import { esc, jsArg, uid, svgIcon } from './utils.js?v=20261218085813';
import { isAdmin, currentUser } from './auth.js?v=20261218085813';
import { showToast } from './api.js?v=20261218085813';
import { listDealRecordings, uploadDealRecording, deleteDealRecording, recordingUrl } from './deal-recordings-api.js?v=20261218085813';

const MAX_BYTES = 200 * 1024 * 1024;   // = the bucket's file_size_limit
const AUDIO_EXT = /\.(m4a|mp3|wav|aac|caf|ogg|opus|webm|mp4|amr|flac)$/i;
// Voice Memos files often come through with no type, or audio/x-m4a.
const EXT_MIME = { m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', aac: 'audio/aac',
  caf: 'audio/x-caf', ogg: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm', amr: 'audio/amr', flac: 'audio/flac' };

const _rows = {};    // dealId -> rows (undefined = not loaded yet)
const _ui = {};      // dealId -> { loading, uploading, playing: {id, url} }

const ui = (dealId) => (_ui[dealId] ||= {});
const sectionId = (dealId) => `deal-rec-${dealId}`;

/** Staff who can see the recordings: admin and employee, never an SDR (RLS would return nothing). */
export function canSeeRecordings() {
  return isAdmin() || currentUser?.role === 'employee';
}

export function renderRecordingsSection(deal) {
  if (deal?.pipeline !== 'Acquisition' || !canSeeRecordings()) return '';
  if (_rows[deal.id] === undefined && !ui(deal.id).loading) queueMicrotask(() => load(deal.id));
  return sectionHtml(deal.id);
}

function sectionHtml(dealId) {
  const s = ui(dealId);
  const rows = _rows[dealId] || [];
  const drop = `ondragover="event.preventDefault();this.style.borderColor='#7c3aed'" ondragleave="this.style.borderColor=''"`
    + ` ondrop="event.preventDefault();this.style.borderColor='';recUpload(${jsArg(dealId)},event.dataTransfer.files)"`;
  return `<div id="${esc(sectionId(dealId))}" class="sl-info" style="margin-bottom:12px;border:1px dashed var(--border)" ${drop}>
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
      <div class="sl-info-title" style="margin:0">${svgIcon('phone', 11)} Call Recordings${rows.length ? ` (${rows.length})` : ''}</div>
      ${s.uploading
        ? `<span style="font-size:11px;color:var(--text-muted)">Uploading ${esc(s.uploading)}…</span>`
        : `<label style="padding:3px 8px;font-size:11px;font-weight:600;border:1px solid #7c3aed;border-radius:5px;background:#f5f3ff;color:#7c3aed;cursor:pointer">
            Upload <input type="file" multiple accept="audio/*,.m4a,.caf" style="display:none" onchange="recUpload(${jsArg(dealId)},this.files)">
          </label>`}
    </div>
    ${s.loading && !rows.length ? '<div style="font-size:11px;color:var(--text-muted)">Loading…</div>' : ''}
    ${!s.loading && !rows.length ? '<div style="font-size:11px;color:var(--text-muted)">Drop a Voice Memo here, or Upload.</div>' : ''}
    ${rows.map(r => rowHtml(dealId, r, s.playing)).join('')}
  </div>`;
}

function rowHtml(dealId, r, playing) {
  const isPlaying = playing?.id === r.id;
  const canDelete = isAdmin() || r.uploaded_by === currentUser?.uid;
  const meta = [fmtWhen(r.recorded_at || r.created_at), fmtDuration(r.duration_sec)].filter(Boolean).join(' · ');
  return `<div style="padding:6px 0;border-top:1px solid var(--border)">
    <div style="display:flex;align-items:center;gap:8px">
      <button class="btn" style="padding:2px 8px;font-size:11px" onclick="recPlay(${jsArg(dealId)},${jsArg(r.id)})">${isPlaying ? 'Hide' : '▶ Play'}</button>
      <div style="flex:1;min-width:0">
        <div style="font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.file_name)}">${esc(r.file_name)}</div>
        <div style="font-size:11px;color:var(--text-muted)">${esc(meta)}</div>
      </div>
      ${canDelete ? `<button class="btn" style="padding:2px 6px;font-size:11px;color:#dc2626" title="Delete recording" onclick="recDelete(${jsArg(dealId)},${jsArg(r.id)})">✕</button>` : ''}
    </div>
    ${isPlaying ? `<audio controls autoplay preload="auto" src="${esc(playing.url)}" style="width:100%;margin-top:6px;height:32px"></audio>` : ''}
  </div>`;
}

function fmtWhen(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function fmtDuration(sec) {
  if (!sec) return '';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

function repaint(dealId) {
  const el = document.getElementById(sectionId(dealId));
  if (el) el.outerHTML = sectionHtml(dealId);
}

async function load(dealId) {
  ui(dealId).loading = true;
  repaint(dealId);
  try { _rows[dealId] = await listDealRecordings(dealId); }
  catch { _rows[dealId] = []; }
  finally { ui(dealId).loading = false; repaint(dealId); }
}

function audioMime(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  return EXT_MIME[ext] || file.type || 'application/octet-stream';
}

function isAudio(file) {
  return file.type.startsWith('audio/') || AUDIO_EXT.test(file.name);
}

/** Length in whole seconds, read by the browser from the file itself; null if it can't tell. */
function readDuration(file) {
  return new Promise(resolve => {
    const a = document.createElement('audio');
    const url = URL.createObjectURL(file);
    const done = (v) => { URL.revokeObjectURL(url); resolve(v); };
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? Math.round(a.duration) : null);
    a.onerror = () => done(null);
    setTimeout(() => done(null), 8000);
    a.src = url;
  });
}

async function uploadOne(dealId, file) {
  const row = {
    deal_id: dealId,
    file_path: `${dealId}/${uid()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
    file_name: file.name,
    mime_type: audioMime(file),
    file_size: file.size,
    duration_sec: await readDuration(file),
    recorded_at: new Date(file.lastModified || Date.now()).toISOString(),
    uploaded_by: currentUser?.uid || '',
  };
  return uploadDealRecording(row, file);
}

window.recUpload = async (dealId, fileList) => {
  const files = [...(fileList || [])];
  if (!files.length || ui(dealId).uploading) return;
  let done = 0;
  for (const file of files) {
    if (!isAudio(file)) { showToast(`${file.name}: not an audio file`, 'error'); continue; }
    if (file.size > MAX_BYTES) { showToast(`${file.name} is over 200 MB`, 'error'); continue; }
    ui(dealId).uploading = file.name;
    repaint(dealId);
    try { (_rows[dealId] ||= []).unshift(await uploadOne(dealId, file)); done++; }
    catch { /* sbCall already toasted the reason */ }
  }
  ui(dealId).uploading = null;
  _rows[dealId]?.sort((a, b) => String(b.recorded_at).localeCompare(String(a.recorded_at)));
  repaint(dealId);
  if (done) showToast(`${done} recording${done > 1 ? 's' : ''} uploaded`, 'success');
};

window.recPlay = async (dealId, recId) => {
  const s = ui(dealId);
  if (s.playing?.id === recId) { s.playing = null; repaint(dealId); return; }
  const rec = (_rows[dealId] || []).find(r => r.id === recId);
  if (!rec) return;
  try { s.playing = { id: recId, url: await recordingUrl(rec.file_path) }; }
  catch { return; }
  repaint(dealId);
};

window.recDelete = async (dealId, recId) => {
  const rec = (_rows[dealId] || []).find(r => r.id === recId);
  if (!rec || !confirm(`Delete recording "${rec.file_name}"?`)) return;
  try { await deleteDealRecording(rec); }
  catch { return; }
  _rows[dealId] = _rows[dealId].filter(r => r.id !== recId);
  if (ui(dealId).playing?.id === recId) ui(dealId).playing = null;
  repaint(dealId);
  showToast('Recording deleted', 'success');
};
