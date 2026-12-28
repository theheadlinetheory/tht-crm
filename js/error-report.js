// ═══════════════════════════════════════════════════════════
// ERROR REPORT — failures in one person's browser, recorded where someone else can see them
// ═══════════════════════════════════════════════════════════
// A failed save used to be one toast for 5 seconds and nothing else. reportError() writes a row to client_errors
// (insert-only for signed-in CRM users; admins read it). It never throws and never blocks the caller.
//
// What goes in: the kind of failure, the error's message (its reportAs instead, when the message can name someone) and code, the screen, and a small context of ids and
// operation names. What never goes in: tokens, email bodies, or a lead's contact details — scrub() removes anything
// that looks like an email address, a phone number or a token, and long text is cut.
// Limits per tab: MAX_PER_MINUTE a minute, MAX_PER_TAB in all, and the same failure only once a minute.
//
// createReporter is import-free so node can test it (scripts/test-error-report.mjs); the default reporter at the
// bottom loads the Supabase client only when it first has something to send.

export const MAX_PER_MINUTE = 10;
export const MAX_PER_TAB = 200;
export const SAME_ERROR_MS = 60000;
export const MAX_MESSAGE = 500;
const MAX_CONTEXT_KEYS = 12, MAX_CONTEXT_VALUE = 120;

/** Strip what must never be stored: email addresses, phone-like numbers, tokens. */
export function scrub(text, max = MAX_MESSAGE) {
  return String(text == null ? '' : text)
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[token]')
    .replace(/\b(?:sk|pk|rk|sb|key)[_-][A-Za-z0-9_-]{12,}/gi, '[token]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\+?\d[\d\s().-]{8,}\d/g, '[number]')
    // Quoted text can be a company or person's name; a table or constraint name is kept.
    .replace(/"(?![a-z0-9_.]+")[^"\n]*"/g, '"[value]"')
    .slice(0, max);
}

/** Context = a flat object of short ids and names. Anything else is dropped. */
export function cleanContext(context) {
  const out = {};
  if (!context || typeof context !== 'object') return out;
  for (const [k, v] of Object.entries(context).slice(0, MAX_CONTEXT_KEYS)) {
    if (v == null) continue;
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = scrub(v, MAX_CONTEXT_VALUE);
  }
  return out;
}

const messageOf = (err) => {
  if (err == null) return '';
  if (typeof err === 'string') return err;
  return String(err.reportAs || err.message || err.error_description || err.error || err);
};

/**
 * send(row) → Promise; the real insert. now() and the limits can be replaced in tests.
 * report(kind, err, context) returns true when the row was handed to send, false when it was held back.
 */
export function createReporter({ send, now = Date.now, maxPerMinute = MAX_PER_MINUTE, maxPerTab = MAX_PER_TAB, sameErrorMs = SAME_ERROR_MS, base = () => ({}) }) {
  const recent = [];           // send times inside the last minute
  const lastSeen = new Map();  // kind|message → when it was last sent
  let sent = 0, dropped = 0;
  function report(kind, err, context) {
    try {
      const t = now();
      const message = scrub(messageOf(err));
      const key = String(kind) + '|' + message;
      const seen = lastSeen.get(key);
      if (seen != null && t - seen < sameErrorMs) { dropped++; return false; }
      while (recent.length && t - recent[0] >= 60000) recent.shift();
      if (sent >= maxPerTab || recent.length >= maxPerMinute) { dropped++; return false; }
      lastSeen.set(key, t);
      if (lastSeen.size > 500) lastSeen.delete(lastSeen.keys().next().value);
      recent.push(t);
      sent++;
      const ctx = cleanContext(context);
      if (err && typeof err === 'object') {
        if (err.code != null) ctx.code = scrub(err.code, 40);
        if (err.status != null && typeof err.status === 'number') ctx.status = err.status;
      }
      if (dropped) { ctx.held_back = dropped; }
      const row = { kind: scrub(kind, 60), message, context: ctx, ...base() };
      Promise.resolve().then(() => send(row)).catch(() => { /* reporting must never fail the app */ });
      return true;
    } catch (_) {
      return false;
    }
  }
  return { report, stats: () => ({ sent, dropped }) };
}

// ─── The tab's reporter ───
// The screen, without anything after the first part of the hash (a sign-in redirect carries tokens there).
function screenUrl() {
  try {
    const first = String(location.hash || '').replace(/^#/, '').split(/[/?&=]/)[0];
    return location.origin + location.pathname + (/^[a-z_]{1,40}$/.test(first) ? '#' + first : '');
  } catch (_) { return ''; }
}
function appVersion() {
  try { return new URL(import.meta.url).searchParams.get('v') || ''; } catch (_) { return ''; }
}
let _client = null;
async function sendRow(row) {
  if (!_client) _client = (await import('./supabase-client.js?v=20261231100300')).supabase;
  // user_id, role and the time are stamped by the database, never taken from the browser.
  const { error } = await _client.from('client_errors').insert(row);
  if (error) console.warn('[error report] not recorded:', error.message);
}
const _reporter = createReporter({ send: sendRow, base: () => ({ url: screenUrl(), app_version: appVersion() }) });

/** Record a failure. kind: 'write_failed', 'edge_failed', 'sync_failed', 'unhandled_error', … Never throws. */
export function reportError(kind, err, context) {
  return _reporter.report(kind, err, context);
}

/** Record crashes nobody caught. Called once at boot (app.js). */
export function installGlobalErrorReporting(target = (typeof window !== 'undefined' ? window : null)) {
  if (!target || target.__crmErrorReporting) return;
  target.__crmErrorReporting = true;
  target.addEventListener('error', (e) => {
    // A failed <script>/<img> load has no error object: nothing useful to record beyond its source.
    const where = e && e.filename ? { file: String(e.filename).split('/').pop().split('?')[0], line: e.lineno || 0 } : {};
    reportError('unhandled_error', (e && (e.error || e.message)) || 'error', where);
  });
  target.addEventListener('unhandledrejection', (e) => {
    reportError('unhandled_rejection', e && e.reason, {});
  });
}
