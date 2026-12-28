#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// verify — every check that must pass before the CRM frontend may deploy.
//
//   node scripts/verify.mjs
//
// This is the one list. CI (.github/workflows/deploy.yml) runs exactly this
// file, and so does deploy.sh, so "green on my machine" and "green in CI" mean
// the same thing. To add a check, add it to CHECKS below — nowhere else.
//
// Every check runs even when an earlier one fails, so one run shows everything
// that is wrong. The exit code is non-zero if any check failed.
// ─────────────────────────────────────────────────────────────────────────────
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const CHECKS = [
  { name: 'Deploy guardrail', why: 'every file parses, critical features exist, cache tokens agree', run: ['scripts/ci-check.mjs'] },
  { name: 'Imports',          why: 'every import resolves and every imported name is exported',     run: ['scripts/check-imports.mjs'] },
  { name: 'CDN pins',         why: 'no library is loaded from a CDN at a floating version',          run: ['scripts/check-cdn-pins.mjs'] },
  { name: 'Lint',             why: 'real-defect rules; only new findings fail',                      run: ['scripts/lint.mjs', '--install'] },
  { name: 'Secrets',          why: 'no tracked file holds something that looks like a key',           cmd: ['python3', 'scripts/check_secrets.py'] },
  { name: 'Tests',            why: 'every test file in the repo',                                    run: ['scripts/run-tests.mjs'] },
];

const inCI = !!process.env.GITHUB_ACTIONS;
const results = [];
for (const c of CHECKS) {
  console.log(inCI ? `::group::${c.name} — ${c.why}` : `\n━━ ${c.name} — ${c.why}`);
  const started = Date.now();
  const [cmd, ...args] = c.cmd ?? [process.execPath, ...c.run];
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
  if (inCI) console.log('::endgroup::');
  const ok = r.status === 0;
  results.push({ ...c, ok, ms: Date.now() - started });
  if (!ok && inCI) console.log(`::error title=${c.name} failed::${c.name} failed (${c.why}). Open the "${c.name}" group in this step's log for the details.`);
}

console.log('\n━━ Summary');
for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name.padEnd(17)} ${String(r.ms).padStart(6)} ms${r.ok ? '' : '   ← FAILED'}`);
const failed = results.filter(r => !r.ok);
if (failed.length) {
  console.error(`\n✗ ${failed.length} of ${results.length} checks failed: ${failed.map(f => f.name).join(', ')}. Nothing may deploy until they pass.`);
  process.exit(1);
}
console.log(`\n✓ All ${results.length} checks passed.`);
