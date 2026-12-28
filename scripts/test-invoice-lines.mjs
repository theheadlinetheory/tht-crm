// node scripts/test-invoice-lines.mjs
import assert from 'node:assert/strict';
import { noPriceReason, unbillableIds, PRICE_LABEL } from '../js/invoice-lines.js';

assert.equal(noPriceReason('$1', 'per_lead'), '');
assert.equal(noPriceReason('$1,250.50', 'retainer'), ''); // a priced extra on a retainer client is still billable
assert.equal(noPriceReason('$0', 'retainer'), 'free');
assert.equal(noPriceReason('', 'Retainer '), 'free');
assert.equal(noPriceReason('$0', 'per_lead'), 'no_price');
assert.equal(noPriceReason(null, undefined), 'no_price');
assert.equal(noPriceReason('n/a', ''), 'no_price');
assert.deepEqual([...unbillableIds([{ id: 'a', leadCost: '$1' }, { id: 'b', leadCost: '$0' }, { id: 'c' }], 'per_lead')], ['b', 'c']);
assert.ok(PRICE_LABEL.free && PRICE_LABEL.no_price);
console.log('invoice lines: ok');
