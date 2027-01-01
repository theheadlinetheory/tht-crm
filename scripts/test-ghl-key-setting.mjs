// The GoHighLevel key goes to the server through its own call and never comes back into the page.
import assert from 'node:assert/strict';
import { fakeDb, app, place } from './lib/browser-env.mjs';

let answer = { data: { ok: true, on_file: true }, error: null };
const db = fakeDb(q => (q.table === 'set_client_ghl_key' ? answer : { data: [], error: null }));
const { state } = await app('app.js');
const { normalizeRow, camelToSnake } = await app('api.js');

const c = normalizeRow({ id: 'c1', name: 'X', ghl_location_id: 'loc', ghl_api_key: 'made-up', ghl_key_on_file: true });
assert.equal(c.ghlKeyOnFile, true);
assert.ok(!JSON.stringify(c).includes('made-up'), 'the key is not in the page state');
assert.equal(normalizeRow({ id: 'c1', ghl_api_key: 'made-up' }).ghlKeyOnFile, true, 'database before the change');
assert.equal(normalizeRow({ id: 'c1', ghl_api_key: null }).ghlKeyOnFile, false);
assert.ok(!('ghlKeyOnFile' in normalizeRow({ id: 'd1' })), 'other rows are left alone');
assert.equal(camelToSnake({ ghlKeyOnFile: true }).ghl_key_on_file, true);

const { renderGhlKeyField } = await app('ghl-key-setting.js');
state.clients = [c];
assert.ok(renderGhlKeyField(c).includes('A key is saved') && renderGhlKeyField({ id: 'c2' }).includes('No key saved'));
const box = place('ghl-key-c1', { value: ' new-key ' });
place('ghl-key-row-c1');
await globalThis.__actions.ghlKeySave({ dataset: { id: 'c1' } });
assert.deepEqual(db.calls.at(-1).values, { p_client_id: 'c1', p_key: 'new-key' });
assert.equal(box.value, '', 'the field is emptied once it is saved');

answer = { data: null, error: new Error('refused') };
box.value = 'again';
await globalThis.__actions.ghlKeySave({ dataset: { id: 'c1' } });
assert.equal(box.value, 'again', 'a refused save keeps what was typed');
answer = { data: { ok: true, on_file: false }, error: null };
await globalThis.__actions.ghlKeyRemove({ dataset: { id: 'c1' } });
assert.equal(c.ghlKeyOnFile, false);
process.stdout.write('ok ghl key setting\n');
