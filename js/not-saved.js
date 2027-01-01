// ═══════════════════════════════════════════════════════════
// NOT SAVED — a notice that stays until the person dismisses it
// ═══════════════════════════════════════════════════════════
// One failed save used to be a toast for 5 seconds, easy to miss on a call. Each thing that was not saved gets a
// line here; the same failure again only raises its count.
import { reportError } from './error-report.js?v=20270101190000';
import { refusalWords } from './write-safety.js?v=20270101190000';

const items = new Map(); // what + why → { el, n }

function panel() {
  let el = document.getElementById('not-saved');
  if (!el) {
    el = document.createElement('div');
    el.id = 'not-saved';
    el.setAttribute('role', 'alert');
    el.style.cssText = 'position:fixed;bottom:70px;right:20px;z-index:100000;display:flex;flex-direction:column;gap:8px;max-width:360px;max-height:60vh;overflow-y:auto';
    document.body.appendChild(el);
  }
  return el;
}

/**
 * what = the thing that was being saved, as a fixed operation name ("Move card"): it is what gets recorded.
 * shown = the longer wording for the screen, which may name the company or person and is never recorded.
 */
export function notSaved(what, err, context, shown = what) {
  const why = refusalWords(err);
  reportError('write_failed', err, { op: what, ...context });
  if (typeof document === 'undefined') return;
  const key = shown + '|' + why;
  let item = items.get(key);
  if (item && item.el.isConnected) {
    item.n++;
    item.el.querySelector('b').textContent = `Not saved: ${shown} (×${item.n})`;
    return;
  }
  const el = document.createElement('div');
  el.style.cssText = 'background:#dc2626;color:#fff;padding:10px 12px;border-radius:8px;font-size:13px;box-shadow:0 4px 12px rgba(0,0,0,.3);display:flex;gap:10px;align-items:flex-start';
  const text = document.createElement('div');
  const title = document.createElement('b');
  title.textContent = 'Not saved: ' + shown;
  const detail = document.createElement('div');
  detail.textContent = why;
  text.append(title, detail);
  const close = document.createElement('button');
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Dismiss');
  close.style.cssText = 'background:none;border:none;color:#fff;font-size:14px;cursor:pointer;padding:0';
  close.onclick = () => { el.remove(); items.delete(key); };
  el.append(text, close);
  panel().appendChild(el);
  items.set(key, { el, n: 1 });
}
