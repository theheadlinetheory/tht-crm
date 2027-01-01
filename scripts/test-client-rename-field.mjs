// node scripts/test-client-rename-field.mjs — the Rename field in Settings: what it asks, sends and says.
import assert from 'node:assert/strict';
import { renameClientTo, releaseName, moveCampaignTo, renameFieldHtml, campaignsHtml, OUTSIDE } from '../js/client-rename.js';

const run = async (fn, args, answers, yes = true) => {
  const calls = [], said = [], asked = [], shown = [];
  const done = await fn({ ...args, rpc: async (n, a) => { calls.push([n, a]); const r = answers.shift(); if (r instanceof Error) throw r; return r; },
    confirm: (q) => { asked.push(q); return yes; }, toast: (m, kind) => said.push([kind, m]), renamed: (...a) => shown.push(a) });
  return { done, calls, said, asked, shown };
};
const client = { id: 'c1', name: 'Acme', formerNames: ['old acme'] };

let r = await run(renameClientTo, { client, value: '  New   Acme ' }, [{ data: { ok: true, result: 'renamed', name: 'New Acme' } }]);
assert.deepEqual(r.calls, [['client_rename', { p_client_id: 'c1', p_new_name: 'New Acme', p_expected_name: 'Acme' }]]);
assert.deepEqual([r.done, r.shown], [true, [['c1', 'New Acme']]]);
assert.ok(OUTSIDE.every(o => r.asked[0].includes(o)) && /dashboard.*weekly update/.test(r.asked[0]) && /JustCall/.test(r.asked[0]), 'says what to rename outside the CRM first');

for (const value of ['', '   ', 'Acme']) assert.equal((await run(renameClientTo, { client, value }, [])).calls.length, 0);
r = await run(renameClientTo, { client, value: 'New' }, [], false);
assert.deepEqual([r.done, r.calls.length], [false, 0], 'Cancel sends nothing');
r = await run(renameClientTo, { client, value: 'New' }, [{ data: { ok: false, result: 'name_taken', message: 'Another client is called that.' } }]);
assert.deepEqual([r.done, r.shown, r.said], [false, [], [['error', 'Not renamed: Another client is called that.']]]);
r = await run(renameClientTo, { client, value: 'New' }, [{ data: null, error: { code: '42501', message: 'x' } }]);
assert.match(r.said[0][1], /Only an admin/);
r = await run(renameClientTo, { client, value: 'New' }, [new Error('Failed to fetch')]);
assert.ok(!r.done && /Reload the page to see whether/.test(r.said[0][1]), 'a lost answer is not called a failure');

// releasing a name: a second question when old archived leads hang on it
r = await run(releaseName, { client, name: 'old acme' }, [{ data: { ok: false, result: 'confirm', message: '3 archived leads' } }, { data: { ok: true, result: 'released' } }]);
assert.deepEqual([r.done, r.asked.length, r.calls.map(c => c[1].p_confirm)], [true, 2, [undefined, true]]);
r = await run(releaseName, { client, name: 'old acme' }, [{ data: { ok: false, result: 'loose_rows', message: 'Some rows' } }]);
assert.deepEqual([r.done, r.said[0][0]], [false, 'error']);
r = await run(moveCampaignTo, { campaignId: '7', from: client, to: { id: 'c2', name: 'B' } }, [{ data: { ok: true, result: 'moved' } }]);
assert.deepEqual([r.done, r.calls[0][1]], [true, { p_sl_campaign_id: '7', p_from_client_id: 'c1', p_to_client_id: 'c2' }]);

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), jsArg = v => esc(JSON.stringify(v));
const html = renameFieldHtml({ id: 'c1', name: 'A "<b>"', formerNames: ['x<y'] }, { esc, jsArg });
assert.ok(!html.includes('<b>') && !html.includes('x<y') && OUTSIDE.every(o => html.includes(esc(o))));
assert.ok(!campaignsHtml([{ sl_campaign_id: '7', campaign_name: '<i>' }], client, [{ id: 'c2', name: '<u>' }], { esc, jsArg }).match(/<[iu]>/));
console.log('client-rename-field: all passed');
