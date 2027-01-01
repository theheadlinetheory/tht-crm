// node scripts/test-check-imports.mjs — the import-resolution check (scripts/check-imports.mjs) catches what the
// browser would refuse to load, and stays quiet on code that is fine. Each case builds a tiny site in a temp folder.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-imports.mjs');
const made = [];
function site(files) {
  const root = mkdtempSync(join(tmpdir(), 'check-imports-'));
  made.push(root);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
}
function run(files) {
  const r = spawnSync(process.execPath, [SCRIPT, '--root', site(files)], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}
const HTML = `<!DOCTYPE html><html><head><link rel="stylesheet" href="css/styles.css?v=1"></head><body>
<script src="data.min.js?v=1"></script>
<script type="module">import('./js/app.js?v=1')</script></body></html>`;
const base = { 'index.html': HTML, 'css/styles.css': 'body{}', 'data.min.js': 'var D=1;' };
let n = 0;
const ok = (name, files) => { const r = run({ ...base, ...files }); assert.equal(r.code, 0, `${name}: expected a pass, got:\n${r.out}`); n++; };
const bad = (name, files, ...expected) => {
  const r = run({ ...base, ...files });
  assert.equal(r.code, 1, `${name}: expected a failure, got exit ${r.code}:\n${r.out}`);
  for (const e of expected) assert.match(r.out, e, `${name}: output should mention ${e}:\n${r.out}`);
  n++;
};

try {
  // ── a healthy site, using every form the check has to understand ──
  ok('every import form', {
    'js/app.js': `
      import def, { a, b as bee } from './lib.js?v=1';
      import * as ns from './lib.js?v=1';
      import './side.js?v=1';
      import { viaStar, renamed, inner } from './barrel.js?v=1';
      import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.0.0';
      const { lazy, other: o2 } = await import('./lazy.js?v=1');
      const one = (await import('./lazy.js?v=1')).lazy;
      import('./lazy.js?v=1').then(m => m.lazy(one));
      import('./lazy.js?v=1').then(({ other }) => other);
      import('./lazy.js?v=1').then(m => m.maybe && m.maybe());   // probing for an optional name is not an error
      export function boot() { return [def, a, bee, ns, viaStar, renamed, inner, createClient, lazy, o2]; }
    `,
    'js/lib.js': `import { boot } from './app.js?v=1';   // a cycle
      export const a = 1, b = 2; export default function () { return boot; }`,
    'js/side.js': `window.sideLoaded = true;`,
    'js/barrel.js': `export * from './deep.js?v=1'; export { a as renamed } from './lib.js?v=1'; export * as inner from './deep.js?v=1';`,
    'js/deep.js': `export function viaStar() {} export class K {} export let x, y; export const { p, q: [r] } = { p: 1, q: [2] };`,
    'js/lazy.js': `export async function lazy() {} export const other = 1;`,
  });

  ok('import-like text in comments, strings, templates and regular expressions is ignored', {
    'js/app.js': [
      "// import { nope } from './missing.js';",
      "/* import('./missing.js') */",
      "const s = \"import { nope } from './missing.js'\";",
      "const t = `import('./missing.js') ${ s ? `import x from './missing.js'` : '' } }`;",
      "const r = /import\\('\\.\\/missing\\.js'\\)/g, d = 4 / 2 / 1;",
      "const html = `<a href=\"x\">${[1].map(v => `<b>${v}</b>`).join('')}</a>`;",
      "const obj = { import: 1 }; obj.import; export const done = [s, t, r, d, html];",
    ].join('\n'),
  });

  // ── the failures it exists to catch ──
  bad('imported file does not exist', {
    'js/app.js': `import { x } from './gone.js?v=1';\nexport const y = x;`,
  }, /js\/app\.js:1 .*'\.\/gone\.js\?v=1' does not exist/);

  bad('imported name is not exported', {
    'js/app.js': `import { a } from './lib.js?v=1';\nimport { missing as m } from './lib.js?v=1';\nexport const y = [a, m];`,
    'js/lib.js': `export const a = 1; const missing = 2;`,
  }, /js\/app\.js:2 .*imports 'missing' from '\.\/lib\.js\?v=1', but js\/lib\.js has no export named 'missing'/);

  bad('default import from a module with no default export', {
    'js/app.js': `import lib from './lib.js?v=1';\nexport const y = lib;`,
    'js/lib.js': `export const a = 1;`,
  }, /js\/app\.js:1 .*has no default export/);

  bad('name missing behind an `export *` chain and a broken re-export', {
    'js/app.js': `import { real, ghost } from './barrel.js?v=1';\nexport const y = [real, ghost];`,
    'js/barrel.js': `export * from './deep.js?v=1';\nexport { nothere } from './deep.js?v=1';`,
    'js/deep.js': `export const real = 1;`,
  }, /js\/app\.js:1 .*no export named 'ghost'/, /js\/barrel\.js:2 .*re-exports 'nothere'/);

  bad('dynamic import of a missing file, and of a missing name', {
    'js/app.js': [
      "export async function go() {",
      "  const { there, notThere } = await import('./lazy.js?v=1');",
      "  import('./nope.js?v=1').then(m => m.render());",
      "  import('./lazy.js?v=1').then(m => m.alsoMissing(there, notThere));",
      "}",
    ].join('\n'),
    'js/lazy.js': `export const there = 1;`,
  }, /js\/app\.js:2 .*dynamic import uses 'notThere'/, /js\/app\.js:3 .*'\.\/nope\.js\?v=1' does not exist/, /js\/app\.js:4 .*'alsoMissing'/);

  bad('wrong letter case (loads on macOS, 404s on the web server)', {
    'js/app.js': `import { a } from './Lib.js?v=1';\nexport const y = a;`,
    'js/lib.js': `export const a = 1;`,
  }, /js\/app\.js:1 .*letter case.*'js\/lib\.js'/);

  bad('bare specifier', {
    'js/app.js': `import _ from 'lodash';\nexport const y = _;`,
  }, /js\/app\.js:1 .*bare specifier/);

  bad('html points at a script and a stylesheet that are not there', {
    'index.html': `<html><head><link rel="stylesheet" href="css/gone.css"></head><body>\n<script src="gone.min.js"></script>\n<script type="module">import('./js/app.js')</script></body></html>`,
    'js/app.js': `export const y = 1;`,
  }, /index\.html:1 .*css\/gone\.css/, /index\.html:2 .*gone\.min\.js/);

  bad('html entry imports a module that does not exist', {
    'index.html': `<html><body>\n\n<script type="module">import('./js/main.js')</script></body></html>`,
    'js/app.js': `export const y = 1;`,
  }, /index\.html:3 .*'\.\/js\/main\.js' does not exist/);

  bad('syntax error is reported with its file', {
    'js/app.js': `export const y = ;`,
  }, /js\/app\.js:\d+ /);

  // ── and the real repo passes ──
  const real = spawnSync(process.execPath, [SCRIPT, '--quiet'], { encoding: 'utf8' });
  assert.equal(real.status, 0, `the repo itself must pass:\n${real.stdout}${real.stderr}`);
  n++;

  console.log(`check-imports: ${n} cases OK`);
} finally {
  for (const d of made) rmSync(d, { recursive: true, force: true });
}
