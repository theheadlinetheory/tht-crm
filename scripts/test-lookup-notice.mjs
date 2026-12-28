// A failed address lookup is shown to the person, not only written to the console.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

for (const [file, marker] of [['js/email.js', 'County pricing lookup failed'], ['js/maps.js', 'Geocode batch error']]) {
  const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const at = src.indexOf(marker);
  assert.ok(at > 0 && src.slice(at, at + 250).includes('showToast('), `${file}: the failure is not shown`);
  assert.match(src, /import \{[^}]*\bshowToast\b[^}]*\} from '\.\/api\.js/, `${file}: showToast is not imported`);
}
console.log('lookup notice ok');
