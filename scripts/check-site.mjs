#!/usr/bin/env node
// Proves the published folder is complete and holds nothing else.
//   1. Builds it, then follows every reference from the pages: scripts, styles, static and dynamic imports, CSS url(),
//      new URL(…, import.meta.url), fetch() of a file of the site. Each must be in the folder.
//   2. No document, script of this repository, test or tool is in it.
//   3. Every file in git is in PUBLISH or NOT_PUBLISHED (build-site.mjs). This one does not depend on reading the
//      code, so it also catches a file named only in text: an image in a template, a worker, a computed fetch().
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { buildSite, unlisted } from './build-site.mjs';

const TOKEN = '00000000000001';

/** Dynamic imports and file loads whose name is built at run time: what they may resolve to. */
const COMPUTED = {
  'js/county-hover.js': { base: 'data/geo/', all: true },
};

export function walk(dir, root = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(dir, e.name), root, out);
    else out.push(relative(root, join(dir, e.name)).split('\\').join('/'));
  }
  return out;
}

const local = ref => !/^([a-z][a-z0-9+.-]*:|\/\/|#|\$\{)/i.test(ref) && ref !== '' && ref !== '/';
const clean = ref => ref.split('?')[0].split('#')[0];
const stripComments = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** Every [from, path-it-needs] and every problem in the folder. */
export function references(dir) {
  const files = walk(dir), needs = [], problems = [];
  const need = (from, ref, base = posix.dirname(from)) => {
    if (!local(ref)) return;
    const p = posix.normalize(ref.startsWith('/') ? ref.slice(1) : posix.join(base, clean(ref)));
    needs.push([from, p]);
  };
  for (const f of files) {
    if (!/\.(html|js|css)$/.test(f)) continue;
    const text = readFileSync(join(dir, f), 'utf8');
    if (f.endsWith('.html')) {
      for (const [, ref] of text.matchAll(/<(?:script|img|source|iframe|video|audio)\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/g)) need(f, ref);
      for (const [, ref] of text.matchAll(/<link\b[^>]*?\shref\s*=\s*["']([^"']+)["']/g)) need(f, ref);
    }
    if (f.endsWith('.css') || f.endsWith('.html')) {
      for (const [, ref] of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) if (!ref.startsWith('%23')) need(f, ref);
      for (const [, ref] of text.matchAll(/@import\s+["']([^"']+)["']/g)) need(f, ref);
    }
    if (f.endsWith('.js') || f.endsWith('.html')) {
      const code = stripComments(text);
      for (const [, ref] of code.matchAll(/(?:^|[\s;])(?:import|export)\s[^'"();]*?from\s*["'](\.[^"']+)["']/g)) need(f, ref);
      for (const [, ref] of code.matchAll(/(?:^|[\s;])import\s*["'](\.[^"']+)["']/g)) need(f, ref);
      for (const [whole, arg] of code.matchAll(/\bimport\s*\(\s*([^)]*)\)/g)) {
        const literal = arg.trim().match(/^(["'`])((?:\.|https?:)[^"'`$]*)\1$/);
        if (literal) need(f, literal[2]);
        else if (!COMPUTED[f]) problems.push(`${f}: cannot tell what ${whole} loads; list it in COMPUTED in scripts/check-site.mjs`);
      }
      for (const [, ref] of code.matchAll(/\bfetch\(\s*["'`]([^"'`$]+)["'`]/g)) need(f, ref, '.');
      for (const [, ref] of code.matchAll(/new URL\(\s*["'`]([^"'`$]+)["'`]\s*,\s*import\.meta\.url/g)) {
        if (ref.endsWith('/')) needs.push([f, posix.join(posix.dirname(f), ref)]); else need(f, ref);
      }
    }
  }
  return { files, needs, problems };
}

export function checkSite(dir) {
  const { files, needs, problems } = references(dir);
  const have = new Set(files);
  for (const [from, p] of needs) {
    const there = p.endsWith('/') ? files.some(x => x.startsWith(p)) : have.has(p);
    if (!there) problems.push(`${from} loads ${p}, which is not published`);
  }
  for (const [from, { base, all }] of Object.entries(COMPUTED)) {
    if (!all) continue;
    const here = join(dirname(fileURLToPath(import.meta.url)), '..', base);
    for (const x of walk(here)) if (!have.has(base + x)) problems.push(`${from} may load ${base + x}, which is not published`);
  }
  for (const f of files) {
    if (/(^|\/)(docs|scripts|supabase|node_modules|\.git|\.github)\//.test(f) || /\.(md|mjs|sh|py|sql|ts)$|\.test\.|(^|\/)package(-lock)?\.json$/.test(f)) {
      problems.push(`${f} must not be published`);
    }
  }
  const version = JSON.parse(readFileSync(join(dir, 'version.json'), 'utf8')).v;
  const app = readFileSync(join(dir, 'index.html'), 'utf8').match(/__APP_V\s*=\s*['"]([^'"]+)['"]/)?.[1];
  if (version !== app) problems.push(`version.json says ${version}, index.html says ${app}: every open tab would reload`);
  for (const f of files.filter(x => /\.(html|js)$/.test(x))) {
    for (const [, t] of readFileSync(join(dir, f), 'utf8').matchAll(/\.(?:js|css)\?v=([0-9A-Za-z]+)/g)) {
      if (t !== version) { problems.push(`${f} carries the token ${t}, not ${version}`); break; }
    }
  }
  return { problems, files, needs };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = mkdtempSync(join(tmpdir(), 'site-'));
  try {
    buildSite(dir, TOKEN);
    const { problems, files, needs } = checkSite(dir);
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
    for (const f of unlisted(tracked)) {
      problems.push(`${f} is in neither PUBLISH nor NOT_PUBLISHED (scripts/build-site.mjs): say whether the site needs it`);
    }
    if (problems.length) { console.error(problems.join('\n')); console.error(`✗ ${problems.length} problem(s)`); process.exitCode = 1; }
    else {
      const bytes = files.reduce((n, f) => n + statSync(join(dir, f)).size, 0);
      console.log(`✓ ${files.length} files (${(bytes / 1e6).toFixed(1)} MB); all ${needs.length} references from the pages are in them; nothing else is published`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
