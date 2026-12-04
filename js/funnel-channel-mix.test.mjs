import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelDayRows, channelShares } from './funnel-channel-mix.js';

const byChannel = {
  email: [{ day: '2026-12-01', qualified: 3, demo_scheduled: 1 }, { day: '2026-12-02', qualified: 1, demo_scheduled: 0 }],
  cold_call: [{ day: '2026-12-02', qualified: 5, demo_scheduled: 1 }],
};

test('channelDayRows: one row per day, each channel the picked stage, missing channels zero', () => {
  const rows = channelDayRows(byChannel, 'qualified');
  assert.deepEqual(rows.map(r => [r.day, r.email, r.cold_call, r.linkedin]), [['2026-12-01', 3, 0, 0], ['2026-12-02', 1, 5, 0]]);
  assert.equal(channelDayRows(byChannel, 'demo_scheduled')[1].cold_call, 1);
  assert.deepEqual(channelDayRows(undefined, 'qualified'), []);
});

test('channelShares: totals and shares, biggest first, empty channels left out', () => {
  const s = channelShares(channelDayRows(byChannel, 'qualified'));
  assert.deepEqual(s.map(x => [x.key, x.total, Math.round(x.share * 100)]), [['cold_call', 5, 56], ['email', 4, 44]]);
});
