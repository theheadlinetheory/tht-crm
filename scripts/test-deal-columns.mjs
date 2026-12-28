// The board's column list must hold everything a card reads before it is opened: an invoiced deal that loads
// without its invoice_* columns offers "create invoice" again.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const api = fs.readFileSync(new URL('../js/api.js', import.meta.url), 'utf8');
const light = api.match(/const DEALS_LIGHT_COLS = '([^']+)'/)[1].split(',');
const all = JSON.parse(api.match(/const DEALS_ALL_COLS = (\[[^\]]+\])/)[1].replaceAll("'", '"'));
const invoice = all.filter(c => c.startsWith('invoice') || c === 'invoiced_at');
assert.ok(invoice.length >= 8);
assert.deepEqual(invoice.filter(c => !light.includes(c)), []);
assert.ok(light.includes('pushed_to_demo_tracker'));
assert.equal(new Set(light).size, light.length);
console.log('deal-columns: all passed');
