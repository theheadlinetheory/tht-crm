// node scripts/test-settings-merge.mjs — shared settings are saved key by key (js/settings-merge.js).
// Two managers saving at once used to lose one change: each tab wrote back its whole copy.
import assert from 'node:assert/strict';
import { mergeSetting } from '../js/settings-merge.js';

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.error('FAIL  ' + name + '\n      ' + (e && e.stack || e)); process.exitCode = 1; }
}

// A stand-in for the server: one stored object per key, merged the way crm_settings_merge merges.
function fakeServer(initial = {}, fail) {
  const store = structuredClone(initial);
  const calls = [];
  return {
    store, calls,
    rpc(name, args) {
      calls.push({ name, args: structuredClone(args) });
      if (fail) return Promise.resolve({ data: null, error: fail });
      const cur = { ...(store[args.p_key] || {}), ...args.p_patch };
      for (const k of args.p_remove) delete cur[k];
      store[args.p_key] = cur;
      return Promise.resolve({ data: structuredClone(cur), error: null });
    },
  };
}

await test('only the changed key is sent, and the whole new value comes back', async () => {
  const srv = fakeServer({ campaign_assignments: { 'Campaign A': 'Sam', 'Campaign B': 'Lee' } });
  const out = await mergeSetting(srv, 'campaign_assignments', { 'Campaign C': 'Kim' });
  assert.deepEqual(srv.calls, [{ name: 'crm_settings_merge', args: { p_key: 'campaign_assignments', p_patch: { 'Campaign C': 'Kim' }, p_remove: [] } }]);
  assert.deepEqual(out, { 'Campaign A': 'Sam', 'Campaign B': 'Lee', 'Campaign C': 'Kim' });
});

await test('two people saving different keys from stale copies both keep their change', async () => {
  const srv = fakeServer({ campaign_assignments: { 'Campaign A': 'Sam' } });
  // Both tabs loaded { A: Sam }. Tab 1 assigns B, tab 2 assigns C; neither knows about the other.
  await mergeSetting(srv, 'campaign_assignments', { 'Campaign B': 'Lee' });
  const seenByTab2 = await mergeSetting(srv, 'campaign_assignments', { 'Campaign C': 'Kim' });
  assert.deepEqual(srv.store.campaign_assignments, { 'Campaign A': 'Sam', 'Campaign B': 'Lee', 'Campaign C': 'Kim' });
  assert.equal(seenByTab2['Campaign B'], 'Lee', "tab 2 gets the colleague's change back with its own");
});

await test('removing a key sends it in p_remove, not as a rewritten object', async () => {
  const srv = fakeServer({ campaign_assignments: { 'Campaign A': 'Sam', 'Campaign B': 'Lee' } });
  const out = await mergeSetting(srv, 'campaign_assignments', {}, ['Campaign A']);
  assert.deepEqual(srv.calls[0].args, { p_key: 'campaign_assignments', p_patch: {}, p_remove: ['Campaign A'] });
  assert.deepEqual(out, { 'Campaign B': 'Lee' });
});

await test('an undefined value means remove; a key both set and removed is removed', async () => {
  const srv = fakeServer({ k: { a: 1, b: 2, c: 3 } });
  await mergeSetting(srv, 'k', { a: undefined, b: 5, c: 9 }, ['c']);
  assert.deepEqual(srv.calls[0].args.p_patch, { b: 5 });
  assert.deepEqual([...srv.calls[0].args.p_remove].sort(), ['a', 'c']);
  assert.deepEqual(srv.store.k, { b: 5 });
});

await test('false, 0, null and empty values are real values and are sent', async () => {
  const srv = fakeServer({ cc_sms_texts: { enabled: true, reminders: true } });
  const out = await mergeSetting(srv, 'cc_sms_texts', { enabled: false, n: 0, note: '', gone: null, testPhones: [] });
  assert.deepEqual(srv.calls[0].args.p_patch, { enabled: false, n: 0, note: '', gone: null, testPhones: [] });
  assert.equal(out.enabled, false);
  assert.equal(out.reminders, true, 'the switch that was not touched is untouched');
});

await test('nothing to change → no call at all', async () => {
  const srv = fakeServer();
  assert.equal(await mergeSetting(srv, 'k', {}), null);
  assert.equal(await mergeSetting(srv, 'k', null, []), null);
  assert.equal(srv.calls.length, 0);
});

await test('a refused save throws with a reason, never resolves', async () => {
  await assert.rejects(mergeSetting(fakeServer({}, { code: '42501', message: 'crm_settings_merge: not allowed to change settings' }), 'k', { a: 1 }),
    (e) => e.code === '42501' && /cannot change this setting/.test(e.message));
  await assert.rejects(mergeSetting(fakeServer({}, { code: '22023', message: 'the stored value for k is a JSON array, not an object; it was left unchanged' }), 'k', { a: 1 }),
    /JSON array, not an object/);
  await assert.rejects(mergeSetting(fakeServer({}, { code: 'PGRST202', message: 'Could not find the function' }), 'k', { a: 1 }), /not available yet/);
  await assert.rejects(mergeSetting(fakeServer({}, { message: 'Failed to fetch' }), 'k', { a: 1 }), /Failed to fetch/);
});

await test('an answer that is not the merged object is not taken for a save', async () => {
  for (const data of [null, undefined, '', 'ok', 7, true, [1]]) {
    const client = { rpc: () => Promise.resolve({ data, error: null }) };
    await assert.rejects(mergeSetting(client, 'k', { a: 1 }), /did not confirm/, JSON.stringify(data));
  }
});

await test('a missing key name is refused before any call', async () => {
  const srv = fakeServer();
  await assert.rejects(mergeSetting(srv, '', { a: 1 }), /no setting was named/);
  await assert.rejects(mergeSetting(srv, undefined, { a: 1 }), /no setting was named/);
  assert.equal(srv.calls.length, 0);
});

console.log(`\n${passed} passed`);
