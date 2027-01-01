// node scripts/test-client-split.mjs — one client was renamed and another one took its old name. Stored rows still carry
// that text: their id decides everywhere, and a card that is moved stands in its new column at once. Real modules.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeDb, app, place, notices } from './lib/browser-env.mjs';

const realTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, Math.min(ms || 0, 5), ...a);
const tick = (ms = 40) => new Promise(r => realTimeout(r, ms));
// what the page would do with text, so that rendered names can be read
const make = document.createElement;
document.createElement = tag => Object.defineProperty(make(tag), 'textContent', { set(v) { this.innerHTML = String(v); }, get() { return this.innerHTML; } });
const A = 'Acme', NEW = 'Zeta Grounds', C = 'Calm Co';
let gate = null, refuse = null, asked = null;
const live = { lead_status: 'active', pipeline: 'Client' };
const rows = {
  clients_visible: [{ id: 'a', name: NEW, status: 'active', share_call_points: true }, { id: 'b', name: A, status: 'active', share_call_points: false }, { id: 'c', name: C, status: 'active' },
    { id: 'k1', name: 'K One', status: 'active', campaign_keywords: 'north' }, { id: 'k2', name: 'K Two', status: 'active', campaign_keywords: 'south' }],
  deals: [
    { id: 'd1', client_id: 'a', stage: A, company: 'One', ...live },
    { id: 'd2', client_id: 'a', stage: 'Cold Call Callback', cold_call_client: A, lead_source: 'cold_call', passoff_instructions: 'x', company: 'Two', ...live },
  ],
  archive_list: [{ id: 'x1', pipeline: 'Client', stage: A, client_name: A, client_id: 'a', archive_status: 'Passed Off', company: 'Gone', archived_at: '2026-01-01' }],
  crm_settings: [{ key: 'cold_call_client_rules', value: JSON.stringify({ a: { onboarded_on: '2026-01-05', not_in_setter_stats: true, second_invoice_contact: true, booking_notes: [{ tag: 'T', head: 'Fridays only', rest: '' }, { tag: 'T', head: 'Long gone', until: '2020-01-01' }] } }) }],
  inbound_calls: [], client_aliases: [], client_campaigns: [],
};
const updates = [];
const db = fakeDb(async q => {
  if (q.table === 'client_rename') { asked = q.values; return { data: { ok: true, result: 'renamed', name: q.values.p_new_name }, error: null }; }
  if (q.op === 'update') {
    updates.push([q.table, q.values]);
    if (q.table === 'deals') {
      if (gate) await gate;
      if (refuse) return { data: null, error: { code: '23505', message: refuse } };
      const id = q.filters.find(f => f[1] === 'id')[2];
      Object.assign(rows.deals.find(d => d.id === id), q.values, { updated_at: 't' });
      return { data: [{ updated_at: 't' }], error: null };
    }
    return { data: [{ call_id: 'i1' }], error: null };
  }
  if (q.table === 'client_light_columns') return { data: null, error: { code: 'PGRST202', message: 'x' } };
  const one = q.filters.find(f => f[0] === 'eq' && f[1] === 'id');
  if (q.table === 'deals' && one) return { data: { ...rows.deals.find(d => d.id === one[2]) }, error: null };
  return { data: (rows[q.table] || []).map(r => ({ ...r })), error: null, count: 0 };
});

await app('app.js');
const { state } = await app('state.js');
const api = await app('api.js');
const info = await app('client-info.js');
const { moveDeal } = await app('deals.js');
const deals = await app('deal-modal.js');
const deal = id => state.deals.find(d => d.id === id);
const at = id => [deal(id).stage, deal(id).clientId, info.findClientForDeal(deal(id))?.id ?? null];
state.savedSettings = await api.sbLoadSettings();
await api.initialSync(true);
assert.equal(state.clients.length, 5, 'the app loaded');

// stored cards
assert.deepEqual([at('d1'), at('d2')], [[NEW, 'a', 'a'], ['Cold Call Callback', 'a', 'a']]);
assert.equal(deal('d2').coldCallClient, NEW);

// call points, callbacks, passed off, the archive
const { renderCallPoints } = await app('call-points.js');
assert.ok(renderCallPoints({ ...deal('d2'), callPoints: 'p', coldCallClient: A }, A).includes(NEW), 'points from the call: the client by id');
await app('cold-call-callbacks.js');
place('cb-attach-input', { value: 'Two #d2' });
deal('d2').coldCallClient = A;
globalThis.__actions.cbAttachSave({ dataset: { phone: '1' } }); await tick();
assert.equal(updates.find(u => u[0] === 'inbound_calls')[1].client_name, NEW, 'an attached call is the client\'s by id');
const { renderPassedOff } = await app('passed-off.js');
renderPassedOff(); await tick();
assert.ok(renderPassedOff().split('Gone')[1].includes(NEW) || renderPassedOff().split('<tbody')[1].includes(NEW), 'a passed-off lead: by id');

// what is special about a client hangs on its id
const { onboardedOnDate } = await app('dashboard.js');
assert.equal(onboardedOnDate(state.clients[1], A), null, 'the client that took the old name did not take its start date');
assert.equal(onboardedOnDate(state.clients[0], NEW).getFullYear(), 2026);
const { renderSetterStats } = await app('setter-stats.js');
const booked = (clientId, n) => Array.from({ length: n }, () => ({ clientId, clientName: A, dateAdded: '03/10/26', leadSource: 'email' }));
state.trackerEntries = [...booked('a', 5), ...booked('b', 2)];
assert.match(renderSetterStats(), />2</); assert.doesNotMatch(renderSetterStats(), />7</);
const { callCardHtml } = await app('client-call-card.js');
const notes = c => callCardHtml(c, { editable: () => '', contact: '', map: '', callSheetLink: '', serviceAreaLink: '' });
assert.ok(notes(state.clients[0]).includes('Fridays only') && !notes(state.clients[0]).includes('Long gone') && !notes(state.clients[1]).includes('Fridays only'));
const { clientRules } = await app('client-rules.js');
assert.deepEqual([clientRules(state.clients[0]).not_in_setter_stats, clientRules(state.clients[1]).not_in_setter_stats], [true, undefined]);

// a drag: the new column and its client at once, also through a full sync that still reads the old row
let open; gate = new Promise(r => { open = r; });
const drag = moveDeal('d1', C);
assert.deepEqual(at('d1'), [C, 'c', 'c']);
await api.initialSync(true);
assert.deepEqual(at('d1'), [C, 'c', 'c'], 'a sync during the save does not pull the card back');
open(); gate = null; await drag; await tick();
assert.deepEqual(at('d1'), [C, 'c', 'c']);
rows.deals[0].client_id = 'c';
await api.initialSync(true);
assert.deepEqual(at('d1'), [C, 'c', 'c']);

// a move the database refuses goes back, client and all, and says why in plain words
refuse = 'duplicate key value violates unique constraint "deals_live_cold_call_phone_uniq"';
await moveDeal('d1', NEW); await tick();
assert.deepEqual(at('d1'), [C, 'c', 'c']);
assert.match(notices()[0], /already has a live cold-call card with this number/);
assert.ok(!/constraint/.test(notices()[0]));
refuse = null;

// to the waiting column: no client any more
await moveDeal('d1', 'Client Not Distributed'); await tick();
assert.deepEqual(at('d1'), ['Client Not Distributed', null, null]);

// the stage list on a card that is open as a copy of its own; then to the client board from another one
state.selectedDeal = { ...deal('d1') };
deals.updateDealField('stage', C);
assert.deepEqual([state.selectedDeal.stage, state.selectedDeal.clientId], [C, 'c']); await tick();
assert.deepEqual([at('d1'), state.selectedDeal.clientId], [[C, 'c', 'c'], 'c']);
state.selectedDeal = null;
state.deals.push({ id: 'd9', pipeline: 'Renewal', stage: 'Onboarded', clientId: 'a' });
state.selectedDeal = deal('d9'); rows.deals.push({ id: 'd9' });
deals.changeDealPipeline('Client');
assert.deepEqual(at('d9'), ['Client Not Distributed', null, null]); state.selectedDeal = null;

// the archive, and a list narrowed to one client while that client is renamed from Settings
const { loadArchive } = await app('archive.js');
await loadArchive(true);
assert.deepEqual([state.archiveData[0].clientName, state.archiveData[0].stage], [NEW, NEW]);
await app('settings.js');
state.trackerFilters.client = NEW;
place('client-rename-a', { value: 'Third Name' });
await globalThis.renameClient('a', {}); await tick();
assert.deepEqual(asked, { p_client_id: 'a', p_new_name: 'Third Name', p_expected_name: NEW });
assert.deepEqual([state.clients[0].name, state.trackerFilters.client, state.archiveData[0].clientName, deal('d2').coldCallClient], Array(4).fill('Third Name'));
assert.deepEqual(state.clients[0].formerNames, [NEW.toLowerCase()]);
const files = []; // the drawn service area was stored under the old name
db.storage = { from: () => ({ createSignedUrl: async p => { files.push(p); return p.includes('zeta') ? { data: { signedUrl: 'u' } } : { error: new Error('no') }; } }) };
await (await app('settings.js')).downloadKml('a');
assert.deepEqual(files, ['service-areas/third-name.kml', 'service-areas/zeta-grounds.kml']);
place('client-rename-a', { value: NEW }); await globalThis.renameClient('a', {});
assert.ok(!state.clients[0].formerNames.includes(NEW.toLowerCase()), 'renamed back: no former name any more');

// a campaign without a link: the longest keyword; two that fit equally well, nobody
const lead = campaignName => info.findClientForDeal({ pipeline: 'Client', stage: 'Client Not Distributed', campaignName })?.id ?? null;
assert.deepEqual([lead('Spring north list'), lead('north and south')], ['k1', null]);

// the same rules in the screens this test does not draw
const src = f => readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
for (const f of ['sdr-scorecard.js', 'invoice.js']) assert.match(src(f), /clientRules\(client(Of|Named)\(/, f + ' asks by the client, not by a list of names');
assert.match(src('call-reviews.js'), /client_id,client_name[\s\S]*adoptRows\(data/);
assert.match(src('cold-calling-tab.js'), /cc\.passed = .*clientNameNow\(state\.clients, d\.client_id,/);

process.stdout.write('client-split: all passed\n');
process.exit(0);
