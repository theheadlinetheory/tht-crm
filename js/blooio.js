// ═══════════════════════════════════════════════════════════
// BLOOIO — In-CRM texting via Blooio API (thread viewer + send)
// ═══════════════════════════════════════════════════════════
import { isSdr } from './auth.js?v=20261228035945';
import { state, pendingWrites } from './app.js?v=20261228035945';
import { showToast, sbCreateActivity, sbUpdateDeal, camelToSnake } from './api.js?v=20261228035945';
import { uid, getToday, esc, applyTemplate } from './utils.js?v=20261228035945';
import { refreshModal } from './render.js?v=20261228035945';
import { SEQUENCE_TEMPLATES, CLIENT_LEAD_TEMPLATES } from './config.js?v=20261228035945';
import { invokeEdgeFunctionAsUser } from './edge-auth.js?v=20261228035945';
import { findClientForDeal } from './client-info.js?v=20261228035945';

let cachedFromNumber = null;

// Every Blooio call goes through the staff-only blooio-proxy edge function, which
// holds the API key as a secret. The key used to ship in config.js, so anyone could
// read our SMS threads and text as THT (audit A2#8, Tim 2026-11-13).
// The proxy answers Blooio's own errors as { ok:false, upstream_status, upstream_body },
// which is reshaped here into the fetch-like { ok, status, text(), json() } the code below used.
async function blooio(action, payload = {}){
  const r = await invokeEdgeFunctionAsUser('blooio-proxy', { action, ...payload });
  const status = r.ok ? 200 : (r.upstream_status || 500);
  const raw = r.ok ? JSON.stringify(r.data ?? null) : String(r.upstream_body || '');
  return { ok: !!r.ok, status, text: async () => raw, json: async () => (r.ok ? r.data : JSON.parse(raw)), answer: r };
}

function formatE164(phone){
  const digits = String(phone).replace(/\D/g, '');
  if(digits.length === 10) return '+1' + digits;
  if(digits.length === 11 && digits[0] === '1') return '+' + digits;
  return '+' + digits;
}

export function formatDisplay(phone){
  const digits = String(phone).replace(/\D/g, '');
  if(digits.length === 10) return '(' + digits.slice(0,3) + ') ' + digits.slice(3,6) + '-' + digits.slice(6);
  if(digits.length === 11 && digits[0] === '1') return '(' + digits.slice(1,4) + ') ' + digits.slice(4,7) + '-' + digits.slice(7);
  return phone;
}

function formatTime(ts){
  if(!ts) return '';
  const d = new Date(ts);
  if(isNaN(d.getTime())) return '';
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const isYesterday = d.toDateString() === yesterday.toDateString();
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if(isToday) return time;
  if(isYesterday) return 'Yesterday ' + time;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' ' + time;
}

async function getFromNumber(){
  if(cachedFromNumber) return cachedFromNumber;
  try {
    const res = await blooio('numbers');
    if(!res.ok){
      console.error('[Blooio] /me/numbers returned', res.status, await res.text().catch(()=>''));
      throw new Error('Failed to fetch numbers');
    }
    const data = await res.json();
    console.log('[Blooio] /me/numbers response:', JSON.stringify(data));
    const numbers = data.numbers || data;
    if(Array.isArray(numbers) && numbers.length > 0){
      cachedFromNumber = numbers[0].phone_number || numbers[0].number || numbers[0];
      console.log('[Blooio] Using from-number:', cachedFromNumber);
      return cachedFromNumber;
    }
  } catch(e){
    console.warn('[Blooio] Could not fetch from-number:', e);
  }
  return null;
}

async function fetchThread(phone){
  const e164 = formatE164(phone);
  try {
    // NOTE: Blooio's endpoint only accepts `limit` and `offset`; the proxy sends limit=50.
    const res = await blooio('thread', { phone: e164 });
    if(!res.ok){
      if(res.status === 404) return []; // No conversation yet
      throw new Error('Failed to load messages (HTTP ' + res.status + '): ' + (await res.text().catch(()=>'')).slice(0, 200));
    }
    const data = await res.json();
    const messages = data.messages || data.data || data;
    if(!Array.isArray(messages)) return [];
    // Reverse so oldest first
    return messages.reverse();
  } catch(e){
    console.warn('[Blooio] Thread fetch error:', e);
    return [];
  }
}

// `claim` (optional): { sendKey, sendKind, dealId, resend, resendReason }. With a sendKey the server sends this text
// once however many times it is asked (two tabs, a retry) and answers a repeat with alreadySent; see booking-sms.js.
export async function sendBlooioText(phone, message, claim){
  const e164 = formatE164(phone);
  const fromNumber = await getFromNumber();
  if(!fromNumber) throw new Error('No Blooio number linked. Go to Blooio dashboard → Numbers tab and link a number to this API key.');
  const body = { text: message, from_number: fromNumber };

  console.log('[Blooio] Sending to', e164, 'from', fromNumber, 'body:', JSON.stringify(body));
  const res = await blooio('send', { phone: e164, text: body.text, from_number: body.from_number, ...(claim || {}) });

  if(!res.ok){
    const errText = await res.text().catch(() => '');
    console.error('[Blooio] Send failed:', res.status, errText);
    let errMsg = '', code = '';
    try {
      const parsed = JSON.parse(errText);
      code = parsed.code || '';
      errMsg = parsed.message || parsed.error || parsed.detail || '';
      if(parsed.error && parsed.message && parsed.error !== parsed.message) errMsg = parsed.error + ': ' + parsed.message;
    } catch(_){}
    if(res.status === 429 || /limit|quota|rate/i.test(errMsg)) errMsg = 'Daily new contact limit reached — try again tomorrow or upgrade Blooio plan';
    // An earlier attempt that did not finish cleanly: only a person says send again.
    if(code === 'send_unsure' && isSdr()) errMsg += ' Ask an admin in Slack to check it and send it again.';
    else if(code === 'send_unsure' && claim && !claim.retryUnsure && confirm(errMsg + '\n\nSend it again?')){
      return sendBlooioText(phone, message, { ...claim, retryUnsure: true });
    }
    throw new Error(errMsg || 'Send failed (HTTP ' + res.status + '): ' + (errText||'').slice(0, 200));
  }
  // A claimed send also says whether the text went out now or had already gone (nothing sent this time).
  if(claim && claim.sendKey){
    const a = res.answer || {};
    return { data: a.data ?? null, alreadySent: a.alreadySent === true, sentAt: a.sentAt || null, warning: a.warning || '' };
  }
  return await res.json();
}

function renderMessages(messages, containerEl){
  if(!messages || messages.length === 0){
    containerEl.innerHTML = '<div style="text-align:center;padding:40px 20px;color:#9ca3af;font-size:13px">No messages yet.<br>Send the first text below.</div>';
    return;
  }
  let html = '';
  for(const msg of messages){
    // Determine direction: "outbound"/"sent" = us, "inbound"/"received" = them
    const dir = msg.direction || msg.type || '';
    const isOutbound = /outbound|sent/i.test(dir);
    const text = esc(msg.text || msg.body || msg.message || '');
    const time = formatTime(msg.time_sent || msg.timestamp || msg.created_at || msg.sent_at);
    if(!text) continue;

    if(isOutbound){
      html += '<div style="display:flex;justify-content:flex-end;margin-bottom:8px">'
        + '<div style="max-width:80%;background:#059669;color:#fff;padding:8px 12px;border-radius:12px 12px 2px 12px;font-size:13px;line-height:1.4">'
        + text
        + '<div style="font-size:10px;opacity:.7;margin-top:3px;text-align:right">' + time + '</div>'
        + '</div></div>';
    } else {
      html += '<div style="display:flex;justify-content:flex-start;margin-bottom:8px">'
        + '<div style="max-width:80%;background:#f3f4f6;color:#111;padding:8px 12px;border-radius:12px 12px 12px 2px;font-size:13px;line-height:1.4">'
        + text
        + '<div style="font-size:10px;color:#9ca3af;margin-top:3px">' + time + '</div>'
        + '</div></div>';
    }
  }
  containerEl.innerHTML = html;
  // Scroll to bottom
  containerEl.scrollTop = containerEl.scrollHeight;
}

export function openBlooioModal(dealId, phoneField){
  const deal = state.deals.find(d => d.id === dealId);
  if(!deal) return;
  const phone = phoneField === 'mobilePhone' ? (deal.mobilePhone || deal.phone) : (deal.phone || deal.mobilePhone);
  if(!phone){ showToast('No phone number on this deal', 'error'); return; }

  // Clear reply/text highlights when opening thread
  const blooioClear = {};
  if(deal.hasNewReply){ deal.hasNewReply=false; blooioClear.has_new_reply=false; }
  if(deal.hasNewText){ deal.hasNewText=false; blooioClear.has_new_text=false; }
  if(Object.keys(blooioClear).length){
    pendingWrites.value++;
    sbUpdateDeal(deal.id, blooioClear)
      .catch(e => console.error('Clear reply flag failed:', e))
      .finally(() => { pendingWrites.value--; });
  }

  // Remove existing modal if any
  const existing = document.getElementById('blooio-modal');
  if(existing) existing.remove();

  const contactName = deal.contact || deal.company || 'Unknown';
  const displayPhone = formatDisplay(phone);

  const modal = document.createElement('div');
  modal.id = 'blooio-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:100000;display:flex;align-items:center;justify-content:center';
  modal.innerHTML = `
    <div style="background:#fff;border-radius:12px;width:560px;max-width:92vw;box-shadow:0 20px 60px rgba(0,0,0,.3);overflow:hidden;display:flex;flex-direction:column;max-height:90vh">
      <div style="padding:14px 20px;background:#059669;color:#fff;display:flex;align-items:center;justify-content:space-between;flex-shrink:0">
        <div>
          <div style="font-weight:700;font-size:15px">Text — ${esc(contactName)}</div>
          <div style="font-size:12px;opacity:.85">${esc(displayPhone)}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <button id="blooio-refresh" title="Refresh" style="background:none;border:none;color:#fff;font-size:16px;cursor:pointer;padding:2px 4px;opacity:.8">&#x21bb;</button>
          <button id="blooio-close" style="background:none;border:none;color:#fff;font-size:20px;cursor:pointer;padding:0 4px">&times;</button>
        </div>
      </div>
      <div id="blooio-thread" style="flex:1;overflow-y:auto;padding:16px;min-height:280px;max-height:60vh;background:#fafafa">
        <div style="text-align:center;padding:40px;color:#9ca3af;font-size:13px">Loading messages...</div>
      </div>
      <div style="border-top:1px solid #e5e7eb;padding:12px 16px;background:#fff;flex-shrink:0">
        <div id="blooio-tpl-row" style="display:flex;gap:6px;margin-bottom:8px">
          <select id="blooio-seq" style="flex:1;padding:7px 10px;border:1px solid #d1d5db;border-radius:6px;font-size:12px;font-family:inherit;color:#6b7280;background:#fff">
            <option value="">Sequence...</option>
          </select>
          <select id="blooio-tpl" style="flex:1;padding:7px 10px;border:1px solid #d1d5db;border-radius:6px;font-size:12px;font-family:inherit;color:#6b7280;background:#fff" disabled>
            <option value="">Template...</option>
          </select>
        </div>
        <div style="display:flex;gap:8px;align-items:flex-end">
          <textarea id="blooio-msg" rows="5" placeholder="Type a message..." style="flex:1;padding:10px 14px;border:1px solid #d1d5db;border-radius:8px;font-size:13px;font-family:inherit;resize:vertical;box-sizing:border-box;min-height:100px;max-height:200px"></textarea>
          <button id="blooio-send" style="padding:8px 16px;background:#059669;color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer;flex-shrink:0;height:36px">Send</button>
        </div>
        <div id="blooio-error" style="color:#dc2626;font-size:11px;margin-top:4px;display:none"></div>
      </div>
    </div>`;
  document.body.appendChild(modal);

  const threadEl = document.getElementById('blooio-thread');
  const msgEl = document.getElementById('blooio-msg');
  const seqSelect = document.getElementById('blooio-seq');
  const tplSelect = document.getElementById('blooio-tpl');

  const isAcq = deal.pipeline === 'Acquisition';
  const isClient = deal.pipeline === 'Client';
  const sequences = isAcq ? (state.savedSettings?.sequence_templates || SEQUENCE_TEMPLATES)
    : isClient ? CLIENT_LEAD_TEMPLATES : [];
  const client = isClient ? findClientForDeal(deal) : null;
  const clientName = client?.name || '';
  const clientFirst = client?.contactFirstName || '';
  if(sequences.length){
    sequences.forEach((seq, i) => {
      const opt = document.createElement('option');
      opt.value = i;
      opt.textContent = seq.label;
      seqSelect.appendChild(opt);
    });
    seqSelect.style.color = '#374151';
  } else {
    document.getElementById('blooio-tpl-row').style.display = 'none';
  }

  function populateTemplates(seqIdx){
    tplSelect.innerHTML = '<option value="">Template...</option>';
    if(isNaN(seqIdx) || !sequences[seqIdx]){ tplSelect.disabled = true; tplSelect.style.color = '#6b7280'; return; }
    sequences[seqIdx].templates.forEach((t, i) => {
      const opt = document.createElement('option');
      opt.value = i;
      opt.textContent = t.name;
      tplSelect.appendChild(opt);
    });
    tplSelect.disabled = false;
    tplSelect.style.color = '#374151';
  }

  seqSelect.onchange = () => { populateTemplates(parseInt(seqSelect.value)); msgEl.value = ''; };
  tplSelect.onchange = async () => {
    const si = parseInt(seqSelect.value), ti = parseInt(tplSelect.value);
    if(isNaN(si) || isNaN(ti) || !sequences[si]?.templates?.[ti]) return;
    let text = applyTemplate(sequences[si].templates[ti].body, deal, clientName, clientFirst);
    msgEl.value = text;
    msgEl.focus();
    if(text.includes('TIME')){
      try {
        // Signed-in user's token, not the anon key: suggest-times is staff-only now (A2#18, 2026-11-13).
        const data = await invokeEdgeFunctionAsUser('suggest-times', {});
        if(data.ok && data.slot1){
          const s1 = data.slot1, s2 = data.slot2 || data.slot1;
          text = text.replace(
            /(?:today|tomorrow|DAY)\s+at\s+TIME\s+or\s+(?:today|tomorrow|DAY)\s+at\s+TIME/gi,
            `${s1.day} at ${s1.time} or ${s2.day} at ${s2.time}`
          );
          msgEl.value = text;
        }
      } catch(e){ console.warn('suggest-times failed:', e); }
    }
  };

  if(isClient && sequences.length === 1){
    seqSelect.value = 0;
    populateTemplates(0);
  } else {
    const stageToSeq = { 'Initial Response':'follow-up', 'Follow-up':'follow-up', 'Discovery Scheduled':'pre-call-nurture', 'Demo Scheduled':'pre-call-nurture' };
    const autoId = stageToSeq[deal.stage];
    if(autoId){
      const idx = sequences.findIndex(s => s.id === autoId);
      if(idx >= 0){ seqSelect.value = idx; populateTemplates(idx); }
    }
  }

  // Load conversation thread
  fetchThread(phone).then(messages => {
    renderMessages(messages, threadEl);
  });

  // Focus compose
  msgEl.focus();

  // Refresh button
  document.getElementById('blooio-refresh').onclick = () => {
    threadEl.innerHTML = '<div style="text-align:center;padding:20px;color:#9ca3af;font-size:12px">Refreshing...</div>';
    fetchThread(phone).then(messages => renderMessages(messages, threadEl));
  };

  // Close handlers
  document.getElementById('blooio-close').onclick = () => modal.remove();
  let mouseDownTarget = null;
  modal.onmousedown = (e) => { mouseDownTarget = e.target; };
  modal.onmouseup = (e) => { if(e.target === modal && mouseDownTarget === modal) modal.remove(); mouseDownTarget = null; };

  // Enter to send (Shift+Enter for newline)
  msgEl.onkeydown = (e) => {
    if(e.key === 'Enter' && !e.shiftKey){
      e.preventDefault();
      document.getElementById('blooio-send').click();
    }
  };

  // Send handler
  document.getElementById('blooio-send').onclick = async () => {
    const errEl = document.getElementById('blooio-error');
    const sendBtn = document.getElementById('blooio-send');
    const message = msgEl.value.trim();
    if(!message){ errEl.textContent = 'Enter a message'; errEl.style.display = ''; return; }

    sendBtn.disabled = true;
    sendBtn.textContent = '...';
    errEl.style.display = 'none';

    try {
      await sendBlooioText(phone, message);
      msgEl.value = '';

      // Auto-create activity
      const subject = message.length > 50 ? message.substring(0, 50) + '...' : message;
      pendingWrites.value++;
      sbCreateActivity(camelToSnake({
        id: uid(), dealId, type: 'Text', subject: 'Blooio: ' + subject,
        dueDate: getToday(), done: true, completedAt: new Date().toISOString()
      })).catch(e => console.error('Create activity failed:', e)).finally(() => { pendingWrites.value--; });

      // Refresh thread to show sent message. Blooio can take a moment to index
      // it, so re-poll a couple of times until the new text shows up.
      (async () => {
        for(let i = 0; i < 4; i++){
          const messages = await fetchThread(phone);
          if(!document.getElementById('blooio-modal')) return; // modal closed
          renderMessages(messages, threadEl);
          if(messages.some(m => (m.text || m.body || m.message || '') === message)) return;
          await new Promise(r => setTimeout(r, 1200));
        }
      })();

      // Refresh deal modal if open
      if(state.selectedDeal && state.selectedDeal.id === dealId) refreshModal();

    } catch(e){
      console.error('[Blooio] Send error:', e);
      errEl.textContent = e.message || 'Failed to send text. Check browser console.';
      errEl.style.display = '';
    }
    sendBtn.disabled = false;
    sendBtn.textContent = 'Send';
  };
}

// Expose to inline HTML handlers
window.openBlooioModal = openBlooioModal;
