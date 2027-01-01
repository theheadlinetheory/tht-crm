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

// stored cards: the id decides, also where the column's text is by now another client's name; the text only without an id
const deals = I.adoptDeals([
  { id: 1, pipeline: 'Client', stage: 'Acme', clientId: 'a', coldCallClient: 'Acme' },
  { id: 2, pipeline: 'Client', stage: 'Calm Co', clientId: 'a', coldCallClient: 'Calm Co' },
  { id: 3, pipeline: 'Client', stage: 'Cold Call Callback', clientId: 'a', coldCallClient: 'Acme' },
  { id: 4, pipeline: 'Acquisition', stage: 'Acme', clientId: null },
  { id: 5, pipeline: 'Client', stage: 'Old Name', clientId: 'c' },
  { id: 6, pipeline: 'Client', stage: 'Acme', clientId: null },
  { id: 7, pipeline: 'Client', stage: 'Calm Co', clientId: 'deleted' },
  { id: 8, pipeline: 'Client', stage: 'Cold Call Callback', clientId: 'a', coldCallClient: 'Calm Co' },
], clients);
assert.deepEqual(deals.map(d => d.stage), ['Zeta Grounds', 'Zeta Grounds', 'Cold Call Callback', 'Acme', 'Calm Co', 'Zeta Grounds', 'Calm Co', 'Cold Call Callback']);
assert.deepEqual([0, 1, 2, 7].map(i => deals[i].coldCallClient), Array(4).fill('Zeta Grounds'));
assert.deepEqual(I.storedStages(1, 'Zeta Grounds'), ['Zeta Grounds', 'Acme'], 'a move is checked against what the database holds');
assert.deepEqual(I.storedStages(2, 'Zeta Grounds'), ['Zeta Grounds', 'Calm Co']);
assert.deepEqual(I.storedStages(7, 'Calm Co'), ['Calm Co']);
// a card moved on screen takes the client of its new column
const moved = { pipeline: 'Client', clientId: 'a', coldCallClient: 'Acme' };
assert.deepEqual(['Calm Co', 'Cold Call Callback', 'Nobody'].map(s => I.clientIdAt(clients, moved, s)), ['c', 'a', 'a']);
assert.equal(I.clientIdAt(clients, { pipeline: 'Client', clientId: 'a' }, 'Client Not Distributed'), null);
assert.equal(I.clientIdAt(clients, { pipeline: 'Renewal', clientId: 'a' }, 'Onboarded'), 'a');
// which client a card is: id, column, the client it was cold-called for; only on the client board
assert.deepEqual([{ clientId: 'b', stage: 'Calm Co' }, { stage: 'Calm Co', coldCallClient: 'Acme' }, { stage: 'Cold Call Callback', coldCallClient: 'Acme' }, { pipeline: 'Renewal', clientId: 'a' }, {}].map(d => I.clientOfCard(clients, d)?.id ?? null), ['b', 'c', 'a', null, null]);

// archive lines: by id on the client board; a label stays a label; without an id, and on other boards, by name
assert.deepEqual(I.adoptArchive([
  { pipeline: 'Client', stage: 'Calm Co', clientName: 'Calm Co', clientId: 'a' }, { pipeline: 'Client', stage: 'Client Not Distributed', clientName: 'Acme', clientId: null },
  { pipeline: 'Acquisition', stage: 'Won', clientName: 'Acme', clientId: 'b' },
], clients).map(r => [r.clientName, r.stage]), [['Zeta Grounds', 'Zeta Grounds'], ['Zeta Grounds', 'Client Not Distributed'], ['Zeta Grounds', 'Won']]);

// open filters follow a rename, in the state and in the tabs that keep their own
{ let seen; I.keepNames(now => { seen = [now('Acme'), now(''), now('Nobody')]; });
  const s = { clients, deals: [], trackerFilters: { client: 'Acme' }, passOffsFilters: { client: 'Acme' }, archiveFilterClient: 'Acme', dashboardChartClient: 'Acme' };
  I.adoptAll(s);
  assert.deepEqual([s.trackerFilters.client, s.passOffsFilters.client, s.archiveFilterClient, s.dashboardChartClient, ...seen], [...Array(5).fill('Zeta Grounds'), '', 'Nobody']); }

// settings kept by name
assert.deepEqual(I.adoptNames(['Acme', 'Calm Co', 'Zeta Grounds', 'Nobody'], clients), ['Zeta Grounds', 'Calm Co', 'Nobody']);
assert.deepEqual(I.adoptNames({ Acme: 3, 'Calm Co': 2 }, clients), { 'Zeta Grounds': 3, 'Calm Co': 2 });
assert.deepEqual(I.adoptNames({ Acme: 3, 'Zeta Grounds': 5 }, clients), { 'Zeta Grounds': 5 }, 'the entry under the new name is the newer one');

// counts on a screen: the start of a name only where exactly one client fits
const names = ['Time Savers Tampa', 'Time Savers Orlando', 'Calm Co'];
assert.equal(resolveClientName('Calm', names), 'Calm Co');
assert.equal(resolveClientName('Time Savers', names), 'Time Savers');
assert.equal(resolveClientName('calm  co', names), 'Calm Co');

assert.deepEqual([I.looseClientName('Ac', [a, c]), I.looseClientName('Calm', [a, b, c]), I.looseClientName('Ac', clients)], ['Zeta Grounds', 'Calm Co', null], 'the start of a former name still counts for its client, never between two');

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
