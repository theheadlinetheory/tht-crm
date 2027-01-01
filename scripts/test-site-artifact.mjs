// The publish check has to fail when it should: a file the site loads is left out, something extra is in, or a file
// in git is in neither list.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, appendFileSync, copyFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildSite, stamp } from './build-site.mjs';
import { checkSite } from './check-site.mjs';

assert.equal(stamp(`import './a.js?v=1'; window.__APP_V='1'; {"v":"1"}`, '9'), `import './a.js?v=9'; window.__APP_V='9'; {"v":"9"}`);
// Only the site's own scripts and styles carry a token: another address with ?v= is left as it is.
const video = 'https://www.youtube.com/watch?v=abc123';
assert.equal(stamp(`${video} css/a.css?v=1`, '9'), `${video} css/a.css?v=9`);

const with_ = fn => {
  const dir = mkdtempSync(join(tmpdir(), 'site-'));
  try { buildSite(dir, '42'); fn(dir); return checkSite(dir).problems; } finally { rmSync(dir, { recursive: true, force: true }); }
};
assert.deepEqual(with_(() => {}), []);
for (const [what, fn, says] of [
  ['a module', d => rmSync(join(d, 'js/api.js')), /loads js\/api\.js, which is not published/],
  ['the style sheet', d => rmSync(join(d, 'css/styles.css')), /loads css\/styles\.css/],
  ['version.json (rewritten without it)', d => writeFileSync(join(d, 'version.json'), '{"v":"1"}'), /every open tab would reload/],
  ['a map file', d => rmSync(join(d, 'data/geo/states.json')), /data\/geo\/states\.json/],
  ['a file loaded only on demand', d => appendFileSync(join(d, 'js/api.js'), "\nexport const later = () => import('./not-there.js?v=42');\n"), /js\/not-there\.js/],
  ['a computed import', d => appendFileSync(join(d, 'js/api.js'), '\nexport const load = n => import(n);\n'), /cannot tell what/],
  ['a document', d => { mkdirSync(join(d, 'docs')); writeFileSync(join(d, 'docs/a.md'), 'x'); }, /docs\/a\.md must not be published/],
  ['a test', d => writeFileSync(join(d, 'js/x.test.mjs'), 'x'), /must not be published/],
]) {
  const problems = with_(fn);
  assert.ok(problems.some(p => says.test(p)), `${what}: ${problems.join('; ') || 'passed'}`);
}

// A file the site names only in text is not seen by reading the code. It still fails, because it is in neither list.
// Each case is added to a copy of this repository and the check is run as CI runs it.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const copy = mkdtempSync(join(tmpdir(), 'repo-'));
try {
  const git = (...args) => execFileSync('git', args, { cwd: copy, encoding: 'utf8' });
  for (const f of execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean)) {
    mkdirSync(join(copy, dirname(f)), { recursive: true });
    copyFileSync(join(ROOT, f), join(copy, f));
  }
  git('init', '-q');
  git('add', '-A', '-f');
  const check = () => spawnSync(process.execPath, ['scripts/check-site.mjs'], { cwd: copy, encoding: 'utf8' });
  assert.equal(check().status, 0, check().stderr);
  const original = readFileSync(join(copy, 'js/api.js'), 'utf8');
  for (const [what, file, code] of [
    ['an image in a template', 'img/logo.png', 'export const logo = () => `<img src="img/logo.png">`;'],
    ['a style built in JavaScript', 'img/bg.png', "export const bg = el => { el.style.background = 'url(img/bg.png)'; };"],
    ['a worker', 'workers/sum.js', "export const sum = () => new Worker('workers/sum.js');"],
    ['a computed fetch', 'data/prices.json', "export const prices = name => fetch('data/' + name);"],
    ['a file opened in a window', 'files/terms.pdf', "export const terms = file => window.open(file || 'files/terms.pdf');"],
  ]) {
    mkdirSync(join(copy, dirname(file)), { recursive: true });
    writeFileSync(join(copy, file), 'x');
    writeFileSync(join(copy, 'js/api.js'), `${original}\n${code}\n`);
    git('add', '-A', '-f');
    const r = check();
    assert.ok(r.status === 1 && r.stderr.includes(`${file} is in neither`), `${what}: ${r.stderr || 'passed'}`);
    git('rm', '-q', '-f', file);
  }
} finally { rmSync(copy, { recursive: true, force: true }); }
console.log('✓ published folder: complete, nothing extra, every file listed, and the check fails when not');
