// A refused Cold Calling setting is not left looking saved: pressing Save again sends it again. Loads the real tab.
import assert from 'node:assert/strict';
import { fakeDb, app, place } from './lib/browser-env.mjs';

let refuse = true;
const writes = [];
fakeDb(q => {
  if (q.table === 'crm_settings_merge') {
    writes.push(q.values);
    return refuse ? { data: null, error: { message: 'permission denied' } } : { data: { ...q.values.p_patch }, error: null };
  }
  return { data: [], error: null };
});
await app('app.js');
await app('cold-calling-tab.js');
const actions = globalThis.__actions;

// Quotas
const inputs = ['capPerClient'].map(k => place('ccq-' + k, { value: '5' }));
assert.ok(inputs.length);
await actions.ccSaveQuotas();
assert.equal(writes.length, 1);
refuse = false;
await actions.ccSaveQuotas();
assert.equal(writes.length, 2, 'the second press sends the change again');

// One client's weekly cap
const press = () => actions.ccCapSave({ dataset: { name: 'Client A' }, previousElementSibling: { value: '7' } });
refuse = true; writes.length = 0;
await press();
refuse = false;
await press();
assert.equal(writes.length, 2, 'the second press sends the cap again');

process.stdout.write('cc-settings-save: all passed\n');
process.exit(0);
