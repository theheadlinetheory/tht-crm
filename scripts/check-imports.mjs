#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// Import-resolution check — every import must resolve, every imported name must
// be exported.
//
//   node scripts/check-imports.mjs [--root <dir>] [--quiet]
//
// WHY. The app is raw ES modules with no build step. `node --check` (ci-check
// step 1) only proves each file PARSES. An import of a file that does not
// exist, or of a name the target does not export, parses fine — and then the
// browser refuses to link the module graph, so the whole CRM shows "failed to
// load" for every user. Nothing checked that before this script.
//
// WHAT IT CHECKS
//   1. Every static import / re-export and every literal dynamic import() in
//      js/**/*.js and in the root *.html files resolves to a real file, with
//      the exact letter case (macOS forgives a wrong case, the web server does
//      not).
//   2. Every imported name is exported by its target: named, default,
//      renamed (`a as b`), re-exported (`export { a } from`, `export * from`,
//      `export * as ns from`). Namespace imports only need the file.
//   3. For dynamic imports, the names the code visibly takes from the module:
//        const { a, b } = await import('./x.js')
//        (await import('./x.js')).a
//        import('./x.js').then(({ a }) => …)   and   .then(m => m.a(…))
//   4. Local <script src> and <link href> files named in the html exist.
//   5. A bare specifier (`import x from 'lodash'`) is an error: with no import
//      map the browser cannot resolve it.
//
// HOW. Export names are not guessed with regular expressions: each file is
// handed to V8 (node's vm.SourceTextModule) and its export list is read back
// from the linked module namespace, so re-exports, `export *` chains, cycles
// and every declaration form behave exactly as they do in the browser. A small
// tokenizer finds the import statements (V8 does not expose imported names).
// Two cross-checks keep the tokenizer honest: the specifiers it finds must
// equal the ones V8 reports for the same file, and after the per-name checks
// the whole graph is linked by V8 once more — if V8 rejects a graph this
// script passed, that is reported as a failure too.
//
// External URLs (https://…) are not fetched: the file check and the name check
// stop at the repo boundary. scripts/check-cdn-pins.mjs covers those.
// ─────────────────────────────────────────────────────────────────────────────
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, relative, sep, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// vm.SourceTextModule sits behind a flag. Re-run this same script with it.
if (typeof vm.SourceTextModule !== 'function') {
  if (process.env.CHECK_IMPORTS_RESPAWNED) {
    console.error('✗ this node cannot provide vm.SourceTextModule even with --experimental-vm-modules');
    process.exit(2);
  }
  const r = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', ...process.argv.slice(1)],
    { stdio: 'inherit', env: { ...process.env, CHECK_IMPORTS_RESPAWNED: '1' } });
  process.exit(r.status ?? 2);
}

// ── tokenizer ────────────────────────────────────────────────────────────────
// Just enough JavaScript lexing to walk past comments, strings, template
// literals and regular expressions without mistaking their contents for code.
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw',
  'case', 'do', 'else', 'yield', 'await']);
const ID_START = /[A-Za-z_$\u00a0-\uffff]/;
const ID_PART = /[\w$\u00a0-\uffff]/;

/** → { tokens:[{t,v,pos,line,depth}], error } — t: word | punct | str | tpl | regex | num */
export function tokenize(src) {
  const tokens = [];
  const stack = [];           // open brackets: '(' '[' '{' and '${' (template expression)
  let i = 0, line = 1;
  const n = src.length;
  const push = (t, v, pos, ln) => tokens.push({ t, v, pos, line: ln, depth: stack.length });
  const fail = msg => ({ tokens, error: `line ${line}: ${msg}` });
  const regexAllowed = () => {
    const p = tokens[tokens.length - 1];
    if (!p) return true;
    if (p.t === 'word') return REGEX_AFTER_WORD.has(p.v);
    if (p.t === 'punct') return !(p.v === ')' || p.v === ']');
    return false;             // after a string, number, template or regex a slash is division
  };
  // Reads template text starting at i (just after ` or after the } that closed ${ … }).
  // Returns 'expr' when it stopped at ${ (pushed on the stack), 'end' at the closing backtick.
  const templateText = () => {
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '\n') line++;
      if (c === '`') { i++; return 'end'; }
      if (c === '$' && src[i + 1] === '{') { i += 2; stack.push('${'); return 'expr'; }
      i++;
    }
    return 'eof';
  };
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\ufeff' || c === '\u00a0' || c === '\u2028' || c === '\u2029') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) return fail('unterminated /* comment');
      for (let k = i; k < end; k++) if (src[k] === '\n') line++;
      i = end + 2; continue;
    }
    if (c === '#' && src[i + 1] === '!' && i === 0) { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '"' || c === "'") {
      const start = i, ln = line; i++;
      while (i < n && src[i] !== c) {
        if (src[i] === '\\') { if (src[i + 1] === '\n') line++; i += 2; continue; }
        if (src[i] === '\n') return fail('unterminated string');
        i++;
      }
      if (i >= n) return fail('unterminated string');
      i++;
      push('str', src.slice(start + 1, i - 1), start, ln);
      continue;
    }
    if (c === '`') {
      const start = i, ln = line; i++;
      const r = templateText();
      if (r === 'eof') return fail('unterminated template literal');
      // A template with no ${} is a complete token; one with expressions is recorded as it opens.
      push('tpl', r === 'end' ? src.slice(start + 1, i - 1) : null, start, ln);
      continue;
    }
    if (c === '}' && stack[stack.length - 1] === '${') {
      stack.pop();
      const r = templateText();
      if (r === 'eof') return fail('unterminated template literal');
      continue;
    }
    if (c === '/' && regexAllowed()) {
      const start = i, ln = line; i++;
      let inClass = false;
      while (i < n) {
        const d = src[i];
        if (d === '\\') { i += 2; continue; }
        if (d === '\n') return fail('unterminated regular expression');
        if (d === '[') inClass = true;
        else if (d === ']') inClass = false;
        else if (d === '/' && !inClass) break;
        i++;
      }
      if (i >= n) return fail('unterminated regular expression');
      i++;
      while (i < n && /[a-z]/i.test(src[i])) i++;
      push('regex', src.slice(start, i), start, ln);
      continue;
    }
    if (ID_START.test(c)) {
      const start = i; i++;
      while (i < n && ID_PART.test(src[i])) i++;
      push('word', src.slice(start, i), start, line);
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      const start = i; i++;
      while (i < n && /[\w.]/.test(src[i])) i++;
      push('num', src.slice(start, i), start, line);
      continue;
    }
    if (c === '(' || c === '[' || c === '{') { push('punct', c, i, line); stack.push(c); i++; continue; }
    if (c === ')' || c === ']' || c === '}') {
      const want = c === ')' ? '(' : c === ']' ? '[' : '{';
      if (stack[stack.length - 1] !== want) return fail(`unbalanced "${c}"`);
      stack.pop();
      push('punct', c, i, line); i++; continue;
    }
    if (c === '?' && src[i + 1] === '.' && !/[0-9]/.test(src[i + 2] || '')) { push('punct', '?.', i, line); i += 2; continue; }
    if (c === '=' && src[i + 1] === '>') { push('punct', '=>', i, line); i += 2; continue; }
    if (c === '.' && src[i + 1] === '.' && src[i + 2] === '.') { push('punct', '...', i, line); i += 3; continue; }
    push('punct', c, i, line); i++;
  }
  if (stack.length) return { tokens, error: `unbalanced "${stack[stack.length - 1]}" at end of file` };
  return { tokens, error: null };
}

// ── import / export statements ───────────────────────────────────────────────
const is = (tk, t, v) => !!tk && tk.t === t && (v === undefined || tk.v === v);

/** Index of the bracket that closes the one opening at tokens[open]. */
function closing(tokens, open) {
  const depth = tokens[open].depth;
  for (let k = open + 1; k < tokens.length; k++) {
    const tk = tokens[k];
    if (tk.t === 'punct' && tk.depth === depth && (tk.v === ')' || tk.v === ']' || tk.v === '}')) return k;
  }
  return -1;
}
/** Index of the bracket that opens the one closing at tokens[close]. */
function opening(tokens, close) {
  const depth = tokens[close].depth;
  for (let k = close - 1; k >= 0; k--) {
    const tk = tokens[k];
    if (tk.t === 'punct' && tk.depth === depth && (tk.v === '(' || tk.v === '[' || tk.v === '{')) return k;
  }
  return -1;
}
/** `{ a, b as c, "d" as e }` → first name of each entry (the name on the exporting side). */
function specifierNames(tokens, open, close) {
  const names = [];
  let k = open + 1;
  while (k < close) {
    const tk = tokens[k];
    if (tk.t === 'word' || tk.t === 'str') names.push(tk.v);
    while (k < close && !is(tokens[k], 'punct', ',')) k++;
    k++;
  }
  return names;
}
/** `{ a, b: c, d = 1, ...rest }` (a destructuring pattern) → property names read. */
function patternNames(tokens, open, close) {
  const names = [];
  const inner = tokens[open].depth + 1;
  let k = open + 1, atStart = true;
  for (; k < close; k++) {
    const tk = tokens[k];
    if (tk.depth !== inner) continue;
    if (is(tk, 'punct', ',')) { atStart = true; continue; }
    if (atStart) { if (tk.t === 'word' || tk.t === 'str') names.push(tk.v); atStart = false; }
  }
  return names;
}

/**
 * → { imports: [{ spec, line, kind, names, star }], problems: [{ line, msg }] }
 *   kind: 'static' | 'reexport' | 'dynamic'
 *   names: names taken from the target ('default' for a default import); star: `export * from`
 */
export function scanModule(src) {
  const { tokens, error } = tokenize(src);
  const imports = [], problems = [];
  if (error) { problems.push({ line: Number(error.match(/^line (\d+)/)?.[1]) || 1, msg: `could not read the file as JavaScript (${error})` }); return { imports, problems, tokens }; }
  for (let k = 0; k < tokens.length; k++) {
    const tk = tokens[k];
    if (tk.t !== 'word' || (tk.v !== 'import' && tk.v !== 'export')) continue;
    const prev = tokens[k - 1];
    if (is(prev, 'punct', '.') || is(prev, 'punct', '?.')) continue;                   // obj.import / obj.export
    const next = tokens[k + 1];
    if (tk.v === 'import') {
      if (is(next, 'punct', '(')) {                                                      // import( … )
        const end = closing(tokens, k + 1);
        const arg = tokens[k + 2];
        const literal = end === k + 3 && (arg.t === 'str' || (arg.t === 'tpl' && arg.v !== null));
        if (!literal) { imports.push({ spec: null, line: tk.line, kind: 'dynamic', names: [], star: false }); continue; }
        imports.push({ spec: arg.v, line: tk.line, kind: 'dynamic', names: dynamicNames(tokens, k, end), star: false });
        continue;
      }
      if (is(next, 'punct', '.')) continue;                                              // import.meta
      if (tk.depth !== 0) continue;
      if (is(next, 'str')) { imports.push({ spec: next.v, line: tk.line, kind: 'static', names: [], star: false }); continue; }
      // import Default, { a as b }, * as ns from 'spec'
      const names = [];
      let j = k + 1, ok = false;
      for (; j < tokens.length; j++) {
        const t = tokens[j];
        if (is(t, 'word', 'from') && is(tokens[j + 1], 'str')) { ok = true; break; }
        if (is(t, 'punct', '{')) { const c = closing(tokens, j); names.push(...specifierNames(tokens, j, c)); j = c; continue; }
        if (is(t, 'punct', '*')) { j += 2; continue; }                                    // * as ns
        if (is(t, 'punct', ',')) continue;
        if (t.t === 'word') { names.push('default'); continue; }
        break;
      }
      if (ok) imports.push({ spec: tokens[j + 1].v, line: tk.line, kind: 'static', names, star: false });
      else problems.push({ line: tk.line, msg: 'could not read this import statement' });
      continue;
    }
    // export … from 'spec'
    if (tk.depth !== 0) continue;
    if (is(next, 'punct', '*')) {
      let j = k + 2;
      if (is(tokens[j], 'word', 'as')) j += 2;
      if (is(tokens[j], 'word', 'from') && is(tokens[j + 1], 'str')) {
        imports.push({ spec: tokens[j + 1].v, line: tk.line, kind: 'reexport', names: [], star: j === k + 2 });
      } else problems.push({ line: tk.line, msg: 'could not read this export statement' });
      continue;
    }
    if (is(next, 'punct', '{')) {
      const c = closing(tokens, k + 1);
      if (is(tokens[c + 1], 'word', 'from') && is(tokens[c + 2], 'str')) {
        imports.push({ spec: tokens[c + 2].v, line: tk.line, kind: 'reexport', names: specifierNames(tokens, k + 1, c), star: false });
      }
    }
  }
  return { imports, problems, tokens };
}

/** Names the surrounding code visibly takes from `import('…')` at tokens[k]..tokens[end]. */
function dynamicNames(tokens, k, end) {
  const names = [];
  const awaited = is(tokens[k - 1], 'word', 'await');
  // (await import('x')).name
  if (awaited && is(tokens[k - 2], 'punct', '(') && is(tokens[end + 1], 'punct', ')') &&
      (is(tokens[end + 2], 'punct', '.') || is(tokens[end + 2], 'punct', '?.')) && is(tokens[end + 3], 'word')) {
    names.push(tokens[end + 3].v);
  }
  // const { a, b: c } = await import('x')
  if (awaited && is(tokens[k - 2], 'punct', '=') && is(tokens[k - 3], 'punct', '}')) {
    const open = opening(tokens, k - 3);
    const decl = tokens[open - 1];
    if (open > 0 && decl.t === 'word' && ['const', 'let', 'var'].includes(decl.v)) names.push(...patternNames(tokens, open, k - 3));
  }
  // import('x').then(…)
  if (is(tokens[end + 1], 'punct', '.') && is(tokens[end + 2], 'word', 'then') && is(tokens[end + 3], 'punct', '(')) {
    const thenClose = closing(tokens, end + 3);
    let p = end + 4;
    if (is(tokens[p], 'word', 'async')) p++;
    let param = null;
    if (is(tokens[p], 'word') && is(tokens[p + 1], 'punct', '=>')) param = tokens[p].v;                       // m => …
    else if (is(tokens[p], 'punct', '(')) {
      const pc = closing(tokens, p);
      if (is(tokens[pc + 1], 'punct', '=>')) {
        if (pc === p + 2 && is(tokens[p + 1], 'word')) param = tokens[p + 1].v;                               // (m) => …
        else if (is(tokens[p + 1], 'punct', '{') && closing(tokens, p + 1) === pc - 1) names.push(...patternNames(tokens, p + 1, pc - 1)); // ({ a }) => …
      }
    }
    if (param) {
      // `m.x && m.x()`, `m.x?.()` and `typeof m.x` deliberately probe for a name that may be absent,
      // so a name probed anywhere in this callback is not required to exist.
      const used = [], probed = new Set();
      for (let j = p + 2; j < thenClose; j++) {
        if (is(tokens[j], 'word', param) && !is(tokens[j - 1], 'punct', '.') && !is(tokens[j - 1], 'punct', '?.') &&
            (is(tokens[j + 1], 'punct', '.') || is(tokens[j + 1], 'punct', '?.')) && is(tokens[j + 2], 'word')) {
          const probe = is(tokens[j + 3], 'punct', '&') || is(tokens[j + 3], 'punct', '?.') || is(tokens[j + 3], 'punct', '?') ||
            is(tokens[j + 3], 'punct', '|') || is(tokens[j - 1], 'word', 'typeof');
          if (probe) probed.add(tokens[j + 2].v); else used.push(tokens[j + 2].v);
        }
      }
      names.push(...used.filter(u => !probed.has(u)));
    }
  }
  return [...new Set(names)];
}

// ── html ─────────────────────────────────────────────────────────────────────
/** → { modules:[{ src, line }], refs:[{ url, line, tag }] } — inline module scripts and src/href references. */
export function scanHtml(html) {
  const modules = [], refs = [];
  const lineAt = pos => html.slice(0, pos).split('\n').length;
  const noComments = html.replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ' '));
  for (const m of noComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = m[1];
    const src = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const isModule = /\btype\s*=\s*["']?module\b/i.test(attrs);
    if (src) refs.push({ url: src[1] ?? src[2] ?? src[3], line: lineAt(m.index), tag: isModule ? 'module-script' : 'script' });
    else if (isModule) modules.push({ src: m[2], line: lineAt(m.index + m[0].indexOf('>') + 1) });
  }
  for (const m of noComments.matchAll(/<link\b([^>]*)>/gi)) {
    const href = m[1].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rel = m[1].match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const relv = (rel?.[1] ?? rel?.[2] ?? rel?.[3] ?? '').toLowerCase();
    if (href && /\b(stylesheet|modulepreload|preload|manifest)\b/.test(relv)) refs.push({ url: href[1] ?? href[2] ?? href[3], line: lineAt(m.index), tag: 'link' });
  }
  return { modules, refs };
}

// ── the check ────────────────────────────────────────────────────────────────
const isExternal = s => /^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//');
const stripQuery = s => s.replace(/[?#].*$/, '');

function listFiles(root, dir, out = []) {
  const abs = join(root, dir);
  if (!existsSync(abs)) return out;
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const rel = posix.join(dir, e.name);
    if (e.isDirectory()) listFiles(root, rel, out); else out.push(rel);
  }
  return out;
}

export async function checkImports(root) {
  const errors = [];   // { file, line, msg }
  const err = (file, line, msg) => errors.push({ file, line, msg });

  // Real file names, exact case, for everything a browser could be asked for.
  const allFiles = new Set(listFiles(root, '.').map(f => posix.normalize(f)));
  const lowerIndex = new Map([...allFiles].map(f => [f.toLowerCase(), f]));
  const moduleFiles = [...allFiles].filter(f => /^js\/.*\.js$/.test(f)).sort();
  const htmlFiles = [...allFiles].filter(f => /^[^/]+\.html$/.test(f)).sort();

  /** Resolve a local specifier written in `from` to a repo-relative path, or report why not. */
  const resolveLocal = (from, spec, line, what) => {
    const clean = stripQuery(spec);
    if (!clean) { err(from, line, `${what} has an empty path`); return null; }
    const target = clean.startsWith('/') ? posix.normalize(clean.slice(1)) : posix.normalize(posix.join(posix.dirname(from), clean));
    if (target.startsWith('..')) { err(from, line, `${what} '${spec}' points outside the site`); return null; }
    if (allFiles.has(target)) return target;
    const other = lowerIndex.get(target.toLowerCase());
    if (other) err(from, line, `${what} '${spec}' does not match the file's letter case: the file is '${other}'. It loads on macOS and fails on the web server.`);
    else err(from, line, `${what} '${spec}' does not exist (looked for ${target})`);
    return null;
  };

  // 1. Read every module: the tokenizer's view (imports) and V8's view (syntax + specifiers).
  const mods = new Map(); // file → { src, imports, v8Specs }
  const sources = new Map(moduleFiles.map(f => [f, readFileSync(join(root, f), 'utf8')]));
  const inlineModules = [];
  const htmlRefs = [];
  for (const h of htmlFiles) {
    const { modules, refs } = scanHtml(readFileSync(join(root, h), 'utf8'));
    modules.forEach((m, i) => { const id = `${h}#module${i + 1}`; sources.set(id, '\n'.repeat(m.line - 1) + m.src); inlineModules.push({ id, html: h }); });
    refs.forEach(r => htmlRefs.push({ html: h, ...r }));
  }
  const dirOf = id => (id.includes('#') ? id.split('#')[0] : id); // an inline module resolves relative to its html file
  const makeV8 = (id, src) => new vm.SourceTextModule(src, { identifier: id });
  for (const [id, src] of sources) {
    const scan = scanModule(src);
    for (const p of scan.problems) err(dirOf(id), p.line, p.msg);
    let v8Specs = null;
    try { v8Specs = [...new Set(makeV8(id, src).dependencySpecifiers)].sort(); }
    catch (e) { err(dirOf(id), Number(String(e.stack).match(new RegExp(id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':(\\d+)'))?.[1]) || 1, `syntax error: ${e.message}`); }
    mods.set(id, { src, imports: scan.imports, v8Specs });
    if (v8Specs && !scan.problems.length) {
      const mine = [...new Set(scan.imports.filter(i => i.kind !== 'dynamic').map(i => i.spec))].sort();
      if (JSON.stringify(mine) !== JSON.stringify(v8Specs)) {
        err(dirOf(id), 1, `check-imports found different imports than the JavaScript engine did — this is a bug in scripts/check-imports.mjs, not in the file. ` +
          `Script: [${mine.join(', ')}]  Engine: [${v8Specs.join(', ')}]`);
      }
    }
  }

  // 2. Resolve every specifier to a file.
  const targetOf = new Map(); // `${id}\n${spec}` → repo-relative file | null (external or unresolved)
  let staticEdges = 0, dynamicEdges = 0, nonLiteral = 0;
  const externals = new Map(); // url → Set(names imported)
  for (const [id, m] of mods) {
    for (const imp of m.imports) {
      if (imp.spec === null) { nonLiteral++; continue; }
      imp.kind === 'dynamic' ? dynamicEdges++ : staticEdges++;
      const key = `${id}\n${imp.spec}`;
      const what = imp.kind === 'dynamic' ? 'dynamic import' : imp.kind === 'reexport' ? 're-export' : 'import';
      if (isExternal(imp.spec)) {
        if (!externals.has(imp.spec)) externals.set(imp.spec, new Set());
        imp.names.forEach(n => externals.get(imp.spec).add(n));
        targetOf.set(key, null);
        continue;
      }
      if (!/^(\.\.?\/|\/)/.test(imp.spec)) {
        err(dirOf(id), imp.line, `${what} '${imp.spec}' is a bare specifier — the browser cannot resolve it (use ./, ../ or a full URL)`);
        targetOf.set(key, null);
        continue;
      }
      if (targetOf.has(key) && targetOf.get(key)) { imp.target = targetOf.get(key); continue; }
      const t = resolveLocal(dirOf(id), imp.spec, imp.line, what);
      if (t && !sources.has(t)) { err(dirOf(id), imp.line, `${what} '${imp.spec}' resolves to ${t}, which is not a module under js/`); targetOf.set(key, null); continue; }
      targetOf.set(key, t);
      imp.target = t;
    }
  }
  for (const r of htmlRefs) {
    if (isExternal(r.url) || r.url.startsWith('data:') || r.url.startsWith('#')) continue;
    resolveLocal(r.html, r.url, r.line, r.tag === 'link' ? '<link href>' : '<script src>');
  }

  // 3. Export names, straight from V8. Each module is linked against stand-ins for its
  //    dependencies; a stand-in for `export * from './d.js'` carries d's real export list.
  const exportsOf = new Map(); // id → Set(names) | null when it cannot be computed
  const computing = new Set();
  const stub = names => new vm.SyntheticModule([...new Set(names)], () => {});
  async function exportNames(id) {
    if (exportsOf.has(id)) return exportsOf.get(id);
    if (computing.has(id)) return new Set();          // an `export *` cycle adds nothing new
    computing.add(id);
    const m = mods.get(id);
    let out = null;
    if (m.v8Specs) {
      const want = new Map(); // spec → names the stand-in must offer
      for (const imp of m.imports) {
        if (imp.kind === 'dynamic' || imp.spec === null) continue;
        if (!want.has(imp.spec)) want.set(imp.spec, new Set());
        imp.names.forEach(n => want.get(imp.spec).add(n));
        if (imp.star && imp.target) for (const n of (await exportNames(imp.target)) || []) if (n !== 'default') want.get(imp.spec).add(n);
      }
      try {
        const mod = makeV8(id, m.src);
        await mod.link(spec => stub(want.get(spec) || []));
        out = new Set(Object.getOwnPropertyNames(mod.namespace));
      } catch (e) { err(dirOf(id), 1, `could not read this module's exports: ${e.message}`); }
    }
    computing.delete(id);
    exportsOf.set(id, out);
    return out;
  }
  for (const id of mods.keys()) await exportNames(id);

  // 4. Every imported name exists on its target.
  for (const [id, m] of mods) {
    for (const imp of m.imports) {
      if (!imp.target) continue;
      const have = exportsOf.get(imp.target);
      if (!have) continue;
      for (const name of imp.names) {
        if (have.has(name)) continue;
        const what = name === 'default' ? 'a default export' : `an export named '${name}'`;
        const how = imp.kind === 'dynamic' ? 'dynamic import uses' : imp.kind === 'reexport' ? 're-exports' : 'imports';
        err(dirOf(id), imp.line, `${how} '${name}' from '${imp.spec}', but ${imp.target} has no ${name === 'default' ? 'default export' : what.replace('an export', 'export')}`);
      }
    }
  }

  // 5. Belt and braces: let V8 link the real graph. It must agree with the checks above.
  const before = errors.length;
  if (!before) {
    const real = new Map();
    const get = id => { if (!real.has(id)) real.set(id, makeV8(id, mods.get(id).src)); return real.get(id); };
    const ext = new Map();
    const linker = (spec, ref) => {
      if (isExternal(spec)) { if (!ext.has(spec)) ext.set(spec, stub([...(externals.get(spec) || []), 'default'])); return ext.get(spec); }
      const t = targetOf.get(`${ref.identifier}\n${spec}`);
      if (!t) throw new Error(`unresolved '${spec}' from ${ref.identifier}`);
      return get(t);
    };
    for (const id of mods.keys()) {
      try { const mod = get(id); if (mod.status === 'unlinked') await mod.link(linker); }
      catch (e) {
        err(dirOf(id), 1, `the JavaScript engine refuses to link the module graph from here: ${e.message}. check-imports missed the cause — fix the import, and report the gap in scripts/check-imports.mjs.`);
        break;
      }
    }
  }

  // 6. Information only: modules nothing imports.
  const reached = new Set();
  const queue = inlineModules.map(m => m.id);
  for (const r of htmlRefs) if (r.tag === 'module-script' && !isExternal(r.url)) { const t = posix.normalize(posix.join(posix.dirname(r.html), stripQuery(r.url))); if (sources.has(t)) queue.push(t); }
  while (queue.length) {
    const id = queue.pop();
    if (reached.has(id)) continue;
    reached.add(id);
    for (const imp of mods.get(id)?.imports || []) if (imp.target && !reached.has(imp.target)) queue.push(imp.target);
  }
  const orphans = moduleFiles.filter(f => !reached.has(f));

  errors.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { errors, stats: { modules: moduleFiles.length, html: htmlFiles.length, inlineModules: inlineModules.length, staticEdges, dynamicEdges, nonLiteral,
    htmlRefs: htmlRefs.length, externals: [...externals.keys()].sort(), orphans } };
}

async function main() {
  const args = process.argv.slice(2);
  const rootArg = args.indexOf('--root');
  const root = rootArg >= 0 ? args[rootArg + 1] : join(dirname(fileURLToPath(import.meta.url)), '..');
  const quiet = args.includes('--quiet');
  const { errors, stats } = await checkImports(root);
  if (!quiet) {
    console.log(`   ${stats.modules} modules under js/, ${stats.html} html file(s) with ${stats.inlineModules} inline module(s)`);
    console.log(`   ${stats.staticEdges} static imports and re-exports, ${stats.dynamicEdges} dynamic imports, ${stats.htmlRefs} script/link references`);
    if (stats.externals.length) console.log(`   external modules (not fetched): ${stats.externals.join(', ')}`);
    if (stats.nonLiteral) console.log(`   note: ${stats.nonLiteral} import() call(s) build their path at run time and cannot be checked`);
    if (stats.orphans.length) console.log(`   note: ${stats.orphans.length} module(s) are not imported by anything: ${stats.orphans.join(', ')}`);
  }
  if (errors.length) {
    for (const e of errors) console.error(`  ✗ ${e.file}:${e.line}  ${e.msg}`);
    console.error(`\n✗ Import check FAILED with ${errors.length} problem(s). The browser would refuse to load the app.`);
    return 1;
  }
  if (!quiet) console.log('✓ Every import resolves and every imported name is exported.');
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(await main());
