// node scripts/test-map-cache.mjs — the browser map cache (js/map-cache.js). Node has no IndexedDB, which is also
// the "IndexedDB unavailable" path: everything must still work from memory + network.
import { attachMaps, _resetMapCacheForTests } from '../js/map-cache.js';
let n = 0, fail = 0;
const ok = (c, m) => { n++; if (c) console.log('  ok  ' + m); else { fail++; console.log('  FAIL ' + m); } };
const net = (db) => { const calls = []; const f = async (ids) => { calls.push([...ids]); return ids.map(id => db[id]); }; f.calls = calls; return f; };
const db = {
  a: { id: 'a', service_area_version: 'v1', service_area_polygons: { A: 1 }, service_area_variants: null },
  b: { id: 'b', service_area_version: 'v1', service_area_polygons: { B: 1 }, service_area_variants: { x: 1 } },
};
const light = (va, vb, vc = null) => [{ id: 'a', service_area_version: va }, { id: 'b', service_area_version: vb }, { id: 'c', service_area_version: vc }];

_resetMapCacheForTests();
let f = net(db);
let rows = await attachMaps(light('v1', 'v1'), f);
ok(f.calls.length === 1 && f.calls[0].join() === 'a,b', 'first load fetches the maps it has none of (not the map-less client)');
ok(rows[0].service_area_polygons.A === 1 && rows[1].service_area_variants.x === 1, 'maps attached to the rows');
ok(rows[2].service_area_polygons === null && rows[2].service_area_variants === null, 'a client with no map gets nulls');

f = net(db);
rows = await attachMaps(light('v1', 'v1'), f);
ok(f.calls.length === 0 && rows[1].service_area_polygons.B === 1, 'unchanged versions: no download, maps from cache');

db.b = { id: 'b', service_area_version: 'v2', service_area_polygons: { B: 2 }, service_area_variants: null };
f = net(db);
rows = await attachMaps(light('v1', 'v2'), f);
ok(f.calls.length === 1 && f.calls[0].join() === 'b' && rows[1].service_area_polygons.B === 2, 'a redrawn map downloads only that client');

const broken = async () => { throw new Error('network'); };
rows = await attachMaps(light('v1', 'v3'), broken);
ok(rows[1].service_area_polygons.B === 2, 'a failed refresh keeps the older cached map');

let threw = false;
try { await attachMaps([{ id: 'z', service_area_version: 'v1' }], broken); } catch { threw = true; }
ok(threw, 'no map at all + failed download fails the read (never a silent empty map)');

console.log(`\n${n - fail} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
