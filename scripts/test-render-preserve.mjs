#!/usr/bin/env node
// Unit tests for js/render-preserve.js — the capture/restore pair that keeps a
// full-page `app.innerHTML = ...` re-render from stealing what the user is
// typing. Import-free like the other tested modules, and it takes `doc` as a
// parameter so node can drive it with a stub.
// Run: node scripts/test-render-preserve.mjs
import assert from 'node:assert/strict';
import { isTextEntry, capturePreserve, restorePreserve, captureMedia, restoreMedia } from '../js/render-preserve.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};

// ── Stub DOM ──────────────────────────────────────────────
function el(opts) {
  const e = {
    id: opts.id || '',
    tagName: opts.tagName || 'INPUT',
    type: opts.type || 'text',
    value: opts.value || '',
    isContentEditable: !!opts.isContentEditable,
    focusCalls: [],
    // Chrome throws InvalidStateError when you touch selectionStart on a
    // date/number/email input — the real reason the follow-up date field
    // needs guarding.
    _selectionThrows: !!opts.selectionThrows,
    focus(o) { this.focusCalls.push(o); this._doc.activeElement = this; if (this.onfocus) this.onfocus(); },
    setSelectionRange(s, en) {
      if (this._selectionThrows) throw new Error('InvalidStateError');
      this._start = s; this._end = en;
    },
  };
  Object.defineProperty(e, 'selectionStart', {
    get() { if (this._selectionThrows) throw new Error('InvalidStateError'); return this._start ?? this.value.length; },
    configurable: true,
  });
  Object.defineProperty(e, 'selectionEnd', {
    get() { if (this._selectionThrows) throw new Error('InvalidStateError'); return this._end ?? this.value.length; },
    configurable: true,
  });
  return e;
}
function doc(els, active) {
  const d = {
    activeElement: active || null,
    scrolled: null,
    getElementById(id) { return els.find(x => x.id === id) || null; },
    defaultView: { scrollX: 0, scrollY: 0, scrollTo(x, y) { d.scrolled = [x, y]; } },
  };
  els.forEach(x => { x._doc = d; });
  return d;
}

// ── isTextEntry ───────────────────────────────────────────
test('text input is a text-entry field', () => {
  assert.equal(isTextEntry(el({ type: 'text' })), true);
});
test('date input is a text-entry field (Follow-up Date)', () => {
  assert.equal(isTextEntry(el({ type: 'date' })), true);
});
test('textarea is a text-entry field', () => {
  assert.equal(isTextEntry(el({ tagName: 'TEXTAREA', type: undefined })), true);
});
test('contenteditable is a text-entry field', () => {
  assert.equal(isTextEntry(el({ tagName: 'DIV', isContentEditable: true })), true);
});
test('checkbox is NOT a text-entry field', () => {
  assert.equal(isTextEntry(el({ type: 'checkbox' })), false);
});
test('select is NOT a text-entry field (change handlers re-render on purpose)', () => {
  assert.equal(isTextEntry(el({ tagName: 'SELECT', type: undefined })), false);
});
test('button is NOT a text-entry field', () => {
  assert.equal(isTextEntry(el({ tagName: 'BUTTON', type: undefined })), false);
});
test('null is NOT a text-entry field', () => {
  assert.equal(isTextEntry(null), false);
});

// ── capturePreserve ───────────────────────────────────────
test('captures id, value and caret of the focused note field', () => {
  const note = el({ id: 'nurture-note', value: 'Time waster' });
  note._start = 4; note._end = 4;
  const snap = capturePreserve(doc([note], note));
  assert.equal(snap.id, 'nurture-note');
  assert.equal(snap.value, 'Time waster');
  assert.equal(snap.start, 4);
  assert.equal(snap.end, 4);
});
test('captures nothing when focus is on a button', () => {
  const btn = el({ id: 'go', tagName: 'BUTTON', type: undefined });
  assert.equal(capturePreserve(doc([btn], btn)).id, null);
});
test('captures a date field whose selection API throws, without blowing up', () => {
  const date = el({ id: 'nurture-follow-up-date', type: 'date', value: '2026-05-07', selectionThrows: true });
  const snap = capturePreserve(doc([date], date));
  assert.equal(snap.id, 'nurture-follow-up-date');
  assert.equal(snap.value, '2026-05-07');
  assert.equal(snap.start, null);
});
test('captures window scroll so the page cannot jump', () => {
  const d = doc([], null);
  d.defaultView.scrollX = 12; d.defaultView.scrollY = 340;
  const snap = capturePreserve(d);
  assert.equal(snap.scrollX, 12);
  assert.equal(snap.scrollY, 340);
});

// ── restorePreserve ───────────────────────────────────────
test('re-focuses the rebuilt field WITHOUT scrolling it into view', () => {
  const before = el({ id: 'nurture-note', value: 'Time waster' });
  before._start = 4; before._end = 4;
  const snap = capturePreserve(doc([before], before));
  // Re-render: a brand-new element with the same id replaces the old one.
  const after = el({ id: 'nurture-note', value: 'Time waster' });
  const d2 = doc([after], null);
  restorePreserve(d2, snap);
  assert.equal(d2.activeElement, after, 'focus not restored');
  assert.deepEqual(after.focusCalls, [{ preventScroll: true }], 'focus() must not scroll the page');
  assert.equal(after._start, 4);
  assert.equal(after._end, 4);
});
test('restores the typed value the re-render threw away', () => {
  const before = el({ id: 'nurture-note', value: 'Time waster' });
  const snap = capturePreserve(doc([before], before));
  // renderNurtureEntryModal() rebuilds the note field empty.
  const after = el({ id: 'nurture-note', value: '' });
  const d2 = doc([after], null);
  restorePreserve(d2, snap);
  assert.equal(after.value, 'Time waster', 'typed note was lost by the re-render');
});
test('restores a picked follow-up date the re-render reset to the +90d default', () => {
  const before = el({ id: 'nurture-follow-up-date', type: 'date', value: '2026-05-07', selectionThrows: true });
  const snap = capturePreserve(doc([before], before));
  const after = el({ id: 'nurture-follow-up-date', type: 'date', value: '2026-12-07', selectionThrows: true });
  const d2 = doc([after], null);
  restorePreserve(d2, snap);
  assert.equal(after.value, '2026-05-07', 'picked date reverted to the default');
  assert.deepEqual(after.focusCalls, [{ preventScroll: true }]);
});
test('restores window scroll', () => {
  const d = doc([], null);
  d.defaultView.scrollX = 12; d.defaultView.scrollY = 340;
  const snap = capturePreserve(d);
  d.defaultView.scrollY = 0; // innerHTML swap collapsed the page
  restorePreserve(d, snap);
  assert.deepEqual(d.scrolled, [12, 340]);
});
test('no-ops when the field is gone after the re-render (modal closed)', () => {
  const before = el({ id: 'nurture-note', value: 'Time waster' });
  const snap = capturePreserve(doc([before], before));
  const d2 = doc([], null);
  assert.doesNotThrow(() => restorePreserve(d2, snap));
  assert.equal(d2.activeElement, null);
});
test('no-ops on a null snapshot', () => {
  assert.doesNotThrow(() => restorePreserve(doc([], null), null));
});
test('caret survives a focus handler that re-renders (search typed backwards)', () => {
  // The global search input's onfocus re-runs the search, which re-renders the
  // page. restore() must put the caret back BEFORE calling focus(): the nested
  // render's capture otherwise reads the fresh element's caret (0) and its
  // restore wins, so every keystroke landed at position 0 — text came out
  // backwards.
  const before = el({ id: 'search-input', value: 'hell' });
  before._start = 4; before._end = 4;
  const els = [before];
  const d = doc(els, before);
  const snap = capturePreserve(d);

  // Re-render #1 replaces the input; a parser-fresh input's caret sits at 0.
  const mid = el({ id: 'search-input', value: 'hell' });
  mid._start = 0; mid._end = 0;
  mid._doc = d;
  els[0] = mid;
  // Its focus handler re-renders again, exactly like onfocus="globalSearch(...)".
  mid.onfocus = () => {
    const nestedSnap = capturePreserve(d);
    const fresh = el({ id: 'search-input', value: 'hell' });
    fresh._start = 0; fresh._end = 0;
    fresh._doc = d;
    els[0] = fresh;
    restorePreserve(d, nestedSnap);
  };

  restorePreserve(d, snap);
  const live = d.getElementById('search-input');
  assert.equal(live._start, 4, `caret ended at ${live._start}, not 4 — typing would come out backwards`);
  assert.equal(live._end, 4);
});

test('an open deal card keeps its own scroll position across a rebuild', () => {
  const field = el({ id: 'cal-prefill-notes', tagName: 'TEXTAREA', value: 'Meet with Alita at the clubhouse' });
  const els = [field];
  const d = doc(els, field);
  let modal = { scrollTop: 640 };
  d.querySelector = sel => (sel === '.modal-overlay .modal' ? modal : null);
  const snap = capturePreserve(d);
  modal = { scrollTop: 0 };                 // innerHTML swap: a fresh .modal starts at the top
  const fresh = el({ id: 'cal-prefill-notes', tagName: 'TEXTAREA', value: 'Meet with Alita' });
  fresh._doc = d; els[0] = fresh;
  restorePreserve(d, snap);
  assert.equal(modal.scrollTop, 640, 'card jumped back to the top');
  assert.equal(fresh.value, 'Meet with Alita at the clubhouse', 'typed text was dropped');
});

test('no open card: a document without querySelector still works', () => {
  const field = el({ id: 'x', value: 'a' });
  const d = doc([field], field);
  const snap = capturePreserve(d);
  assert.equal(snap.modalScroll, null);
  restorePreserve(d, snap);
});

// ── Media: a call recording keeps playing across a rebuild ──
function audio(src, { paused = true, currentTime = 0, isConnected = true } = {}) {
  return { tagName: 'AUDIO', _src: src, paused, currentTime, isConnected, replaced: null,
    getAttribute(n) { return n === 'src' ? this._src : null; },
    replaceWith(o) { this.replaced = o; this.isConnected = false; o.isConnected = true; } };
}
const root = list => ({ querySelectorAll: () => list });

test('a playing recording is put back in place of its rebuilt copy', () => {
  const playing = audio('https://x/rec1.mp3', { paused: false, currentTime: 42 });
  const idle = audio('https://x/rec2.mp3');
  const snap = captureMedia(root([playing, idle]));
  playing.isConnected = false; idle.isConnected = false;        // innerHTML swap
  const fresh1 = audio('https://x/rec1.mp3'), fresh2 = audio('https://x/rec2.mp3');
  restoreMedia(root([fresh1, fresh2]), snap);
  assert.equal(fresh1.replaced, playing, 'the playing element was not carried over');
  assert.equal(fresh2.replaced, null, 'an untouched player was swapped for no reason');
});

test('a paused recording keeps its position too', () => {
  const half = audio('https://x/rec1.mp3', { paused: true, currentTime: 80 });
  const snap = captureMedia(root([half]));
  half.isConnected = false;
  const fresh = audio('https://x/rec1.mp3');
  restoreMedia(root([fresh]), snap);
  assert.equal(fresh.replaced, half);
});

test('a player the rebuild did not touch is left alone', () => {
  const playing = audio('https://x/rec1.mp3', { paused: false, currentTime: 5 });
  const snap = captureMedia(root([playing]));
  restoreMedia(root([playing]), snap);                           // still in the page
  assert.equal(playing.replaced, null);
});

test('the recording is gone after the rebuild: nothing is put back', () => {
  const playing = audio('https://x/rec1.mp3', { paused: false, currentTime: 5 });
  const snap = captureMedia(root([playing]));
  playing.isConnected = false;
  const other = audio('https://x/other.mp3');
  restoreMedia(root([other]), snap);
  assert.equal(other.replaced, null);
});

test('capturePreserve / restorePreserve carry the playing recording', () => {
  const playing = audio('https://x/rec1.mp3', { paused: false, currentTime: 42 });
  const d = doc([], null);
  let list = [playing];
  d.querySelectorAll = () => list;
  const snap = capturePreserve(d);
  playing.isConnected = false;
  const fresh = audio('https://x/rec1.mp3');
  list = [fresh];
  restorePreserve(d, snap);
  assert.equal(fresh.replaced, playing);
});

console.log(`\n${passed} passed`);
