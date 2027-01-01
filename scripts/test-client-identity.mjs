// node scripts/test-client-identity.mjs — which client a row belongs to (js/client-identity.js), and the settings that
// are kept by client name.
import assert from 'node:assert/strict';
import * as I from '../js/client-identity.js';
import { resolveClientName } from '../js/weekly-context.js';
import { changeList, replaceSetting, replaceText } from '../js/settings-merge.js';
console.warn = () => {};

const clients = I.attachLinks([{ id: 'a', name: 'Zeta Grounds' }, { id: 'b', name: 'Acme Lawn' }, { id: 'c', name: 'Calm Co' }],
  { aliases: [{ alias: 'acme', client_id: 'a' }, { alias: 'gone', client_id: 'x' }], campaigns: [{ sl_campaign_id: 77, client_id: 'b' }] });
const [a, b, c] = clients;
assert.ok(!JSON.stringify(clients).includes('formerNames') && !('formerNames' in { ...a }), 'never travels with a save');

// names: whole, any case and spacing, former ones too; never a part
assert.equal(I.clientByName(clients, '  zeta   GROUNDS '), a);
assert.equal(I.clientByName(clients, 'Acme'), a);
assert.equal(I.clientByName(clients, 'Acme Law'), null);
assert.equal(I.clientByName(clients, ''), null);

// a row: its id decides whatever name it carries; the name only without an id
assert.equal(I.clientOf(clients, { clientId: 'b', clientName: 'Zeta Grounds' }), b);
assert.equal(I.clientOf(clients, { clientId: 'deleted', clientName: 'Zeta Grounds' }), null);
assert.equal(I.clientOf(clients, { clientName: 'acme' }), a);
assert.ok(!I.rowIsClients({ clientId: 'b', clientName: 'Zeta Grounds' }, a) && I.rowIsClients({ clientName: 'Acme' }, a));
assert.equal(I.clientOfCampaign(clients, '77'), b);
assert.equal(I.clientOfCampaign(clients, ''), null);

// rows take the name of today, camelCase and snake_case
assert.deepEqual(I.adoptRows([{ clientId: 'a', clientName: 'Acme' }, { client_id: 'a', client_name: 'Acme' }, { client_id: null, client_name: 'Acme' }], clients).map(r => r.clientName ?? r.client_name), ['Zeta Grounds', 'Zeta Grounds', 'Acme']);

// cards: a column that is a client now wins over a stale id (a card just dragged); a former name follows the id
const deals = I.adoptDeals([
  { id: 1, pipeline: 'Client', stage: 'Acme', clientId: 'a', coldCallClient: 'Acme' },
  { id: 2, pipeline: 'Client', stage: 'Calm Co', clientId: 'a' },
  { id: 3, pipeline: 'Client', stage: 'Cold Call Callback', clientId: 'a', coldCallClient: 'Acme' },
  { id: 4, pipeline: 'Acquisition', stage: 'Acme', clientId: null },
  { id: 5, pipeline: 'Client', stage: 'Old Name', clientId: 'c' },
], clients);
assert.deepEqual(deals.map(d => d.stage), ['Zeta Grounds', 'Calm Co', 'Cold Call Callback', 'Acme', 'Calm Co']);
assert.deepEqual([deals[0].coldCallClient, deals[2].coldCallClient], ['Zeta Grounds', 'Zeta Grounds']);
assert.deepEqual(I.storedStages(1, 'Zeta Grounds'), ['Zeta Grounds', 'Acme'], 'a move is checked against what the database holds');
assert.deepEqual(I.storedStages(2, 'Calm Co'), ['Calm Co']);

// settings kept by name
assert.deepEqual(I.adoptNames(['Acme', 'Calm Co', 'Zeta Grounds', 'Nobody'], clients), ['Zeta Grounds', 'Calm Co', 'Nobody']);
assert.deepEqual(I.adoptNames({ Acme: 3, 'Calm Co': 2 }, clients), { 'Zeta Grounds': 3, 'Calm Co': 2 });
assert.deepEqual(I.adoptNames({ Acme: 3, 'Zeta Grounds': 5 }, clients), { 'Zeta Grounds': 5 }, 'the entry under the new name is the newer one');

// counts on a screen: the start of a name only where exactly one client fits
const names = ['Time Savers Tampa', 'Time Savers Orlando', 'Calm Co'];
assert.equal(resolveClientName('Calm', names), 'Calm Co');
assert.equal(resolveClientName('Time Savers', names), 'Time Savers');
assert.equal(resolveClientName('calm  co', names), 'Calm Co');

// lists and whole values
const calls = [];
const srv = answer => ({ rpc: async (name, args) => { calls.push([name, args]); return answer; } });
assert.deepEqual(await changeList(srv({ data: ['x', 'y'], error: null }), 'k', { add: ['y'] }), ['x', 'y']);
assert.deepEqual(calls.pop(), ['crm_settings_list_change', { p_key: 'k', p_add: ['y'], p_remove: [] }]);
assert.deepEqual(await replaceSetting(srv({ data: { saved: false, value: ['z'] }, error: null }), 'k', ['a'], undefined), { saved: false, value: ['z'] });
assert.deepEqual(calls.pop()[1], { p_key: 'k', p_value: ['a'], p_expected: null });
await assert.rejects(replaceSetting(srv({ data: null, error: null }), 'k', 1, 1), /did not confirm/);
await assert.rejects(changeList(srv({ data: null, error: { code: '42501' } }), 'k', {}), /your login cannot change/);
{ // two quick saves: the second expects what the first wrote
  const seen = []; let stored = 1;
  const db = { rpc: async (n, a) => { await new Promise(r => setTimeout(r, 2)); seen.push(a.p_expected); const ok = a.p_expected === stored; if (ok) stored = a.p_value; return { data: { saved: ok, value: stored }, error: null }; } };
  const [x, y] = await Promise.all([replaceSetting(db, 'o', 2, 1), replaceSetting(db, 'o', 3, 1)]);
  assert.ok(x.saved && y.saved && stored === 3); assert.deepEqual(seen, [1, 2]);
  assert.equal((await replaceSetting(db, 'o', 4, 1)).saved, false, 'a stale tab still does not overwrite');
}
const table = data => { const q = { filters: [] }; const p = new Proxy({}, { get: (_, k) => k === 'then' ? (f, r) => Promise.resolve({ data, error: null }).then(f, r) : (...x) => { q.filters.push([k, ...x]); return p; } }); return { q, from: () => p }; };
const t = table([]);
assert.equal(await replaceText(t, 'k', 'text', 't1'), null, 'someone saved it since: nothing written');
assert.ok(t.q.filters.some(f => f[0] === 'eq' && f[1] === 'updated_at' && f[2] === 't1'));
assert.equal(await replaceText(table([{ updated_at: 't2' }]), 'k', 'text', 't1'), 't2');
console.log('client-identity: all passed');
