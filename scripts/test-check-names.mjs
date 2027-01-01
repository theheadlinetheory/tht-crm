#!/usr/bin/env node
// Tests for scripts/check-names.mjs, on small made-up sites.
// Run: node scripts/test-check-names.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkSite } from './check-names.mjs';

let passed = 0;
const B = 'export const isAdmin = () => 1, isSdr = () => 1, go = () => 1;'; // the ./b.js most tests import from
const names = (js, html = '') => {
  const root = mkdtempSync(join(tmpdir(), 'names-'));
  try {
    mkdirSync(join(root, 'js'));
    for (const [f, src] of Object.entries(typeof js === 'string' ? { 'a.js': js, 'b.js': B } : js)) writeFileSync(join(root, 'js', f), src);
    writeFileSync(join(root, 'index.html'), html);
    return checkSite(root).problems.map(p => p.name);
  } finally { rmSync(root, { recursive: true }); }
};
const test = (name, got, want) => {
  try { assert.deepEqual(got, want); passed++; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL  ${name}\n        ${e.message}`); process.exitCode = 1; }
};

test('a call whose import was lost in a merge', names("import { isAdmin } from './b.js';\nexport const x = () => isAdmin() || isSdr();"), ['isSdr']);
test('the same call with the import', names("import { isAdmin, isSdr } from './b.js';\nexport const x = () => isAdmin() || isSdr();"), []);
test('inside ${} in a template', names('export const h = d => `<b>${d ? badge(d) : ""}</b>`;'), ['badge']);
test('a name from another function', names('function a(){ const n = 1; return n; } export function b(){ a(); return n; }'), ['n']);
test('a block name used after the block', names('export function b(){ { const n = 1; n; } return n; }'), ['n']);
test('var, functions and classes are hoisted', names('export function b(){ f(); if (1) { var v = 1; } return [v, new C()]; function f(){} } class C {}'), []);
test('patterns, defaults and rest', names('export const f = ({ a, b: { c }, ...d }, [e = a] = [], ...g) => [a, c, d, e, g];'), []);
test('a renamed property is not a name', names('export const f = ({ b: { c } }) => b;'), ['b']);
test('property names, labels, methods are no use of a name', names('export const o = { a: 1, m(){ return this.a; } }; l: for (const x of [1]) { o.b = x; continue l; }'), []);
test('shorthand { a } does use a', names('export const o = { a };'), ['a']);
test('assigning to an undeclared name', names('export const f = () => { total = 1; };'), ['total']);
test('catch, for and switch scopes', names('try { 1; } catch ({ message }) { message; } for (const [k, v] of []) k + v; switch (1) { case 1: { const q = 1; q; } }'), []);
test('typeof on a missing name is allowed', names("export const has = typeof somethingElse !== 'undefined';"), []);
test('a name another module puts on window', names({ 'a.js': 'export const f = () => openDeal(1);', 'b.js': 'window.openDeal = () => {};' }), []);
test('a handler that is not on window', names("import { go } from './b.js';\nexport const h = id => `<button onclick=\"go('${id}')\">`; go();"), ['go']);
test('a handler that is on window, three ways', names(`window.a = () => {}; const H = { b(){} }; H.c = () => {}; Object.assign(window, H);
  export const h = '<i onclick="a(this)" onchange="b(event)" oninput="c()">';`), []);
test('a handler built from pieces', names(`export const h = (k, id) => '<i onclick="state.' + k + '=1;close' + k + '();gone(' + id + ')">'; window.state = {};`), ['gone']);
test('a live window property', names(`let n = 0; Object.defineProperty(window, 'n2', { get(){ return n; } }); export const h = '<i onclick="n2=null">';`), []);
test('inline script in html', names('window.boot = 1;', '<script>\nfunction f(){ boot; missing(); }\n</script><body onload="f()">'), ['missing']);
test('an import the other file does not export', names({ 'a.js': "import { isStaff } from './b.js?v=1';\nexport const x = () => isStaff();", 'b.js': 'function isStaff(){} export const y = isStaff;' }), ['isStaff']);
test('a default import without a default export', names({ 'a.js': "import b from './b.js'; b();", 'b.js': 'export const x = 1;' }), ['default']);
test('an import from a file that is gone', names("import './gone.js';"), ['js/gone.js']);
test('every way to export', names({ 'a.js': "import d, { a, b, c, e, f, g as h, i } from './b.js'; import * as all from './b.js'; export { a as z } from './b.js'; [d, a, b, c, e, f, h, i, all];",
  'b.js': "export const a = 1, { b, x: [c] } = {}; export function e(){} export class f {} const q = 1; export { q as g }; export default q; export * from './c.js';", 'c.js': 'export let i;' }), []);
test('names taken from a dynamic import', names({ 'a.js': `export const f = async () => { const { a, no1 } = await import('./b.js'); (await import('./b.js')).no2(); import('./b.js').then(m => m.a(m.no3)); import('./b.js').then(({ no4 }) => no4); return a; };`,
  'b.js': 'export const a = () => 1;' }).sort(), ['no1', 'no2', 'no3', 'no4']);
test('an import in index.html', names('export const x = 1;', `<script type="module">\nimport { boot } from './js/a.js?v=2';\nboot();\n</script>`), ['boot']);
test('a module from elsewhere is not checked', names("import { createClient } from 'https://example.com/x.js'; createClient();"), []);
test('an import without ./ in front', names("import x from 'lodash'; x;"), ['lodash']);
test('a file in the wrong letter case', names({ 'a.js': "import './B.js';", 'b.js': B }), ['js/B.js']);
test('an imported file outside js/ that is not there', names("import '../data/gone.js';"), ['data/gone.js']);
test('a script and a stylesheet that are not there', names('export const x = 1;',
  '<link rel="stylesheet" href="css/gone.css?v=1"><script src="gone.min.js"></script><script src="https://example.com/x.js"></script><link rel="icon" href="data:image/png,x">'),
  ['css/gone.css', 'gone.min.js']);
test('a script that is there', names('export const x = 1;', '<script src="js/a.js?v=1"></script>'), []);

console.log(`${passed} passed`);
