// ESLint rules for the CRM frontend (js/**/*.js). Loaded by scripts/lint.mjs.
//
// Only rules that point at a real defect are on: code that throws or silently does the wrong thing at run time.
// Nothing here is about style, and nothing here asks for a reformat. Every rule below passes on the code as it is
// today, except the three marked BASELINE, whose existing findings are recorded in baseline.json so that only NEW
// ones fail (see scripts/lint.mjs).
//
// no-undef needs to know which names exist without an import. Three sources:
//   • the browser's own globals (the `globals` package);
//   • libraries loaded by <script> tags in index.html;
//   • the app's own window globals: any name some module assigns with `window.name = …` (about 520 of them, used by
//     inline onclick handlers and across modules). They are collected from the code each run, so adding one needs
//     no edit here — and calling one that nothing defines is exactly what the rule then reports.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import globals from 'globals';

const SCRIPT_TAG_GLOBALS = ['L', 'turf', 'google', 'Calendly'];

export function windowGlobals(root) {
  const names = new Set();
  const dir = join(root, 'js');
  for (const f of readdirSync(dir).filter(f => f.endsWith('.js'))) {
    const src = readFileSync(join(dir, f), 'utf8');
    for (const m of src.matchAll(/\bwindow\.([A-Za-z_$][\w$]*)\s*=(?!=)/g)) names.add(m[1]);
    for (const m of src.matchAll(/\bwindow\[\s*['"]([A-Za-z_$][\w$]*)['"]\s*\]\s*=(?!=)/g)) names.add(m[1]);
  }
  return [...names].sort();
}

export const RULES = {
  // BASELINE — existing findings recorded in baseline.json
  'no-undef': 'error',                       // a name nothing defines: ReferenceError when the line runs
  'no-dupe-keys': 'error',                   // { a: 1, a: 2 } — the first value is silently dropped
  'no-unreachable': 'error',                 // code after return / throw never runs

  // clean today
  'constructor-super': 'error',
  'for-direction': 'error',
  'getter-return': 'error',
  'no-async-promise-executor': 'error',
  'no-case-declarations': 'error',
  'no-class-assign': 'error',
  'no-compare-neg-zero': 'error',
  'no-cond-assign': 'error',
  'no-const-assign': 'error',
  'no-constant-binary-expression': 'error',
  'no-constant-condition': 'error',
  'no-debugger': 'error',
  'no-delete-var': 'error',
  'no-dupe-args': 'error',
  'no-dupe-class-members': 'error',
  'no-dupe-else-if': 'error',
  'no-duplicate-case': 'error',
  'no-empty-character-class': 'error',
  'no-empty-pattern': 'error',
  'no-ex-assign': 'error',
  'no-fallthrough': 'error',
  'no-func-assign': 'error',
  'no-global-assign': 'error',
  'no-import-assign': 'error',
  'no-invalid-regexp': 'error',
  'no-irregular-whitespace': 'error',
  'no-loss-of-precision': 'error',
  'no-misleading-character-class': 'error',
  'no-new-native-nonconstructor': 'error',
  'no-nonoctal-decimal-escape': 'error',
  'no-obj-calls': 'error',
  'no-octal': 'error',
  'no-redeclare': 'error',
  'no-self-assign': 'error',
  'no-self-compare': 'error',
  'no-setter-return': 'error',
  'no-shadow-restricted-names': 'error',
  'no-sparse-arrays': 'error',
  'no-this-before-super': 'error',
  'no-unassigned-vars': 'error',
  'no-unexpected-multiline': 'error',
  'no-unmodified-loop-condition': 'error',
  'no-unreachable-loop': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
  'no-unsafe-optional-chaining': 'error',
  'no-useless-backreference': 'error',
  'no-with': 'error',
  'array-callback-return': 'error',
  'require-yield': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
};

export function config(root) {
  return [{
    files: ['js/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...Object.fromEntries(SCRIPT_TAG_GLOBALS.map(g => [g, 'readonly'])),
        ...Object.fromEntries(windowGlobals(root).map(g => [g, 'writable'])),
      },
    },
    // A stray `// eslint-disable` must not be able to switch a rule off unnoticed.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    rules: RULES,
  }];
}
