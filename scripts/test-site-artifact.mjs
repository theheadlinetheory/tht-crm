// The publish check has to fail when it should: a file the site loads is left out, or something extra is in.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSite, stamp } from './build-site.mjs';
import { checkSite } from './check-site.mjs';

assert.equal(stamp(`import './a.js?v=1'; window.__APP_V='1'; {"v":"1"}`, '9'), `import './a.js?v=9'; window.__APP_V='9'; {"v":"9"}`);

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
console.log('✓ published folder: complete, nothing extra, and the check fails when either is not so');
