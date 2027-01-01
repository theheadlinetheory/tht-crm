#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// Test runner: finds and runs EVERY test file in the repo.
//
//   node scripts/run-tests.mjs            run everything
//   node scripts/run-tests.mjs --list     print what would run, run nothing
//
// The repo has two kinds of test file, and before this script neither ran in CI:
//
//   scripts/test-*.mjs   plain scripts. Run as `node <file>`; a thrown assertion
//                        exits non-zero, which is the failure signal.
//   **/*.test.mjs        node:test files. Run as `node --test <file>`.
//
// The kind is decided by what the file imports, not by where it lives, so a
// node:test file dropped into scripts/ still runs under the test runner.
//
// Nothing is skipped silently:
//   • a file that looks like a test but has an extension this runner does not
//     run (foo.test.js, test-foo.js, …) fails the run instead of being ignored;
//   • a node:test file that reports zero tests fails the run;
//   • the number of files found, run, passed and failed is always printed.
// ─────────────────────────────────────────────────────────────────────────────
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', '.claude', '.github']);
const TIMEOUT_MS = 120_000;

/** Every file under ROOT (relative, forward slashes), skipping tooling folders. */
function walk(dir = ROOT, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(join(dir, e.name), out); continue; }
    out.push(relative(ROOT, join(dir, e.name)).split(sep).join('/'));
  }
  return out;
}

const usesNodeTest = src => /\bfrom\s*['"]node:test['"]|\brequire\(\s*['"]node:test['"]\s*\)/.test(src);

export function discover(files = walk()) {
  const tests = [], strays = [];
  for (const f of files.sort()) {
    const base = f.split('/').pop();
    const isScriptTest = /^scripts\/test-[^/]+\.mjs$/.test(f);
    const isDotTest = /\.test\.mjs$/.test(base);
    if (isScriptTest || isDotTest) {
      const kind = usesNodeTest(readFileSync(join(ROOT, f), 'utf8')) ? 'node:test' : 'script';
      tests.push({ file: f, kind });
    } else if (/\.(test|spec)\.(js|cjs|ts|mts|cts)$/.test(base) || /^scripts\/test-[^/]+\.(js|cjs|ts)$/.test(f)) {
      strays.push(f);
    }
  }
  return { tests, strays };
}

function runOne({ file, kind }) {
  const args = kind === 'node:test' ? ['--test', file] : [file];
  const started = Date.now();
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', timeout: TIMEOUT_MS, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  const out = (r.stdout || '') + (r.stderr || '');
  const res = { file, kind, ms: Date.now() - started, ok: r.status === 0, out, cases: null, timedOut: r.error?.code === 'ETIMEDOUT' };
  if (kind === 'node:test') {
    // Both reporters node picks (spec on a terminal, tap when piped) end with "tests N / pass N / fail N".
    const num = k => { const m = out.match(new RegExp(`^(?:#|ℹ) ${k} (\\d+)$`, 'm')); return m ? Number(m[1]) : null; };
    res.cases = { tests: num('tests'), pass: num('pass'), fail: num('fail') };
    if (res.ok && !res.cases.tests) { res.ok = false; res.out += '\n(run-tests) this node:test file reported no tests — a test file that runs nothing is treated as a failure.'; }
  }
  return res;
}

function main() {
  const { tests, strays } = discover();
  if (process.argv.includes('--list')) {
    for (const t of tests) console.log(`${t.kind.padEnd(9)} ${t.file}`);
    console.log(`\n${tests.length} test file(s): ${tests.filter(t => t.kind === 'script').length} plain script(s), ${tests.filter(t => t.kind === 'node:test').length} node:test file(s)`);
    return 0;
  }
  let failed = 0;
  for (const s of strays) {
    failed++;
    console.error(`  ✗ ${s} looks like a test but is not a .mjs file, so nothing runs it. Rename it to .test.mjs (or scripts/test-*.mjs).`);
  }
  if (!tests.length) { console.error('  ✗ found no test files at all — the discovery is broken.'); return 1; }

  const results = [];
  for (const t of tests) {
    const r = runOne(t);
    results.push(r);
    const cases = r.cases?.tests != null ? `, ${r.cases.pass}/${r.cases.tests} tests` : '';
    console.log(`  ${r.ok ? '✓' : '✗'} ${r.file}  (${r.kind}${cases}, ${r.ms} ms)`);
    if (!r.ok) {
      failed++;
      const body = r.timedOut ? `timed out after ${TIMEOUT_MS / 1000}s` : r.out.trim();
      console.error(body.split('\n').map(l => '      ' + l).join('\n'));
    }
  }
  const bad = results.filter(r => !r.ok);
  const nt = results.filter(r => r.kind === 'node:test');
  const sum = k => nt.reduce((n, r) => n + (r.cases?.[k] || 0), 0);
  console.log(`\nTest files: ${results.length} run, ${results.length - bad.length} passed, ${bad.length} failed` +
    `  (${results.filter(r => r.kind === 'script').length} plain scripts, ${nt.length} node:test files with ${sum('tests')} tests: ${sum('pass')} passed, ${sum('fail')} failed)`);
  if (bad.length) { console.error('Failed:'); for (const r of bad) console.error(`  ${r.file}`); }
  if (strays.length) console.error(`Not run (wrong extension): ${strays.join(', ')}`);
  return failed ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main());
