// node scripts/test-remove-booking-text.mjs
import assert from 'node:assert/strict';
import { removeBookingText } from '../js/remove-booking-text.js';

const fresh = removeBookingText({ company: 'Co', stage: 'Client' });
assert.match(fresh.confirm, /leaves the board and the lead tracker/);
assert.doesNotMatch(fresh.confirm + fresh.title + fresh.failed, /do NOT change|do not change/);
for (const stamp of ['forwardedAt', 'pushedToTracker', 'pushedToClientSheet']) {
  const t = removeBookingText({ company: 'Co', stage: 'Client', [stamp]: '2026-12-01' });
  assert.match(t.confirm, /do NOT change\. To stop both, mark it CB in the Lead Tracker/);
  assert.doesNotMatch(t.confirm, /and the lead tracker/);
  assert.match(t.title, /do not change/);
  assert.match(t.failed, /do NOT change/);
}
console.log('remove booking text: ok');
