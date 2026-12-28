// A save the database refuses (no error, no row changed) is never shown as saved. Loads the real modules.
import assert from 'node:assert/strict';
import { fakeDb, app, place, notices } from './lib/browser-env.mjs';

fakeDb(() => ({ data: [], error: null })); // every write matches no row
await app('app.js');
const clear = () => { const p = document.getElementById('not-saved'); if (p) p.children.length = 0; };

await app('settings.js');
place('ai-passoff-template', { value: 'text' });
const status = place('ai-save-status');
await globalThis.saveAIPassoffTemplate();
assert.equal(status.textContent, 'Error saving');
assert.equal(notices().length, 1);

const api = await app('api.js');
for (const [name, args] of [['sbUpdateFolder', [1, {}]], ['sbDeleteFolder', [1]], ['sbDeleteDocument', [1]], ['sbUpdateRetargetExport', [1, {}]], ['sbUpdateRetargetHistory', [1, {}]]]) {
  await assert.rejects(api[name](...args), /Nothing was changed/, name);
}
await assert.rejects((await app('deal-recordings-api.js')).deleteDealRecording({ id: 1, file_path: 'x' }), /Nothing was changed/);

const hiring = await app('hiring-activity.js');
const row = { id: 1, candidate_id: 1, body: 'old' };
await hiring.updateHiringActivity(row, { body: 'new' });
assert.equal(row.body, 'old');

clear();
const { state } = await app('state.js');
state.archiveData = [{ id: 'd1', archiveStatus: 'A' }];
await (await app('archive.js')).updateArchiveStatus('d1', 'B');
assert.equal(state.archiveData[0].archiveStatus, 'A');
assert.equal(notices().length, 1);

process.stdout.write('refused-saves: all passed\n');
process.exit(0);
