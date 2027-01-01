// Whose campaign a name is: the board, the Analysis tab and the weekly stats give the server's answer.
// Run: node scripts/test-campaign-match.mjs
import assert from 'node:assert/strict';
import { clientsFitting } from '../js/campaign-match.js';
import { tallyStats } from '../js/weekly-stats.js';

const client = (name, campaignName, extra = {}) => ({ id: name, name, campaignName, campaignKeywords: '', campaignIds: [], ...extra });
const clients = [client('A', 'alpha'), client('B', 'beta', { campaignKeywords: 'beta north' }), client('Zed', 'delta'), client('Abel', 'gamma'),
  client('Linked', 'omega', { campaignIds: ['7'] })];
const who = name => clientsFitting(name, clients).map(c => c.name);

assert.deepEqual(who('Spring alpha list'), ['A']);
assert.deepEqual(who('alpha and beta north list'), ['B'], 'the longest keyword wins');
assert.deepEqual(who('alphabet list'), [], 'only on a word boundary');
assert.deepEqual(who('delta gamma list'), ['Zed', 'Abel'], 'two of one length: both, nobody is chosen');

const camps = [
  { id: 1, name: 'alpha 1', sent: 10 }, { id: 2, name: 'delta gamma list', sent: 20 },
  { id: 3, name: 'alphabet list', sent: 30 }, { id: 7, name: 'alpha but linked', sent: 40 },
];
const t = tallyStats(camps, clients, clients);
assert.deepEqual([t.byClient.A.sent, t.byClient.Zed.sent, t.byClient.Abel.sent, t.byClient.Linked.sent], [10, 0, 0, 40]);
assert.deepEqual(t.unmatched, ['delta gamma list (20 sent, fits two clients)', 'alphabet list (30 sent)']);
// A client who is not ticked still counts towards a tie, and its campaigns are not reported as nobody's.
const part = tallyStats(camps, [clients[0]], clients);
assert.deepEqual(part.unmatched, t.unmatched);

process.stdout.write('campaign-match: all passed\n');
