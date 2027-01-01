#!/usr/bin/env node
// Finds every name the site uses that nothing imports, declares or puts on `window`, every import of a name that
// the other file does not export, and every address that cannot load.
//
//   node scripts/check-names.mjs [--root <dir>]
//
// WHY. `node --check` only proves that a file parses. A call to a function whose import is missing parses fine and
// throws "x is not defined" the first time that line runs, often for one role only. Two branches can each be correct
// and merge without a conflict into exactly that fault.
//
// WHAT IT READS
//   1. js/*.js (tests too) and the inline <script> blocks of the root *.html files: every name, with real scopes.
//   2. Inline handlers (onclick="…") in the same files. They run in the page's global scope, so every name in them
//      must be a browser global or assigned to `window` somewhere; an import does not help them.
//   3. Imports between our own files, static and `await import()`: the browser refuses to load a module that asks for
//      a name the other file does not export, and then the whole page stays blank for everybody.
//   4. Addresses: an import without ./, / or https:// (there is no import map), an imported file outside js/ that
//      is not there, and a local <script src> or <link href> in the html that is not there. Letter case counts:
//      macOS forgives a wrong one, the web server does not.
// The parser is acorn, kept in scripts/vendor so that publishing needs no install step.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from './vendor/acorn.mjs';

const at = process.argv.indexOf('--root');
const ROOT = at > 0 ? process.argv[at + 1] : join(dirname(fileURLToPath(import.meta.url)), '..');

// Names the browser (or a <script> tag: L, turf, Calendly, google) provides. Only add a name that really exists
// in every browser we support; a function of ours never belongs here.
const PROVIDED = new Set(`undefined NaN Infinity globalThis Object Array String Number Boolean Symbol BigInt Function Math JSON
  Date RegExp Error TypeError RangeError SyntaxError AggregateError Promise Proxy Reflect Map Set WeakMap WeakSet WeakRef Intl
  ArrayBuffer DataView Uint8Array Uint8ClampedArray Uint16Array Uint32Array Int8Array Int16Array Int32Array Float32Array
  Float64Array parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent encodeURI decodeURI escape unescape
  window self document navigator location history screen console performance crypto caches indexedDB localStorage sessionStorage
  setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame requestIdleCallback
  cancelIdleCallback queueMicrotask structuredClone fetch alert confirm prompt open close atob btoa getComputedStyle
  getSelection matchMedia scrollTo scrollBy innerWidth innerHeight scrollX scrollY devicePixelRatio addEventListener
  removeEventListener dispatchEvent postMessage reportError
  URL URLSearchParams Headers Request Response FormData Blob File FileReader AbortController AbortSignal WebSocket
  XMLHttpRequest Event CustomEvent MouseEvent KeyboardEvent PointerEvent DragEvent InputEvent StorageEvent DataTransfer Node
  NodeFilter Element HTMLElement HTMLInputElement HTMLTextAreaElement HTMLSelectElement Image Audio Option DOMParser
  XMLSerializer DOMRect Range CSS MutationObserver ResizeObserver IntersectionObserver PerformanceObserver TextEncoder
  TextDecoder CompressionStream DecompressionStream ReadableStream Notification BroadcastChannel ClipboardItem MediaRecorder
  Worker event L turf Calendly google`.split(/\s+/));
const NODE_ONLY = new Set(['process', 'Buffer', 'global']); // the *.test.mjs files run in node

const OPTS = { ecmaVersion: 'latest', sourceType: 'module', locations: true, allowHashBang: true };
const isFn = n => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';

/** Every node directly below `n`, in no particular order. */
function* children(n) {
  for (const k in n) {
    if (k === 'type' || k === 'loc' || k === 'start' || k === 'end') continue;
    const v = n[k];
    if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') yield c; }
    else if (v && typeof v.type === 'string') yield v;
  }
}

/** The names a declaration pattern binds: a, { a, b: c, ...d }, [a, b = 1]. */
function bound(p, into) {
  if (!p) return;
  if (p.type === 'Identifier') into.add(p.name);
  else if (p.type === 'ObjectPattern') p.properties.forEach(q => bound(q.type === 'RestElement' ? q.argument : q.value, into));
  else if (p.type === 'ArrayPattern') p.elements.forEach(q => bound(q, into));
  else if (p.type === 'AssignmentPattern') bound(p.left, into);
  else if (p.type === 'RestElement') bound(p.argument, into);
}

/** `var` anywhere in this function (not in a nested one) belongs to the function. */
function hoistVars(n, into) {
  if (n.type === 'VariableDeclaration' && n.kind === 'var') n.declarations.forEach(d => bound(d.id, into));
  for (const c of children(n)) if (!isFn(c)) hoistVars(c, into);
}

/** let, const, class, function and import directly in this list of statements. */
function lexical(body, into) {
  for (let s of body) {
    if (s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration') s = s.declaration ?? s;
    if (s.type === 'VariableDeclaration') s.declarations.forEach(d => bound(d.id, into));
    else if ((s.type === 'FunctionDeclaration' || s.type === 'ClassDeclaration') && s.id) into.add(s.id.name);
    else if (s.type === 'ImportDeclaration') s.specifiers.forEach(i => into.add(i.local.name));
  }
}

/** Calls hit(name, node) for every used name that no scope of this program declares. */
export function freeNames(ast, hit) {
  const visit = (n, scopes) => {
    const known = name => scopes.some(s => s.has(name));
    const inner = (fill) => { const s = new Set(); fill(s); return [...scopes, s]; };
    const all = (sc) => { for (const c of children(n)) visit(c, sc); };
    switch (n.type) {
      case 'Identifier':
        if (!known(n.name)) hit(n.name, n);
        return;
      case 'Program':
        return all(inner(s => { lexical(n.body, s); hoistVars(n, s); }));
      case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression': {
        const sc = inner(s => {
          if (n.type !== 'ArrowFunctionExpression') s.add('arguments');
          if (n.id) s.add(n.id.name);
          n.params.forEach(p => bound(p, s));
          if (n.body.type === 'BlockStatement') { lexical(n.body.body, s); hoistVars(n.body, s); }
        });
        n.params.forEach(p => visit(p, sc));
        return visit(n.body, sc);
      }
      case 'ClassDeclaration': case 'ClassExpression': {
        const sc = inner(s => { if (n.id) s.add(n.id.name); });
        if (n.superClass) visit(n.superClass, sc);
        return visit(n.body, sc);
      }
      case 'BlockStatement': case 'StaticBlock':
        return all(inner(s => lexical(n.body, s)));
      case 'SwitchStatement':
        visit(n.discriminant, scopes);
        { const sc = inner(s => n.cases.forEach(c => lexical(c.consequent, s))); n.cases.forEach(c => visit(c, sc)); }
        return;
      case 'ForStatement':
        return all(inner(s => { if (n.init?.type === 'VariableDeclaration') lexical([n.init], s); }));
      case 'ForInStatement': case 'ForOfStatement':
        return all(inner(s => { if (n.left.type === 'VariableDeclaration') lexical([n.left], s); }));
      case 'CatchClause':
        return all(inner(s => bound(n.param, s)));
      case 'MemberExpression':
        visit(n.object, scopes);
        if (n.computed) visit(n.property, scopes);
        return;
      case 'Property': case 'PropertyDefinition': case 'MethodDefinition':
        if (n.computed) visit(n.key, scopes);
        if (n.value) visit(n.value, scopes);
        return;
      case 'LabeledStatement':
        return visit(n.body, scopes);
      case 'BreakStatement': case 'ContinueStatement': case 'ImportDeclaration': case 'ExportAllDeclaration': case 'MetaProperty':
        return;
      case 'ExportNamedDeclaration':
        if (n.declaration) visit(n.declaration, scopes);
        else if (!n.source) n.specifiers.forEach(s => visit(s.local, scopes));
        return;
      case 'UnaryExpression': // `typeof x` never throws: it is how code asks whether x exists
        if (n.operator === 'typeof' && n.argument.type === 'Identifier') return;
        return all(scopes);
      default:
        return all(scopes);
    }
  };
  visit(ast, []);
}

/** The names a file puts on `window`, so that inline handlers and other modules can use them. */
export function windowNames(ast, into) {
  const isWin = n => n?.type === 'Identifier' && (n.name === 'window' || n.name === 'globalThis');
  const objects = new Map(); // const H = { a }; H.b = …; Object.assign(window, H)
  const put = (name, more) => objects.set(name, [...(objects.get(name) ?? []), ...more]);
  const keys = o => o.properties.filter(p => p.type === 'Property' && !p.computed).map(p => p.key.name ?? p.key.value);
  const walk = n => {
    if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init?.type === 'ObjectExpression') put(n.id.name, keys(n.init));
    if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && isWin(n.left.object)) {
      const p = n.left.property;
      if (!n.left.computed) into.add(p.name); else if (p.type === 'Literal') into.add(String(p.value));
    }
    if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && !n.left.computed && objects.has(n.left.object.name)) {
      put(n.left.object.name, [n.left.property.name]);
    }
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.object.name === 'Object'
      && n.callee.property.name === 'defineProperty' && isWin(n.arguments[0]) && n.arguments[1]?.type === 'Literal') into.add(n.arguments[1].value);
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.object.name === 'Object'
      && n.callee.property.name === 'assign' && isWin(n.arguments[0])) {
      for (const a of n.arguments.slice(1)) {
        (a.type === 'ObjectExpression' ? keys(a) : objects.get(a.name) ?? []).forEach(k => into.add(k));
      }
    }
    for (const c of children(n)) walk(c);
  };
  walk(ast);
}

/** The names a module exports. `stars` are the files of its `export * from`. */
function exportsOf(ast) {
  const names = new Set(), stars = [];
  for (const n of ast.body) {
    if (n.type === 'ExportDefaultDeclaration') names.add('default');
    else if (n.type === 'ExportAllDeclaration') { if (n.exported) names.add(n.exported.name ?? n.exported.value); else stars.push(n.source.value); }
    else if (n.type === 'ExportNamedDeclaration') {
      n.specifiers.forEach(s => names.add(s.exported.name ?? s.exported.value));
      if (n.declaration?.id) names.add(n.declaration.id.name);
      else n.declaration?.declarations.forEach(d => bound(d.id, names));
    }
  }
  return { names, stars };
}

/** Calls hit(source, name, node) for every name a file takes from another module; name '*' asks only for the file. */
function importedNames(ast, hit) {
  const isImport = n => n?.type === 'ImportExpression' && n.source.type === 'Literal';
  const pattern = (p, src) => {
    if (p?.type === 'ObjectPattern') p.properties.forEach(q => { if (q.type === 'Property' && !q.computed) hit(src, q.key.name ?? q.key.value, q); });
  };
  const walk = n => {
    if (n.type === 'ImportDeclaration') {
      hit(n.source.value, '*', n);
      n.specifiers.forEach(s => {
        if (s.type === 'ImportSpecifier') hit(n.source.value, s.imported.name ?? s.imported.value, s);
        else if (s.type === 'ImportDefaultSpecifier') hit(n.source.value, 'default', s);
      });
    }
    if (n.type === 'ExportNamedDeclaration' && n.source) n.specifiers.forEach(s => hit(n.source.value, s.local.name ?? s.local.value, s));
    if (n.type === 'ExportAllDeclaration') hit(n.source.value, '*', n);
    if (isImport(n)) hit(n.source.value, '*', n);
    // const { a } = await import('./x.js')  ·  (await import('./x.js')).a  ·  import('./x.js').then(({ a }) => …) or m => m.a
    if (n.type === 'VariableDeclarator' && n.init?.type === 'AwaitExpression' && isImport(n.init.argument)) pattern(n.id, n.init.argument.source.value);
    if (n.type === 'MemberExpression' && !n.computed) {
      if (n.object.type === 'AwaitExpression' && isImport(n.object.argument)) hit(n.object.argument.source.value, n.property.name, n);
    }
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.property.name === 'then' && isImport(n.callee.object) && isFn(n.arguments[0] ?? {})) {
      const src = n.callee.object.source.value, p = n.arguments[0].params[0];
      pattern(p, src);
      if (p?.type === 'Identifier') {
        const uses = m => {
          if (m.type === 'MemberExpression' && !m.computed && m.object.type === 'Identifier' && m.object.name === p.name) hit(src, m.property.name, m);
          for (const c of children(m)) uses(c);
        };
        uses(n.arguments[0].body);
      }
    }
    for (const c of children(n)) walk(c);
  };
  walk(ast);
}

const HOLE = '_X_'; // stands for a value filled in at run time: `state.${key}=1` is read as state._X_=1

/** The texts a file builds, each ${…} or + value + replaced by HOLE, so a handler is read the way the page gets it. */
function texts(ast) {
  const out = [];
  const isText = n => n.type === 'TemplateLiteral' || (n.type === 'Literal' && typeof n.value === 'string')
    || (n.type === 'BinaryExpression' && n.operator === '+' && (isText(n.left) || isText(n.right)));
  const flat = n => n.type === 'TemplateLiteral' ? n.quasis.map(q => q.value.cooked ?? '').join(HOLE)
    : n.type === 'Literal' && typeof n.value === 'string' ? n.value
    : n.type === 'BinaryExpression' && isText(n) ? flat(n.left) + flat(n.right) : HOLE;
  const inside = n => { // texts nested in the filled-in values are texts of their own
    if (n.type === 'BinaryExpression' && isText(n)) { inside(n.left); inside(n.right); }
    else if (!(n.type === 'Literal')) for (const c of n.type === 'TemplateLiteral' ? children(n) : [n]) walk(c);
  };
  const walk = n => {
    if (isText(n)) { out.push([flat(n), n.loc.start.line]); inside(n); } else for (const c of children(n)) walk(c);
  };
  walk(ast);
  return out;
}

const HANDLER = /[\s"'`]on(?:click|dblclick|change|input|key(?:down|up|press)|mouse(?:down|up|move|over|out|enter|leave)|drag(?:start|end|over|enter|leave)?|drop|blur|focus|submit|toggle|scroll|load|error|paste|contextmenu|wheel)=(?:"([^"]*)"|'([^']*)')/g;
const unescapeHtml = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Is there a file at this path from the root, spelled exactly like this? */
function isThere(root, path) {
  let dir = root;
  for (const part of path.split('/')) {
    let entries;
    try { entries = readdirSync(dir); } catch { return false; }
    if (!entries.includes(part)) return false;
    dir = join(dir, part);
  }
  return true;
}

/** Inline handlers in a piece of html as [code, line]. */
export const handlers = (html, line) => [...html.matchAll(HANDLER)]
  .map(m => [unescapeHtml(m[1] ?? m[2]), line + html.slice(0, m.index).split('\n').length - 1]);

export function checkSite(root) {
  const files = readdirSync(join(root, 'js')).filter(f => /\.m?js$/.test(f)).sort().map(f => `js/${f}`)
    .concat(readdirSync(root).filter(f => f.endsWith('.html')).sort());
  const problems = []; const win = new Set(); const units = []; const srcs = new Map();
  for (const f of files) {
    const src = readFileSync(join(root, f), 'utf8'); srcs.set(f, src);
    const scripts = f.endsWith('.html')
      ? [...src.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => [m[1], src.slice(0, m.index).split('\n').length, !/type="module"/.test(m[0])])
      : [[src, 1, false]];
    for (const [code, line, classic] of scripts) {
      const ast = parse(code, OPTS); windowNames(ast, win); units.push({ f, ast, line });
      if (classic) { lexical(ast.body, win); hoistVars(ast, win); }
    }
  }
  const ok = (name, f) => PROVIDED.has(name) || win.has(name) || (f.endsWith('.mjs') && NODE_ONLY.has(name));
  for (const { f, ast, line } of units) freeNames(ast, (name, n) => {
    if (!ok(name, f)) problems.push({ name, where: `${f}:${n.loc.start.line + line - 1}`, how: 'not imported or declared' });
  });
  // Imports between our own files. An address outside js/ and the root is not ours to check.
  const mods = new Map(units.filter(u => u.f.startsWith('js/')).map(u => [u.f, exportsOf(u.ast)]));
  const file = (from, src) => /^\.\.?\//.test(src) ? posix.join(posix.dirname(from), src.split('?')[0]) : null;
  const has = (f, name, seen = new Set()) => {
    const m = mods.get(f);
    if (!m || seen.has(f)) return false;
    seen.add(f);
    return m.names.has(name) || (name !== 'default' && m.stars.some(s => has(file(f, s), name, seen)));
  };
  let imports = 0;
  for (const { f, ast, line } of units) importedNames(ast, (src, name, n) => {
    const where = `${f}:${n.loc.start.line + line - 1}`;
    const to = file(f, src);
    if (name === '*' && !to && !f.endsWith('.mjs') && !/^(\/|https?:|data:)/.test(src)) {
      problems.push({ name: src, where, how: 'a bare name the browser cannot load' });
    }
    if (!to) return;
    if (!/^js\/[^/]+\.m?js$/.test(to)) {
      if (name === '*' && !isThere(root, to)) problems.push({ name: to, where, how: 'imported, but there is no such file' });
      return;
    }
    if (name === '*') { if (!mods.has(to)) problems.push({ name: to, where, how: 'imported, but there is no such file' }); return; }
    imports++;
    if (mods.has(to) && !has(to, name)) problems.push({ name, where, how: `imported from ${to}, which does not export it` });
  });
  // Local files the html loads.
  for (const [f, src] of srcs) {
    if (!f.endsWith('.html')) continue;
    for (const m of src.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)=(["'])(.*?)\1/g)) {
      const to = m[2].split(/[?#]/)[0];
      if (!to || /^([a-z][\w+.-]*:|\/\/)/i.test(to) || isThere(root, posix.normalize(to.replace(/^\//, '')))) continue;
      problems.push({ name: to, where: `${f}:${src.slice(0, m.index).split('\n').length}`, how: 'loaded by the page, but there is no such file' });
    }
  }
  let read = 0; const unread = [];
  const pieces = units.filter(u => u.f.endsWith('.js')).flatMap(u => texts(u.ast).flatMap(([s, l]) => handlers(s, l).map(([c, n]) => [u.f, c, n])))
    .concat([...srcs].filter(([f]) => f.endsWith('.html')).flatMap(([f, s]) => handlers(s, 1).map(([c, n]) => [f, c, n])));
  for (const [f, code, line] of pieces) {
    const where = `${f}:${line}`;
    const seen = name => {
      if (!name.includes(HOLE) && !ok(name, f)) problems.push({ name, where, how: 'used in an inline handler but never put on window' });
    };
    let ast;
    try { ast = parse(`async function h(event) {\n${code}\n}`, { ...OPTS, sourceType: 'script' }); read++; } catch { unread.push([where, code]); }
    if (ast) freeNames(ast.body[0].body, seen);
    else for (const m of code.matchAll(/(?<![\w$.'"])([A-Za-z_$][\w$]*)\s*\(/g)) if (!/^(if|for|while|switch|function|return|catch|typeof)$/.test(m[1])) seen(m[1]);
  }
  return { problems, files: files.length, handlers: read + unread.length, unread, win: win.size, imports };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = checkSite(ROOT);
  for (const p of r.problems) console.error(`  ✗ [names] ${p.where}: "${p.name}" is ${p.how}`);
  if (process.argv.includes('--verbose')) for (const [w, c] of r.unread) console.log(`    read by pattern only: ${w}: ${c.slice(0, 120)}`);
  console.log(`   checked ${r.files} files and ${r.handlers} inline handlers (${r.unread.length} by pattern only), ${r.imports} imported names; ${r.win} names on window`);
  process.exit(r.problems.length ? 1 : 0);
}
