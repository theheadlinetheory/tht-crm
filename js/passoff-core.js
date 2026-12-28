// ═══════════════════════════════════════════════════════════
// PASSOFF CORE — the pass-off panel's decisions, with no imports so node can test them
// ═══════════════════════════════════════════════════════════
// "Draft pass-off with Claude" worked for two leads, then on the third the click did nothing, and
// "Send pass-off to client" did nothing either (Tim, 2026-11-12). Any re-render (a realtime event,
// the 2-minute sync, coming back to the tab) rebuilt the card with the buttons idle while the request
// was still running: the button looked dead and a second click sent a second request.
// What is in flight now lives here, per deal + action, and every render draws the buttons from it.
// See scripts/test-passoff-core.mjs.

export const ACTIONS = ['generate', 'revise', 'send', 'gmail-draft'];

export const BUSY_LABELS = {
  generate: 'Generating…',
  revise: 'Claude is rewriting…',
  send: 'Sending…',
  'gmail-draft': 'Saving draft…',
};

// `host` is the object carrying the shared busy counter (window in the browser, C3 in the sprint
// contracts): other code holds back full re-renders and the version auto-reload while it is > 0.
export function createInFlight(host) {
  const running = new Map(); // "dealId|action" -> true
  const key = (dealId, action) => String(dealId) + '|' + action;
  return {
    has(dealId, action) { return running.has(key(dealId, action)); },
    /** Anything in flight for this deal, or for these actions only. */
    any(dealId, actions = ACTIONS) { return actions.some(a => running.has(key(dealId, a))); },
    /** The one action in flight for this deal (first found), or null. */
    current(dealId) { return ACTIONS.find(a => running.has(key(dealId, a))) || null; },
    /** false when this deal already has something in flight: the click is ignored. */
    begin(dealId, action) {
      if (this.any(dealId)) return false;
      running.set(key(dealId, action), true);
      if (host) host.__crmBusy = (host.__crmBusy || 0) + 1;
      return true;
    },
    end(dealId, action) {
      if (!running.delete(key(dealId, action))) return;
      if (host) host.__crmBusy = Math.max(0, (host.__crmBusy || 0) - 1);
    },
  };
}

// The one map the CRM uses (passoff.js + cold-call-email.js). Tests build their own with createInFlight.
export const passoffInFlight = createInFlight(typeof window !== 'undefined' ? window : null);

/** How a pass-off button draws: every button on the deal is disabled while anything runs (sending
 *  mid-rewrite would send the old text), and the one that is running says what it is doing. */
export function buttonState(inFlight, dealId, action, idleLabel) {
  const running = inFlight.current(dealId);
  if (!running) return { disabled: false, label: idleLabel };
  return { disabled: true, label: running === action ? BUSY_LABELS[action] : idleLabel };
}

/** The pass-off boxes are locked while Claude writes into them, so nothing typed there is lost
 *  (or put back over Claude's text by the keep-what-they're-typing guard on re-render). */
export function textLocked(inFlight, dealId) {
  return inFlight.any(dealId, ['generate', 'revise']);
}

const s = v => (v === null || v === undefined) ? '' : String(v);

/** What is on screen wins: the box, then the first copy of the deal that has text. */
export function onScreenText(boxValue, ...copies) {
  if (s(boxValue).trim()) return s(boxValue);
  for (const c of copies) if (s(c).trim()) return s(c);
  return '';
}

// ─── The pass-off box is the one copy (Aidan, 2026-12-02) ───
// Callers edit the pass-off, then found the Calendly notes and the "Send to client" preview still
// holding the first draft. Both now read from the pass-off box.

const INFO_LABEL = /^[ \t]*(?:Business|Website|Address|Email|Contact|Business Phone|Mobile Phone|Phone|Instructions):/im;

/** The lead-info part of a pass-off: from its first "Business:"-style line through the end of the
 *  Instructions, without the greeting paragraph, "Good luck!" or a sign-off. '' when it has none. */
export function leadInfoBlock(text) {
  const t = s(text).replace(/\r\n?/g, '\n');
  const m = INFO_LABEL.exec(t);
  if (!m) return '';
  return t.slice(m.index).replace(/\n[ \t]*Good luck!?[ \t]*(?:\n[\s\S]*)?$/i, '').trim();
}

/** What the Calendly notes become after the pass-off box changed (typed, or rewritten by Claude):
 *  its lead-info part, when that part changed. null = leave the Calendly box as it is (only the
 *  greeting changed, or the block is gone), so notes typed straight into the Calendly box stay
 *  until the pass-off's lead info is edited again. */
export function calNotesAfterEdit(before, after) {
  const block = leadInfoBlock(after);
  if (!block || block === leadInfoBlock(before)) return null;
  return block;
}

/** A new draft fills the Calendly box only when nobody typed there: it is empty, or it still holds
 *  the block from the pass-off it mirrored. */
export function calNotesUntouched(calNotes, passoffBefore, lastAuto) {
  const cur = s(calNotes).trim();
  return !cur || cur === leadInfoBlock(passoffBefore) || cur === s(lastAuto).trim();
}

// ─── A card field edited after the notes were written (Marcell, 2026-12-04) ───
// The Calendly notes and the pass-off are saved text, written once from the card. Renaming the
// contact on the card afterwards left "Contact: <old name>" in both, and the booking went out with it.

/** The card field -> its label in the lead-info block. */
export const CARD_FIELD_LABELS = { company: 'Business', website: 'Website', location: 'Address', email: 'Email', phone: 'Business Phone', contact: 'Contact', mobilePhone: 'Mobile Phone' };

/** `text` with its "<label>: <oldVal>" line now reading newVal. null = nothing to change: no such
 *  line, or it no longer starts with the card's old value (someone typed another one there on purpose). */
export function relabelInfoLine(text, label, oldVal, newVal) {
  const was = s(oldVal).trim(), now = s(newVal).trim();
  if (!label || was === now) return null;
  const t = s(text);
  const m = new RegExp('^([ \\t]*' + label + ':[ \\t]*)(.*)$', 'im').exec(t);
  if (!m) return null;
  // Claude's drafts write "Contact: Dana Reyes, Property Manager": the title after the name stays.
  const cur = m[2].trim();
  const rest = was && cur.startsWith(was) ? cur.slice(was.length) : null;
  if (cur !== was && !(rest && /^\s*[,;(|\/–—-]/.test(rest))) return null;
  return t.slice(0, m.index) + m[1].replace(/[ \t]*$/, ' ') + now + (rest || '') + t.slice(m.index + m[0].length);
}

/** What the Guest Name / Guest Email box shows after the card changed: the card's new value while the
 *  box is empty or still holds the card's old one, null when another value was typed there. */
export function prefillAfterCardEdit(saved, shownBefore, shownNow) {
  const cur = s(saved).trim();
  if (s(shownBefore).trim() === s(shownNow).trim()) return null;
  if (cur && cur !== s(shownBefore).trim()) return null;
  return s(shownNow).trim();
}

// ─── [APPOINTMENT TIME] fills itself once the meeting is booked (Aidan, 2026-12-02) ───
// A draft made before the booking carries the placeholder; the caller then booked and still had to
// type the time into the pass-off by hand.

/** generate-passoff's appointmentPhrase (cold-call.ts), kept identical: "this Friday, November 13 at
 *  1:00 PM". "this" = same Mon–Sun week as today, "next" = the week after, later dates no prefix.
 *  Date and time are the booking's own wall clock; the zone only decides what "today" is. */
export function appointmentPhrase(date, time, tz, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s(date));
  if (!m) return '';
  const appt = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  let zone = s(tz).trim() || 'America/New_York';
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { zone = 'America/New_York'; }
  const t = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now).split('-');
  const today = Date.UTC(+t[0], +t[1] - 1, +t[2]);
  const day = 86400000;
  const monday = ms => ms - ((new Date(ms).getUTCDay() + 6) % 7) * day;
  const weeks = Math.round((monday(appt) - monday(today)) / (7 * day));
  const d = new Date(appt);
  const weekday = d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  const monthDay = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
  const prefix = appt >= today && weeks === 0 ? 'this ' : weeks === 1 ? 'next ' : '';
  let phrase = `${prefix}${weekday}, ${monthDay}`;
  const tm = /^(\d{1,2}):(\d{2})/.exec(s(time));
  if (tm) {
    const h = +tm[1];
    phrase += ` at ${h % 12 || 12}:${tm[2]} ${h < 12 ? 'AM' : 'PM'}`;
  }
  return phrase;
}

/** The phrases for a deal's booking, or null when there is nothing to write: no date, no time, or
 *  marked At Your Convenience. client = the pass-off opener ("... for next Monday, December 7 at
 *  11:30 AM with ..."); lead = the confirmation ("We will stop by on Monday, December 7 at 11:30 AM"),
 *  the same without this/next, which does not read after "on". */
export function bookingPhrases(deal, now = new Date()) {
  if (!deal || s(deal.bookedFor).toUpperCase() === 'AYC') return null;
  if (!/^\d{4}-\d{2}-\d{2}/.test(s(deal.bookedDate)) || !/^\d{1,2}:\d{2}/.test(s(deal.bookedTime))) return null;
  const client = appointmentPhrase(deal.bookedDate, deal.bookedTime, deal.bookedTimezone, now);
  if (!client) return null;
  return { client, lead: client.replace(/^(?:this|next) /, '') };
}

const APPT_PLACEHOLDER = /\[APPOINTMENT TIME\]/gi;

/** Only the placeholder is replaced: a time already written in the text is never touched. */
export function fillAppointmentTime(text, phrase) {
  const t = s(text);
  return phrase ? t.replace(APPT_PLACEHOLDER, phrase) : t;
}

/** generate-passoff revise body (C1): revise what is on screen now, not the last saved copy. */
export function reviseBody(dealId, clientName, instruction, history, clientBox, leadBox) {
  const body = { dealId, clientName, mode: 'revise', instruction, history };
  if (clientBox !== null && clientBox !== undefined) {
    body.drafts = { client_message: s(clientBox), lead_message: s(leadBox) };
  }
  return body;
}

/** A 200 with no draft is a failure (C1), not a success that wipes the box. */
export function checkDraft(resp) {
  if (!resp) throw new Error('No response from server');
  if (resp.error) throw new Error(resp.error);
  if (!s(resp.instructions).trim()) throw new Error('Claude returned an empty draft — try again');
  return resp;
}

/** Our 90s abort, or the network dropping: the server may still have finished and saved. */
export function mayHaveFinished(e) {
  return !!e && (e.name === 'AbortError' || e.name === 'TypeError');
}

/** After a timeout, the deal row re-read from the database: the drafts the server saved, or null
 *  when nothing new was written (still "timed out"). `before` is the text sent / on screen. */
export function recoveredDrafts(row, before) {
  const text = s(row && row.passoff_instructions);
  if (!text.trim() || text === s(before)) return null;
  return {
    instructions: text,
    leadMessage: s(row.passoff_lead_message),
    callPoints: row.call_points === undefined ? undefined : s(row.call_points),
  };
}

export function isAlreadySent(x) {
  return !!x && (x.message === 'already_sent' || x.error === 'already_sent');
}

/** send_to_client_thread (C2). The server answers 409 already_sent when the pass-off went out
 *  before; we ask, and only then send again with resend:true. Returns null when they say no. */
export async function sendOnce(invoke, body, { confirm, clientName, sentAt, canResend = true }) {
  let resp;
  try {
    resp = await invoke(body);
    if (!isAlreadySent(resp)) return resp;
  } catch (e) {
    if (!isAlreadySent(e)) throw e;
    resp = e.body || null; // invokeEdgeFunction may attach the 409 body (S1)
  }
  // Another SDR's send is still running (send-email's claim, audit A4 #18, 2026-11-13): asking "send again?"
  // would only meet the same claim. Say what is happening instead.
  if (resp && resp.inProgress) {
    const err = new Error('already_sent'); err.inProgress = true; throw err;
  }
  const when = s((resp && resp.sentAt) || sentAt) || 'an earlier time';
  if (!canResend) throw new Error(`Already sent to ${clientName} at ${when}. Ask an admin in Slack if it needs sending again.`);
  if (!confirm(`Already sent to ${clientName} at ${when}. Send again?`)) return null;
  return invoke({ ...body, resend: true });
}

/** What the server said about a forward_to_client call. `x` is the answer, or the error invokeEdgeFunction threw
 *  (its .body carries the server's JSON). The server claims the send before emailing, so:
 *    sent          the email went out now
 *    already_sent  it went out earlier (another tab, a retry, the automatic pass-off): nothing was sent again
 *    in_progress   someone else is sending it this second
 *    cooldown      a resend was asked within 30 minutes of the last send
 *    admin_only    an SDR asked for a resend
 *    unsure        an earlier attempt may or may not have gone out: only a person can say send it again
 *    failed        anything else: not sent
 *  `message` is the server's own sentence, ready to show. */
export function forwardVerdict(x) {
  if (!x) return { kind: 'failed', sentAt: null, message: 'No response from the server' };
  const body = (x instanceof Error || x.body) ? (x.body || {}) : x;
  const code = s(body.code);
  const message = s(body.error) || s(x.message) || 'The server refused the forward';
  const sentAt = s(body.sentAt) || null;
  if (!(x instanceof Error) && body.ok !== false && !body.error) {
    return { kind: 'sent', sentAt, message: '', warning: s(body.warning) };
  }
  if (code === 'send_unsure') return { kind: 'unsure', sentAt, message };
  if (code === 'already_sent' || body.alreadySent === true) return { kind: 'already_sent', sentAt, message };
  if (code === 'send_in_progress' || body.inProgress === true) return { kind: 'in_progress', sentAt, message };
  if (code === 'resend_cooldown') return { kind: 'cooldown', sentAt, message };
  if (code === 'resend_admin_only') return { kind: 'admin_only', sentAt, message };
  return { kind: 'failed', sentAt: null, message };
}

/** forward_to_client, asking once when the server can't tell whether an earlier attempt went out.
 *  Only an OK repeats it, with retryUnsure; 'declined' = they said no. */
export const ASK_ADMIN = 'Ask an admin in Slack to check it and send it again.';

export async function forwardWithRetry(invoke, body, confirm, canResend = true) {
  const once = async b => { try { return forwardVerdict(await invoke(b)); } catch (e) { return forwardVerdict(e); } };
  const v = await once(body);
  if (v.kind !== 'unsure') return v;
  if (!canResend) return { ...v, kind: 'ask_admin', message: `${v.message} ${ASK_ADMIN}` };
  if (!confirm(v.message)) return { ...v, kind: 'declined' };
  return once({ ...body, retryUnsure: true });
}

// ─── Pass-off as a server job (passoff-run) ───
// The browser only asks the server to run it and reads the progress, so closing the tab changes nothing.

export const PASSOFF_POLL_MS = 3000;
export const PASSOFF_WAIT_MS = 60000;
export const UNSURE_QUESTION = 'The email may or may not have reached the client. Check, then send again?';
export const passoffRunning = new Set(); // deal ids with a start in progress in this tab

const unfinished = job => job.status === 'queued' || job.status === 'running';

export function passoffDelivered(resp) {
  const job = resp && resp.job;
  return !!job && (job.status === 'done' || job.steps?.archive?.status === 'done');
}

/** The status line on the card, or null when there is nothing to say. */
export function passoffCardStatus(resp) {
  const job = resp && resp.job;
  if (!job) return null;
  const needs = job.status === 'needs_attention';
  if (!needs && !resp.view?.needsPerson && !(unfinished(job) && !passoffDelivered(resp))) return null;
  const text = s(resp.view?.text);
  return text ? { text, retry: needs && !resp.view?.adminOnly } : null;
}

/** One answer from passoff-run (or the error it threw): { resp } | { refused, unsure } | { lost }.
 *  lost = no usable answer, so the server may or may not be working on it. */
function readAnswer(x) {
  if (x instanceof Error) {
    const body = x.body || {};
    const rejected = body.ok === false || x.code === 'signed_out' || (x.status >= 400 && x.status < 500);
    return rejected ? { refused: s(body.error) || x.message, unsure: body.emailUnsure === true } : { lost: true };
  }
  if (x && x.ok === false) return { refused: s(x.error) || 'The server refused the pass-off', unsure: x.emailUnsure === true };
  return x && x.ok === true ? { resp: x } : { lost: true };
}

/** start, then poll status for about a minute. One run per deal at a time.
 *  Ends as delivered / needs_attention / cancelled / still_running / refused / not_started / unknown / busy. */
export function createPassoffRunner({ invoke, confirm, sleep, now = Date.now, running = passoffRunning, canResend = () => true }) {
  const ask = async body => { try { return readAnswer(await invoke(body)); } catch (e) { return readAnswer(e instanceof Error ? e : new Error(s(e))); } };
  async function follow(dealId, { onStatus, onLost }) {
    let cur = await ask({ action: 'start', dealId });
    let deadline = now() + PASSOFF_WAIT_MS;
    let asked = false, last = null, sawNoJob = false;
    const resend = async () => {
      asked = true;
      if (!confirm(UNSURE_QUESTION)) return false;
      cur = await ask({ action: 'start', dealId, confirmResend: true });
      deadline = now() + PASSOFF_WAIT_MS;
      return true;
    };
    if (cur.lost && onLost) onLost();
    for (;;) {
      if (cur.refused !== undefined) {
        if (cur.unsure && !canResend()) return { kind: 'refused', text: `${cur.refused} ${ASK_ADMIN}` };
        if (cur.unsure && !asked && await resend()) continue;
        return { kind: 'refused', text: cur.refused };
      }
      const resp = cur.resp;
      if (resp && resp.job) {
        last = resp;
        if (onStatus) onStatus(resp);
        const text = s(resp.view?.text);
        // Delivered = the card is archived. `failed` = a step after that stopped, which the caller must show.
        if (passoffDelivered(resp)) return { kind: 'delivered', text, ...(resp.job.status === 'needs_attention' ? { failed: true } : {}) };
        if (!unfinished(resp.job)) {
          if (resp.emailUnsure && !canResend()) return { kind: 'needs_attention', text: `${text} ${ASK_ADMIN}` };
          if (resp.emailUnsure && !asked && await resend()) continue;
          return { kind: resp.job.status === 'cancelled' ? 'cancelled' : 'needs_attention', text };
        }
      } else if (resp) sawNoJob = true;
      if (now() >= deadline) {
        if (last) return { kind: 'still_running', text: s(last.view?.text) };
        return { kind: sawNoJob ? 'not_started' : 'unknown', text: '' };
      }
      await sleep(PASSOFF_POLL_MS);
      const next = await ask({ action: 'status', dealId });
      cur = next.resp ? next : {}; // a failed status read says nothing about the job: ask again
    }
  }
  return {
    async run(dealId, hooks = {}) {
      const key = String(dealId);
      if (running.has(key)) return { kind: 'busy', text: '' };
      running.add(key);
      try { return await follow(dealId, hooks); } finally { running.delete(key); }
    },
  };
}

/** Calendly's start_time as the date + time on the client's clock (their Calendly is in their zone),
 *  not the caller's browser clock. Falls back to the browser clock without a zone. */
export function zonedDateTime(iso, ianaTz) {
  const dt = new Date(iso);
  if (ianaTz) {
    try {
      const p = {};
      for (const { type, value } of new Intl.DateTimeFormat('en-CA', {
        timeZone: ianaTz, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).formatToParts(dt)) p[type] = value;
      return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
    } catch { /* unknown zone: browser clock below */ }
  }
  const pad = n => String(n).padStart(2, '0');
  return {
    date: dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate()),
    time: pad(dt.getHours()) + ':' + pad(dt.getMinutes()),
  };
}

// ─── Stopped pass-offs on the board ───
// One read per sync for every card: the ids of the deals whose pass-off stopped and needs a person.
/** Never throws. No table yet = none; any other failed read keeps what was known. */
export async function readStoppedPassoffs(client, previous) {
  try {
    const { data, error } = await client.from('passoff_jobs').select('deal_id').eq('status', 'needs_attention');
    if (error) return error.code === 'PGRST205' || error.code === '42P01' ? new Set() : previous;
    return new Set((data || []).map(r => String(r.deal_id)));
  } catch { return previous; }
}

/** Keeps the set current with an answer about one deal, between syncs. */
export function noteStoppedPassoff(ids, dealId, resp) {
  if (!resp || resp.job === undefined) return;
  if (resp.job?.status === 'needs_attention') ids.add(String(dealId));
  else ids.delete(String(dealId));
}

export function stoppedPassoffBadge(ids, dealId, staff) {
  if (!staff || !ids.has(String(dealId))) return '';
  return '<span class="passoff-stopped-badge" title="Open the card to see what happened" style="font-size:9px;font-weight:700;color:#92400e;background:#fde68a;padding:1px 5px;border-radius:3px;letter-spacing:.3px;white-space:nowrap">PASS-OFF STOPPED</span>';
}
