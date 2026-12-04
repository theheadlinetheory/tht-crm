#!/usr/bin/env node
// Unit tests for js/calling-now.js — the "who is calling now" strip on Cold Calling (managers only).
// Run: node scripts/test-calling-now.mjs
import assert from 'node:assert/strict';

process.env.TZ = 'America/New_York'; // times render in the viewer's zone; pin it so the expected clocks are stable

globalThis.document = { createElement: () => { let t = ''; return {
  set textContent(v) { t = String(v); }, get innerHTML() { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); } }; } };
globalThis.window = globalThis;
const { renderCallingNow, renderCallingTab, dialAgeTier } = await import('../js/calling-now.js');

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};

// 2026-12-02 is EST (UTC−5).
const at = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return Date.parse(`2026-12-02T${String(h + 5).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`); };
const c = (email, hhmm, campaign) => ({ agent_email: email, calledAt: new Date(at(hhmm)).toISOString(), durationS: 30, campaign });
const I = 'contact@theheadlinetheory.com', M = 'marcell@x.com';
const names = new Map([[I, 'Ioannis Serafeim'], [M, 'Marcell']]);
const acqCalls = [c(I, '9:30', 'Acquisition - DC Landscaping - List 1'), c(I, '9:40', 'Acquisition - DC Landscaping - List 1')].map((x) => ({ ...x, kind: 'acquisition' }));
const clientCalls = [c(M, '8:00', 'Woodys - Housing')].map((x) => ({ ...x, kind: 'client' }));

test('calling chip: pulsing dot, name, minutes ago; hover has campaign, dials since start, last dial', () => {
  const html = renderCallingNow({ clientCalls, acqCalls, names, nowMs: at('9:43'), admin: true });
  assert.match(html, /title="Calling now · acquisition: Acquisition - DC Landscaping - List 1 · 2 dials since 9:30 AM · last dial 9:40 AM"><span class="cn-dot cn-live"><\/span><b>Ioannis Serafeim<\/b> <span class="cn-ago">Acquisition - DC Landscaping - List 1 · 3m ago<\/span>/);
});

test('not calling chip: colour by age; hover has kind, campaign and last dial', () => {
  const html = renderCallingNow({ clientCalls, acqCalls, names, nowMs: at('9:43'), admin: true });
  assert.match(html, /title="Not calling · client: Woodys - Housing · last run: 1 dial from 8:00 AM · last dial 8:00 AM"><span class="cn-dot cn-orange"><\/span><b>Marcell<\/b> <span class="cn-ago">Woodys - Housing · 1h 43m ago<\/span>/);
  assert.ok(html.indexOf('Ioannis') < html.indexOf('Marcell'), 'calling first');
});

test('non-admins see acquisition only', () => {
  const html = renderCallingNow({ clientCalls, acqCalls, names, nowMs: at('9:43'), admin: false });
  assert.ok(!html.includes('Marcell'));
  assert.ok(html.includes('Ioannis'));
});

test('nothing when no one dialed today', () => {
  assert.equal(renderCallingNow({ clientCalls, acqCalls, names, nowMs: at('9:43') + 864e5, admin: true }), '');
});

test('an unknown login shows its email', () => {
  const html = renderCallingNow({ clientCalls: [], acqCalls, names: new Map(), nowMs: at('9:43'), admin: true });
  assert.ok(html.includes(I));
});

// Badge on the Cold Calling nav tab: pulsing dot while anyone is calling + when the latest dial was.
const tab = (nowMs, admin = true) => renderCallingTab({ clientCalls, acqCalls, names, nowMs, admin });

test('tab: just the dot (pulsing while someone is calling); hover names who and when', () => {
  const html = tab(at('9:43'));
  assert.match(html, /<span class="cn-dot cn-live"><\/span><\/span>$/);
  assert.match(html, /title="Calling now: Ioannis Serafeim · last dial 9:40 AM \(Ioannis Serafeim\)"/);
});

test('tab: dot colour by the latest dial when no one is calling, no text', () => {
  assert.match(tab(at('10:30')), /<span class="cn-dot cn-yellow"><\/span><\/span>$/);
  assert.match(tab(at('11:00')), /<span class="cn-dot cn-orange"><\/span><\/span>$/);
  assert.match(tab(at('11:00')), /title="No one calling · last dial 9:40 AM \(Ioannis Serafeim\)"/);
});

test('tab: nothing when no one dialed today; non-admins ignore client dials', () => {
  assert.equal(tab(at('9:43') + 864e5), '');
  assert.equal(renderCallingTab({ clientCalls, acqCalls: [], names, nowMs: at('9:43'), admin: false }), '');
});

test('dot colour by minutes since last dial: live <5, yellow <60, orange <180, red after', () => {
  assert.deepEqual([0, 5, 6, 59, 60, 179, 180, 600].map(dialAgeTier), ['live', 'live', 'yellow', 'yellow', 'orange', 'orange', 'red', 'red']);
  const html = renderCallingNow({ clientCalls, acqCalls, names, nowMs: at('11:05'), admin: true });
  assert.match(html, /cn-red"><\/span><b>Marcell<\/b> <span class="cn-ago">Woodys - Housing · 3h 5m ago<\/span>/);
});

test('rostered SDR with no dials today shows grey "no dials yet today" (admins)', () => {
  const html = renderCallingNow({ clientCalls: [], acqCalls, names, nowMs: at('9:43'), admin: true, roster: [I, M] });
  assert.match(html, /<span class="cn-dot"><\/span><b>Marcell<\/b> <span class="cn-ago">no dials today<\/span>/);
  assert.equal((html.match(/Ioannis Serafeim/g) || []).length, 1, 'a rostered SDR who dialed is not listed twice');
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
