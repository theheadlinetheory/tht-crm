// ═══════════════════════════════════════════════════════════
// SYNC CONTROL — reconnect less eagerly the more it fails, and never run two re-reads at once
// ═══════════════════════════════════════════════════════════
// Import-free so node can test it (scripts/test-sync-control.mjs).

/**
 * Delays for retries: doubling from `base` up to `max`, each shortened by up to half at random so many tabs don't
 * come back in the same instant. After `quietMs` without a failure it starts again from `base`.
 */
export function createBackoff({ base = 2000, max = 120000, quietMs = 5 * 60000, now = Date.now, random = Math.random } = {}) {
  let n = 0, last = -Infinity;
  return function next() {
    const t = now();
    if (t - last > quietMs) n = 0;
    const delay = Math.min(max, base * 2 ** n) * (1 - random() / 2);
    n++;
    last = t + delay;
    return Math.round(delay);
  };
}

/**
 * fn runs one at a time. Calls made while it runs share ONE further run that starts when it finishes, and resolve
 * with that run, so a caller never gets an answer read before it asked.
 */
export function singleFlight(fn) {
  let running = null, queued = null;
  const start = (args) => {
    running = Promise.resolve().then(() => fn(...args)).finally(() => { running = null; });
    return running;
  };
  return function run(...args) {
    if (!running) return start(args);
    queued ||= running.catch(() => {}).then(() => { queued = null; return start(args); });
    return queued;
  };
}

/** Rejects if `promise` has not settled after `ms`, so one request that never answers cannot hold up the next run. */
export function withTimeout(promise, ms, message = 'The server did not answer in time') {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
}
