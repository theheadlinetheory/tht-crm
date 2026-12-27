// node scripts/test-check-cdn-pins.mjs — the CDN pin check (scripts/check-cdn-pins.mjs) refuses floating versions,
// missing integrity hashes and unknown external script hosts, and accepts the pinned forms.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCdnPins, isPinned } from './check-cdn-pins.mjs';

const made = [];
function site(files) {
  const root = mkdtempSync(join(tmpdir(), 'check-cdn-'));
  made.push(root);
  for (const [rel, body] of Object.entries(files)) { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), body); }
  return root;
}
const errs = files => checkCdnPins(site(files)).errors.map(e => `${e.file}:${e.line} ${e.msg}`);
const SRI = 'integrity="sha384-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" crossorigin="anonymous"';

try {
  // exact versions
  for (const u of ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', 'https://unpkg.com/@turf/turf@7.5.1/turf.min.js',
    'https://esm.sh/@supabase/supabase-js@2.121.0', 'https://esm.sh/@supabase/supabase-js@2.121.0?target=es2022',
    'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.js', 'https://esm.sh/pkg@1.0.0-beta.2/x.js',
    'https://cdnjs.cloudflare.com/ajax/libs/lodash.js/4.17.21/lodash.min.js', 'https://deno.land/std@0.224.0/assert/mod.ts']) {
    assert.equal(isPinned(u), true, `${u} is pinned`);
  }
  // floating versions
  for (const u of ['https://unpkg.com/@turf/turf@7/turf.min.js', 'https://esm.sh/@supabase/supabase-js@2', 'https://esm.sh/@supabase/supabase-js',
    'https://unpkg.com/leaflet/dist/leaflet.js', 'https://unpkg.com/leaflet@1.9/dist/leaflet.js', 'https://unpkg.com/leaflet@latest/dist/leaflet.js',
    'https://esm.sh/pkg@^1.2.3', 'https://esm.sh/pkg@~1.2.3', 'https://cdn.jsdelivr.net/npm/chart.js', 'https://cdnjs.cloudflare.com/ajax/libs/lodash.js/4/lodash.min.js']) {
    assert.equal(isPinned(u), false, `${u} floats`);
  }

  // a clean page: pinned + integrity, pinned module import, the hosts that cannot be pinned
  assert.deepEqual(errs({
    'index.html': `<html><head>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" ${SRI}>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans" rel="stylesheet">
<link href="https://assets.calendly.com/assets/external/widget.css" rel="stylesheet">
<link rel="icon" href="https://example.com/favicon.ico">
</head><body>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" ${SRI}></script>
<script src="https://assets.calendly.com/assets/external/widget.js" async></script>
<!-- <script src="https://unpkg.com/old@1/x.js"></script> -->
<script src="local.js?v=1"></script></body></html>`,
    'js/a.js': `import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.121.0';\nconst api = 'https://api.example.com/v1/things';\nconst s = document.createElement('script'); s.src = 'https://maps.googleapis.com/maps/api/js?key=' + k;\nexport { createClient, api, s };`,
    'css/styles.css': `body { background: url(img/x.png); }`,
  }), []);

  // each way of getting it wrong
  const bad = errs({
    'index.html': `<html><head>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="">
</head><body>
<script src="https://unpkg.com/@turf/turf@7/turf.min.js"></script>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" integrity="sha384-AAAA"></script>
<script src="https://evil.example.net/x.js"></script>
<script type="module">import('https://esm.sh/thing@3')</script></body></html>`,
    'js/a.js': `import { x } from 'https://esm.sh/@supabase/supabase-js@2';\nconst lazy = () => import('https://cdn.jsdelivr.net/npm/chart.js');\nconst s = document.createElement('script');\ns.src = 'https://widgets.example.org/embed.js';\nconst note = 'see https://unpkg.com/some-lib/dist/x.js';\nexport { x, lazy, s, note };`,
    'css/styles.css': `@import url("https://unpkg.com/normalize.css@8/normalize.css");\n.a { background: url(https://cdn.jsdelivr.net/npm/pkg/img.png); }`,
  });
  const has = re => assert.ok(bad.some(e => re.test(e)), `expected an error matching ${re} in:\n${bad.join('\n')}`);
  has(/index\.html:2 .*leaflet\.css needs integrity/);
  has(/index\.html:4 .*turf@7\/turf\.min\.js does not name an exact version/);
  has(/index\.html:5 .*leaflet\.js needs a crossorigin attribute/);
  has(/index\.html:6 .*evil\.example\.net.*not in the UNPINNABLE list/);
  has(/index\.html:7 .*esm\.sh\/thing@3 does not name an exact version/);
  has(/js\/a\.js:1 .*supabase-js@2 does not name an exact version/);
  has(/js\/a\.js:2 .*jsdelivr\.net\/npm\/chart\.js does not name an exact version/);
  has(/js\/a\.js:4 .*widgets\.example\.org.*not in the UNPINNABLE list/);
  has(/js\/a\.js:5 .*unpkg\.com\/some-lib\/dist\/x\.js does not name an exact version/);
  has(/css\/styles\.css:1 .*normalize\.css@8/);
  has(/css\/styles\.css:2 .*jsdelivr\.net\/npm\/pkg\/img\.png/);
  assert.equal(bad.length, 11, `exactly the 11 problems above:\n${bad.join('\n')}`);

  // the repo itself is clean
  const real = checkCdnPins(join(dirname(fileURLToPath(import.meta.url)), '..'));
  assert.deepEqual(real.errors, [], 'the repo has no floating CDN reference');
  assert.ok(real.refs.some(r => r.url.startsWith('https://esm.sh/@supabase/supabase-js@')), 'and the check does see the supabase-js import');

  console.log('check-cdn-pins: all cases OK');
} finally {
  for (const d of made) rmSync(d, { recursive: true, force: true });
}
