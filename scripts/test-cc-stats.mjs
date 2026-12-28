import assert from 'node:assert/strict';
import * as S from '../js/cc-stats.js';

assert.equal(S.trackerDay({ date_added: '3/7/26' }), '2026-03-07');
assert.equal(S.trackerDay({ date_added: '', created_at: '2026-05-01T10:00:00Z' }), '2026-05-01');

const day = (d, n, k = 0) => ({ d, e: 'a@x.test', c: 'Client', n, k });
let core = S.applyCore([], { full: true, rows: [day('2026-12-01', 5, 2), day('2026-12-02', 3)] });
// only the named days are replaced; a named day with no rows left disappears
core = S.applyCore(core, { full: false, days: ['2026-12-02', '2026-12-03'], rows: [day('2026-12-03', 4, 4)] });
assert.deepEqual(core.map(r => [r.call_date, r.n]), [['2026-12-01', 5], ['2026-12-03', 4]]);
// the same answer twice (overlap) changes nothing
assert.deepEqual(S.applyCore(core, { full: false, days: ['2026-12-03'], rows: [day('2026-12-03', 4, 4)] }), core);

const meets = [{ _mtgDay: '2026-12-01', show_status: 'showed' }, { _mtgDay: '2026-12-09', show_status: 'no_show' }];
const t = S.tally({ core, meets }, '2026-12-01', '2026-12-03');
assert.deepEqual([t.dials, t.connections, t.booked, t.showed, t.noShow, t.connectRate, t.showRate], [9, 6, 1, 1, 0, 67, 100]);
assert.equal(S.tally({ core: [], meets: [] }).connectRate, null);
assert.equal(S.wilsonLow(0, 0), 0);
console.log('cc-stats: all passed');
