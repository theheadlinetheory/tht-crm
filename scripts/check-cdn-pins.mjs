#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// CDN pin check — code loaded from someone else's server must name an exact
// version.
//
//   node scripts/check-cdn-pins.mjs [--root <dir>] [--online]
//
// WHY. The app loads a few libraries straight from public CDNs at run time. A
// URL like `…/@supabase/supabase-js@2` means "whatever 2.x is newest right
// now": a release on their side changes the code every user runs, with no
// commit, no review and no deploy on ours. Pinning to `@2.121.0` makes a
// library upgrade a visible diff that goes through the same checks as any
// other change.
//
// WHAT IT CHECKS, in the root *.html, js/**/*.js and css/**/*.css:
//   1. Every URL on a package CDN (unpkg, esm.sh, jsdelivr, cdnjs, …) carries
//      an exact version: @1.2.3, not @1, @1.2, @latest or no version at all.
//   2. Every <script src> / <link rel="stylesheet"> that points at a package
//      CDN has integrity="sha…" and crossorigin, so the browser refuses a file
//      whose bytes differ from the ones that were reviewed.
//      (An ES-module `import … from 'https://…'` cannot carry an integrity
//      attribute; the exact version is the only pin available there.)
//   3. Any OTHER external host that serves code or styles to the page must be
//      listed in UNPINNABLE below, with the reason it cannot be pinned. A new
//      external script host is therefore a deliberate, reviewed edit here.
//
// --online additionally downloads each pinned <script>/<link> file and checks
// that its hash matches the integrity attribute. It needs the network, so CI
// does not use it; run it by hand after changing a pin.
// ─────────────────────────────────────────────────────────────────────────────
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Hosts that serve npm packages by version. A URL on one of these must be pinned exactly. */
export const PACKAGE_CDNS = ['unpkg.com', 'esm.sh', 'cdn.esm.sh', 'cdn.jsdelivr.net', 'fastly.jsdelivr.net', 'cdnjs.cloudflare.com',
  'esm.run', 'cdn.skypack.dev', 'jspm.dev', 'ga.jspm.io', 'deno.land', 'jsr.io', 'ajax.googleapis.com', 'code.jquery.com',
  'stackpath.bootstrapcdn.com', 'cdn.tailwindcss.com'];

/** External hosts that serve code or styles and CANNOT be pinned. Each needs a reason. */
export const UNPINNABLE = {
  'assets.calendly.com': 'Calendly booking widget: Calendly publishes one unversioned file and updates it in place.',
  'fonts.googleapis.com': 'Google Fonts stylesheet: generated per browser, no versioned URL exists.',
  'maps.googleapis.com': 'Google Maps JavaScript API loader: Google serves its current release and retires old ones on its own schedule.',
};

const EXACT = /@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?(?=[/?#]|$)/;   // npm-style: name@1.2.3
const CDNJS_EXACT = /\/ajax\/libs\/[^/]+\/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\//;        // cdnjs: /ajax/libs/name/1.2.3/
const DENO_EXACT = /@v?\d+\.\d+\.\d+(?=[/?#]|$)/;                                       // deno.land/std@0.224.0, /x/name@v1.2.3

export function isPinned(url) {
  let u;
  try { u = new URL(url.startsWith('//') ? 'https:' + url : url); } catch { return false; }
  const path = decodeURIComponent(u.pathname);
  if (u.hostname === 'cdnjs.cloudflare.com') return CDNJS_EXACT.test(path);
  if (u.hostname === 'deno.land') return DENO_EXACT.test(path);
  return EXACT.test(path);
}
const hostOf = url => { try { return new URL(url.startsWith('//') ? 'https:' + url : url).hostname; } catch { return ''; } };
const lineAt = (src, pos) => src.slice(0, pos).split('\n').length;
const attr = (attrs, name) => { const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')); return m ? (m[1] ?? m[2] ?? m[3]) : null; };
const hasAttr = (attrs, name) => new RegExp(`\\b${name}\\b`, 'i').test(attrs);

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

/** → { errors:[{file,line,msg}], refs:[{file,line,url,kind,integrity}] } */
export function checkCdnPins(root) {
  const errors = [], refs = [];
  const err = (file, line, msg) => errors.push({ file, line, msg });
  const files = listFiles(root, '.').map(f => posix.normalize(f));
  const html = files.filter(f => /^[^/]+\.html$/.test(f));
  const js = files.filter(f => /^js\/.*\.js$/.test(f));
  const css = files.filter(f => /^css\/.*\.css$/.test(f));

  /** kind: 'tag' (script/link in html), 'import' (ES module), 'inject' (script.src = … in JS), 'css' (@import / url()), 'mention' (any other URL on a package CDN) */
  const see = (file, line, url, kind, tagAttrs = null) => {
    const host = hostOf(url);
    if (!host) return;
    const onPackageCdn = PACKAGE_CDNS.includes(host);
    if (!onPackageCdn && kind === 'mention') return;
    refs.push({ file, line, url, kind, integrity: tagAttrs ? attr(tagAttrs, 'integrity') : null });
    if (onPackageCdn) {
      if (!isPinned(url)) err(file, line, `${url} does not name an exact version (want …@1.2.3…). A floating version changes under us with no deploy.`);
      else if (kind === 'tag') {
        const integrity = attr(tagAttrs, 'integrity');
        if (!integrity || !/^sha(256|384|512)-[A-Za-z0-9+/=]+$/.test(integrity)) err(file, line, `${url} needs integrity="sha384-…" so the browser rejects a file that differs from the reviewed one.`);
        if (!hasAttr(tagAttrs, 'crossorigin')) err(file, line, `${url} needs a crossorigin attribute — the browser ignores integrity without it.`);
      }
      return;
    }
    if (!(host in UNPINNABLE)) {
      err(file, line, `${url} loads code or styles from ${host}, which is not a known package CDN and is not in the UNPINNABLE list in scripts/check-cdn-pins.mjs. ` +
        `Use a pinned package-CDN URL, or add the host there with the reason it cannot be pinned.`);
    }
  };

  for (const f of html) {
    const src = readFileSync(join(root, f), 'utf8').replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ' '));
    for (const m of src.matchAll(/<script\b([^>]*)>/gi)) { const u = attr(m[1], 'src'); if (u && /^(https?:)?\/\//i.test(u)) see(f, lineAt(src, m.index), u, 'tag', m[1]); }
    for (const m of src.matchAll(/<link\b([^>]*)>/gi)) {
      const u = attr(m[1], 'href'); const rel = (attr(m[1], 'rel') || '').toLowerCase();
      if (u && /^(https?:)?\/\//i.test(u) && /\b(stylesheet|preload|modulepreload)\b/.test(rel)) see(f, lineAt(src, m.index), u, 'tag', m[1]);
    }
    // Inline scripts in the page: module imports of a URL.
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(https?:\/\/[^'"]+)\1/g)) see(f, lineAt(src, m.index), m[2], 'import');
  }
  for (const f of js) {
    const src = readFileSync(join(root, f), 'utf8');
    const seen = new Set();
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"`])(https?:\/\/[^'"`]+)\1/g)) { seen.add(m.index + m[0].indexOf(m[2])); see(f, lineAt(src, m.index), m[2], 'import'); }
    for (const m of src.matchAll(/\.src\s*=\s*(['"`])(https?:\/\/[^'"`]+)/g)) { seen.add(m.index + m[0].indexOf(m[2])); see(f, lineAt(src, m.index), m[2], 'inject'); }
    for (const m of src.matchAll(/https?:\/\/[^\s'"`<>)\\]+/g)) if (!seen.has(m.index)) see(f, lineAt(src, m.index), m[0], 'mention');
  }
  for (const f of css) {
    const src = readFileSync(join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
    for (const m of src.matchAll(/@import\s+(?:url\(\s*)?(['"]?)((?:https?:)?\/\/[^'")\s]+)\1/gi)) see(f, lineAt(src, m.index), m[2], 'css');
    for (const m of src.matchAll(/url\(\s*(['"]?)((?:https?:)?\/\/[^'")\s]+)\1\s*\)/gi)) if (!/@import\s+url\(\s*['"]?$/i.test(src.slice(Math.max(0, m.index - 12), m.index + 4 + m[1].length))) see(f, lineAt(src, m.index), m[2], 'css');
  }
  errors.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { errors, refs };
}

async function verifyOnline(refs) {
  let bad = 0;
  for (const r of refs.filter(r => r.kind === 'tag' && r.integrity)) {
    const [algo, want] = [r.integrity.slice(0, r.integrity.indexOf('-')), r.integrity.slice(r.integrity.indexOf('-') + 1)];
    try {
      const res = await fetch(r.url, { redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const got = createHash(algo).update(Buffer.from(await res.arrayBuffer())).digest('base64');
      if (got === want && res.url === r.url) console.log(`   ✓ ${r.url}  ${algo} matches, no redirect`);
      else { bad++; console.error(`  ✗ ${r.file}:${r.line}  ${r.url}  ${res.url !== r.url ? `redirected to ${res.url}; ` : ''}${got !== want ? `integrity mismatch: file is ${algo}-${got}` : ''}`); }
    } catch (e) { bad++; console.error(`  ✗ ${r.file}:${r.line}  ${r.url}  could not be downloaded: ${e.message}`); }
  }
  return bad;
}

async function main() {
  const args = process.argv.slice(2);
  const rootArg = args.indexOf('--root');
  const root = rootArg >= 0 ? args[rootArg + 1] : join(dirname(fileURLToPath(import.meta.url)), '..');
  const { errors, refs } = checkCdnPins(root);
  const pinned = refs.filter(r => PACKAGE_CDNS.includes(hostOf(r.url)));
  const exempt = [...new Set(refs.filter(r => hostOf(r.url) in UNPINNABLE).map(r => hostOf(r.url)))].sort();
  console.log(`   ${pinned.length} package-CDN reference(s): ${[...new Set(pinned.map(r => r.url))].join(', ') || '(none)'}`);
  if (exempt.length) console.log(`   cannot be pinned (listed with reasons in this script): ${exempt.join(', ')}`);
  for (const e of errors) console.error(`  ✗ ${e.file}:${e.line}  ${e.msg}`);
  let online = 0;
  if (args.includes('--online') && !errors.length) online = await verifyOnline(refs);
  if (errors.length || online) { console.error(`\n✗ CDN pin check FAILED with ${errors.length + online} problem(s).`); return 1; }
  console.log('✓ Every CDN reference names an exact version' + (args.includes('--online') ? ' and every integrity hash matches the file served today.' : '.'));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(await main());
