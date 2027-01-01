#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// Lint — real-defect rules only, over js/**/*.js.
//
//   node scripts/lint.mjs                    check; fails on any finding that is not in the baseline
//   node scripts/lint.mjs --install          same, but first install the pinned tooling if it is missing
//   node scripts/lint.mjs --update-baseline  rewrite scripts/lint/baseline.json from the current findings
//
// The rules and their reasons are in scripts/lint/eslint.config.mjs. ESLint and its dependencies are pinned
// exactly by scripts/lint/package-lock.json and installed with `npm ci` into scripts/lint/node_modules (ignored
// by git). The app itself still has no build step and no npm dependencies.
//
// BASELINE. Three rules had findings when this check was introduced (2026-12-27). They are listed in
// scripts/lint/baseline.json by file, rule and message — not by line, so unrelated edits do not disturb it. A
// finding that is not in the baseline fails the check. When a baselined finding is fixed, run --update-baseline
// so it cannot come back unnoticed; the baseline is only ever meant to shrink.
// ─────────────────────────────────────────────────────────────────────────────
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LINT_DIR = join(ROOT, 'scripts', 'lint');
const BASELINE = join(LINT_DIR, 'baseline.json');
const args = new Set(process.argv.slice(2));

if (!existsSync(join(LINT_DIR, 'node_modules', 'eslint'))) {
  if (!args.has('--install')) {
    console.error('✗ The lint tooling is not installed. Run once:\n    npm ci --prefix scripts/lint --ignore-scripts\n  (or: node scripts/lint.mjs --install)');
    process.exit(2);
  }
  console.log('   installing the pinned lint tooling (npm ci --prefix scripts/lint) …');
  const r = spawnSync('npm', ['ci', '--prefix', LINT_DIR, '--ignore-scripts', '--no-audit', '--no-fund'], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) { console.error('✗ npm ci failed — lint cannot run.'); process.exit(2); }
}

const { ESLint } = await import(pathToFileURL(join(LINT_DIR, 'node_modules', 'eslint', 'lib', 'api.js')).href);
const { config, RULES } = await import(pathToFileURL(join(LINT_DIR, 'eslint.config.mjs')).href);

const eslint = new ESLint({ cwd: ROOT, overrideConfigFile: true, overrideConfig: config(ROOT), errorOnUnmatchedPattern: true });
const results = await eslint.lintFiles(['js/**/*.js']);

// findings[file][rule][message] = [lines…]
const findings = {};
let fatal = 0;
for (const r of results) {
  const file = relative(ROOT, r.filePath).split(sep).join('/');
  for (const m of r.messages) {
    if (m.fatal || !m.ruleId) { fatal++; console.error(`  ✗ ${file}:${m.line}  ${m.message}`); continue; }
    (((findings[file] ??= {})[m.ruleId] ??= {})[m.message] ??= []).push(m.line);
  }
}
const counts = f => Object.fromEntries(Object.entries(f).sort().map(([file, rules]) => [file,
  Object.fromEntries(Object.entries(rules).sort().map(([rule, msgs]) => [rule,
    Object.fromEntries(Object.entries(msgs).sort().map(([msg, lines]) => [msg, lines.length]))]))]));

if (args.has('--update-baseline')) {
  if (fatal) { console.error('✗ fix the parse errors above before updating the baseline.'); process.exit(1); }
  writeFileSync(BASELINE, JSON.stringify({
    note: 'Findings that existed when the lint check was introduced. Only NEW findings fail. Regenerate with: node scripts/lint.mjs --update-baseline. This file should only ever shrink.',
    findings: counts(findings),
  }, null, 2) + '\n');
  console.log(`✓ baseline rewritten: ${BASELINE}`);
  process.exit(0);
}

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')).findings || {} : {};
let fresh = 0, known = 0;
for (const [file, rules] of Object.entries(findings)) {
  for (const [rule, msgs] of Object.entries(rules)) {
    for (const [msg, lines] of Object.entries(msgs)) {
      const allowed = baseline[file]?.[rule]?.[msg] || 0;
      known += Math.min(allowed, lines.length);
      if (lines.length > allowed) {
        fresh += lines.length - allowed;
        // Lines are not stored in the baseline, so when a known message gains an occurrence, show them all.
        for (const line of lines) console.error(`  ✗ ${file}:${line}  ${msg}  (${rule})${allowed ? `  — ${allowed} of these ${lines.length} are in the baseline` : ''}`);
      }
    }
  }
}
const fixed = [];
for (const [file, rules] of Object.entries(baseline)) for (const [rule, msgs] of Object.entries(rules)) for (const [msg, n] of Object.entries(msgs)) {
  const now = findings[file]?.[rule]?.[msg]?.length || 0;
  if (now < n) fixed.push(`${file}  ${msg}  (${rule})`);
}

console.log(`   ${results.length} files, ${Object.keys(RULES).length} rules; ${known} known finding(s) in the baseline`);
if (fixed.length) {
  console.log(`   note: ${fixed.length} baselined finding(s) no longer occur — shrink the baseline with: node scripts/lint.mjs --update-baseline`);
  for (const f of fixed) console.log(`      ${f}`);
}
if (fatal || fresh) {
  console.error(`\n✗ Lint FAILED: ${fresh} new finding(s)${fatal ? `, ${fatal} file(s) that do not parse` : ''}.`);
  process.exit(1);
}
console.log('✓ Lint passed: no new findings.');
