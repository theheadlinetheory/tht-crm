#!/usr/bin/env node
// Tests for scripts/check-names.mjs, on small made-up sites.
// Run: node scripts/test-check-names.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkSite } from './check-names.mjs';

let passed = 0;
const names = (js, html = '') => {
  const root = mkdtempSync(join(tmpdir(), 'names-'));
  try {
    mkdirSync(join(root, 'js'));
    for (const [f, src] of Object.entries(typeof js === 'string' ? { 'a.js': js } : js)) writeFileSync(join(root, 'js', f), src);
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

console.log(`${passed} passed`);
