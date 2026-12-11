#!/usr/bin/env node
// Unit tests for js/weekly-template.js — the pure text half of Weekly Updates
// (greeting rule + template tokens). Import-free like weekly-context.js, so
// node can load it. Run: node scripts/test-weekly-template.mjs
import assert from 'node:assert/strict';
import { weeklyGreeting, applyWeeklyTemplate, applyWeeklyGroupTemplate, weeklyGroupLabels, mergeWeeklyGroups, PPM_NOTE, DEFAULT_WEEKLY_UPDATE_TEMPLATE, WEEKLY_TOKENS } from '../js/weekly-template.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};

// ── Greeting: "Team" whenever more than one client address is on the email,
//    To or Cc alike. Only internal @theheadlinetheory.com addresses are ignored.
test('two To addresses, no Cc → Team (the 2026-09-04 bug: Denair, Landry\'s)', () => {
  assert.equal(weeklyGreeting('Dennis', 'dennisc@denairhvac.com, katrinn@denairhvac.com', []), 'Team');
});
test('one To + internal aidan@ Cc → first name', () => {
  assert.equal(weeklyGreeting('Reuven', 'reuven@clearheatingandair.com', ['aidan@theheadlinetheory.com']), 'Reuven');
});
test('one To + one external Cc → Team (pre-existing behaviour kept)', () => {
  assert.equal(weeklyGreeting('Heath', 'heath@dallaslandcare.com', ['aidan@theheadlinetheory.com', 'pdirlis@gmail.com']), 'Team');
});
test('a Cc that duplicates the To address does not double-count', () => {
  assert.equal(weeklyGreeting('Scott', 'scott@peakservicesco.com', ['Scott@PeakServicesCo.com']), 'Scott');
});
test('three To addresses → Team', () => {
  assert.equal(weeklyGreeting('Scott', 'scott@peakservicesco.com, mak@peakservicesco.com, office@peakservicesco.com', []), 'Team');
});
test('semicolon / whitespace separated To is counted per address', () => {
  assert.equal(weeklyGreeting('Chris', 'a@x.com; b@x.com', []), 'Team');
});
test('no first name and a single address → "there"', () => {
  assert.equal(weeklyGreeting('', 'a@x.com', []), 'there');
});
test('a set greeting override wins over the first name (Gorilla: one inbox, two people)', () => {
  assert.equal(weeklyGreeting('Max', 'gorillabroslawn@gmail.com', [], 'Max and Katlyn'), 'Max and Katlyn');
});
test('a set greeting override wins over Team too', () => {
  assert.equal(weeklyGreeting('Max', 'a@x.com, b@x.com', [], ' Max and Katlyn '), 'Max and Katlyn');
});
test('a blank / null override falls back to the normal rule', () => {
  assert.equal(weeklyGreeting('Max', 'a@x.com', [], '  '), 'Max');
  assert.equal(weeklyGreeting('Max', 'a@x.com, b@x.com', [], null), 'Team');
});
test('missing Cc list is tolerated', () => {
  assert.equal(weeklyGreeting('Jon', 'contact@lightninglawncare.co', undefined), 'Jon');
});

// ── {PPM_NOTE}: pay-per-meeting clients only, inline right after the stats.
const LIVE_TPL = 'Hey {CLIENT_FIRST},\n\nQuick end of week update.\n\nThis week we sent {SENT} emails, got {REPLIES} responses, and {POSITIVES} positive responses. {PPM_NOTE}\n\nHave an awesome weekend!';
const ctx = { first: 'Reuven', name: 'Clear Heating & Air, Inc.', sent: 2957, replies: 36, positives: 5, rangeLabel: 'Aug 29 – Sep 4' };

test('pay-per-meeting: the sentence follows the stats in the same paragraph', () => {
  assert.equal(applyWeeklyTemplate(LIVE_TPL, { ...ctx, ppm: true }),
    'Hey Reuven,\n\nQuick end of week update.\n\nThis week we sent 2957 emails, got 36 responses, and 5 positive responses. Still in talks with some of them to figure out meeting times.\n\nHave an awesome weekend!');
});
test('retainer: no sentence and no dangling space before the blank line', () => {
  assert.equal(applyWeeklyTemplate(LIVE_TPL, { ...ctx, first: 'Dennis', ppm: false }),
    'Hey Dennis,\n\nQuick end of week update.\n\nThis week we sent 2957 emails, got 36 responses, and 5 positive responses.\n\nHave an awesome weekend!');
});
test('PPM_NOTE is the exact requested wording', () => {
  assert.equal(PPM_NOTE, 'Still in talks with some of them to figure out meeting times.');
});
test('default template carries the token, not a hardcoded sentence; token list advertises it', () => {
  assert.ok(DEFAULT_WEEKLY_UPDATE_TEMPLATE.includes('{POSITIVES} positive responses. {PPM_NOTE}'));
  assert.ok(!DEFAULT_WEEKLY_UPDATE_TEMPLATE.includes('Still in talks'));
  assert.ok(WEEKLY_TOKENS.includes('{PPM_NOTE}'));
});
test('a template without the token renders identically for both billing models', () => {
  const tpl = 'Hey {CLIENT_FIRST}, {SENT} sent.';
  assert.equal(applyWeeklyTemplate(tpl, { ...ctx, ppm: true }), 'Hey Reuven, 2957 sent.');
  assert.equal(applyWeeklyTemplate(tpl, { ...ctx, ppm: false }), 'Hey Reuven, 2957 sent.');
});
test('every advertised token is substituted (none survive into the body)', () => {
  const tpl = WEEKLY_TOKENS.join(' | ');
  const out = applyWeeklyTemplate(tpl, { ...ctx, ppm: true });
  for (const t of WEEKLY_TOKENS) assert.ok(!out.includes(t), `${t} leaked`);
});

// ── Weekly Update Group: several locations of one customer, one email.
test('location labels drop the shared lead-in of the client names', () => {
  assert.deepEqual(weeklyGroupLabels(['Timesavers Tampa', 'Timesavers Orlando']), ['Tampa', 'Orlando']);
  assert.deepEqual(weeklyGroupLabels(['timesavers Tampa', 'Timesavers Orlando Inc']), ['Tampa', 'Orlando Inc']);
});
test('names with no shared lead-in, or one that would go blank, stay whole', () => {
  assert.deepEqual(weeklyGroupLabels(['Acme North', 'Zenith South']), ['Acme North', 'Zenith South']);
  assert.deepEqual(weeklyGroupLabels(['Timesavers', 'Timesavers Orlando']), ['Timesavers', 'Timesavers Orlando']);
});
const PARTS = [{ label: 'Tampa', sent: 4210, replies: 31, positives: 6 }, { label: 'Orlando', sent: 1050, replies: 8, positives: 2 }];
const gctx = { first: 'Joel', name: 'Timesavers', sent: 5260, replies: 39, positives: 8, rangeLabel: 'Dec 5 – Dec 11' };
test('group: one stats line per location, the meeting sentence once after them', () => {
  assert.equal(applyWeeklyGroupTemplate(LIVE_TPL, { ...gctx, ppm: true }, PARTS),
    'Hey Joel,\n\nQuick end of week update.\n\nTampa: This week we sent 4210 emails, got 31 responses, and 6 positive responses.\n\nOrlando: This week we sent 1050 emails, got 8 responses, and 2 positive responses.\n\nStill in talks with some of them to figure out meeting times.\n\nHave an awesome weekend!');
});
test('group, retainer: no meeting sentence', () => {
  const out = applyWeeklyGroupTemplate(LIVE_TPL, { ...gctx, ppm: false }, PARTS);
  assert.ok(!out.includes('Still in talks'));
  assert.ok(out.includes('Orlando: This week we sent 1050 emails, got 8 responses, and 2 positive responses.\n\nHave an awesome weekend!'));
});
test('group: a location with no sends and no replies is left out, the label stays', () => {
  const out = applyWeeklyGroupTemplate(LIVE_TPL, { ...gctx, ppm: true }, [PARTS[0], { label: 'Orlando', sent: 0, replies: 0, positives: 0 }]);
  assert.ok(out.includes('Tampa: This week we sent 4210 emails'));
  assert.ok(!out.includes('Orlando'));
});
test('group: nobody sent → every location is still listed', () => {
  const out = applyWeeklyGroupTemplate(LIVE_TPL, { ...gctx, ppm: false }, PARTS.map(p => ({ ...p, sent: 0, replies: 0, positives: 0 })));
  assert.ok(out.includes('Tampa: This week we sent 0 emails') && out.includes('Orlando: This week we sent 0 emails'));
});
test('group: a template without a stats line falls back to the combined totals', () => {
  assert.equal(applyWeeklyGroupTemplate('Hey {CLIENT_FIRST}, all good.', { ...gctx, ppm: true }, PARTS), 'Hey Joel, all good.');
});
test('group: no token survives into the body', () => {
  const out = applyWeeklyGroupTemplate(WEEKLY_TOKENS.join(' | '), { ...gctx, ppm: true }, PARTS);
  for (const t of WEEKLY_TOKENS) assert.ok(!out.includes(t), `${t} leaked`);
});

// ── Merging the rows of one group into one email row.
const mk = (name, o = {}) => ({ name, group: '', to: 'x@y.com', threadFound: false, sent: 0, replies: 0, positives: 0, campaigns: [],
  ctx: { meetings: [], passed: [], work: [], swcl: [], checkins: { had: [], upcoming: [] }, errors: [], unmatched: false }, ...o });
test('merge: two locations become one row on the existing thread, stats split per location', () => {
  const rows = [
    mk('Acme', { sent: 9 }),
    mk('Timesavers Orlando', { group: 'Timesavers', sent: 1050, replies: 8, positives: 2, campaigns: ['O1'], ctx: { ...mk('x').ctx, meetings: [{ leadName: 'B' }], unmatched: true } }),
    mk('Timesavers Tampa', { group: 'timesavers ', threadFound: true, sent: 4210, replies: 31, positives: 6, campaigns: ['T1', 'T2'], ctx: { ...mk('x').ctx, meetings: [{ leadName: 'A' }] } }),
  ];
  const out = mergeWeeklyGroups(rows);
  assert.equal(out.length, 2);
  assert.equal(out[0].name, 'Acme');
  const g = out[1];
  assert.equal(g.name, 'Timesavers Tampa');           // sends on Tampa's existing thread
  assert.equal(g.title, 'timesavers');
  assert.deepEqual(g.members, ['Timesavers Tampa', 'Timesavers Orlando']);
  assert.deepEqual(g.parts.map(p => [p.label, p.sent, p.replies, p.positives]), [['Tampa', 4210, 31, 6], ['Orlando', 1050, 8, 2]]);
  assert.deepEqual([g.sent, g.replies, g.positives], [5260, 39, 8]);
  assert.deepEqual(g.campaigns, ['T1', 'T2', 'O1']);
  assert.deepEqual(g.ctx.meetings.map(m => m.leadName), ['A', 'B']);
  assert.equal(g.ctx.unmatched, false);
});
test('merge: a group with one member in the run, and ungrouped rows, are untouched', () => {
  const rows = [mk('Timesavers Tampa', { group: 'Timesavers', sent: 5 }), mk('Acme'), mk('Zen')];
  const out = mergeWeeklyGroups(rows);
  assert.deepEqual(out, rows);
  assert.equal(out[0].parts, undefined);
});
test('merge: no thread yet → the member with a To address leads, first by name', () => {
  const out = mergeWeeklyGroups([mk('B Two', { group: 'g', to: '' }), mk('B One', { group: 'g' }), mk('B Three', { group: 'g' })]);
  assert.equal(out.length, 1);
  assert.equal(out[0].name, 'B One');
});

console.log(`\n${passed} passed${process.exitCode ? ' — with FAILURES' : ''}`);
