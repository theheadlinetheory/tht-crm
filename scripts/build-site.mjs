#!/usr/bin/env node
// Builds the folder that is published: ONLY what a browser needs, with the version token stamped into it.
//
//   node scripts/build-site.mjs <out-dir> [token]
//
// Every file in git is listed once: in PUBLISH or in NOT_PUBLISHED. scripts/check-site.mjs fails on any other.
// The token is the time of the commit being published, so nobody has to bump tokens by hand and a second publish
// of the same commit gives the same site.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** [folder, file name pattern]. Folders are not searched below themselves. */
export const PUBLISH = [
  ['.', /^(index\.html|privacy\.html|terms\.html|version\.json|service_area_data\.min\.js)$/],
  ['css', /\.css$/],
  ['js', /\.js$/],
  ['data/geo', /\.json$/],
];

/** Files in git that stay out of the published folder. */
export const NOT_PUBLISHED = [
  /^(\.github|docs|scripts|supabase)\//,
  /^js\/([^/]+\.test\.mjs|package\.json)$/,
  /^(\.DS_Store|\.gitignore|CLAUDE\.md|README\.md|deploy\.sh|leadhero-api-endpoints\.md|service_area_data\.js)$/,
];

const published = file => PUBLISH.some(([dir, pattern]) =>
  posix.dirname(file) === dir && pattern.test(posix.basename(file)));

/** The files that are in neither list. */
export const unlisted = files => files.filter(f => !published(f) && !NOT_PUBLISHED.some(p => p.test(f)));

export function commitToken() {
  return execFileSync('git', ['log', '-1', '--format=%cd', '--date=format-local:%Y%m%d%H%M%S'],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TZ: 'UTC' } }).trim();
}

/** The same three shapes scripts/bump-tokens.mjs rewrites. */
export function stamp(text, token) {
  return text.replace(/(\.(?:js|css)\?v=)[0-9A-Za-z]+/g, `$1${token}`)
    .replace(/(__APP_V\s*=\s*['"])[0-9A-Za-z]+(['"])/g, `$1${token}$2`)
    .replace(/("v"\s*:\s*")[0-9A-Za-z]+(")/g, `$1${token}$2`);
}

export function buildSite(out, token = commitToken()) {
  if (!/^[0-9A-Za-z]+$/.test(token)) throw new Error(`not a token: ${token}`);
  if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty`);
  const files = [];
  for (const [dir, pattern] of PUBLISH) {
    for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      if (!e.isFile() || !pattern.test(e.name)) continue;
      const rel = dir === '.' ? e.name : `${dir}/${e.name}`;
      mkdirSync(join(out, dir), { recursive: true });
      const from = join(ROOT, rel), to = join(out, rel);
      if (dir === 'data/geo') copyFileSync(from, to);
      else writeFileSync(to, stamp(readFileSync(from, 'utf8'), token));
      files.push(rel);
    }
  }
  return files.sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [out, token] = process.argv.slice(2);
  if (!out) { console.error('usage: node scripts/build-site.mjs <out-dir> [token]'); process.exit(2); }
  const used = token || commitToken();
  console.log(`✓ ${buildSite(resolve(out), used).length} files published to ${out}, token ${used}`);
}
