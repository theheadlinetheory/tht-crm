// ═══════════════════════════════════════════════════════════
// MAP CACHE — service-area polygons kept in the browser (IndexedDB)
// ═══════════════════════════════════════════════════════════
// The polygons are 99% of the clients payload (16 MB of JSON per staff read, 5 MB per SDR) and almost never
// change. clients.service_area_version (DB trigger) changes only when a client's map does; we keep
// {version, polygons, variants} per client here and download a map only when its version moves (Tim, 2026-12-07).
// IndexedDB, not localStorage: localStorage holds ~5 MB. Any IndexedDB failure (private window, quota) just means
// the maps are fetched again; it never breaks a sync.
const DB = 'tht-crm-maps', STORE = 'maps';
let _dbp = null;
function db() {
  if (_dbp) return _dbp;
  _dbp = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no IndexedDB'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => {
      // kept-data.js removes the database when somebody else signs in; an open connection would hold that up.
      req.result.onversionchange = () => { req.result.close(); _dbp = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  }).catch(e => { _dbp = null; throw e; });
  return _dbp;
}

/** Every cached map: Map<id, {id, v, p, va}>. Empty on any failure. */
export async function readMaps() {
  try {
    const d = await db();
    return await new Promise((resolve) => {
      const out = new Map();
      const req = d.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => { for (const r of req.result || []) out.set(String(r.id), r); resolve(out); };
      req.onerror = () => resolve(out);
    });
  } catch { return new Map(); }
}

/** Save maps ([{id, v, p, va}]). Best effort. */
export async function writeMaps(rows) {
  if (!rows.length) return;
  try {
    const d = await db();
    await new Promise((resolve) => {
      const tx = d.transaction(STORE, 'readwrite');
      const st = tx.objectStore(STORE);
      for (const r of rows) st.put(r);
      tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
    });
  } catch { /* fetched again next time */ }
}

/**
 * Give each raw clients row (snake_case, read WITHOUT the map columns but WITH service_area_version) its maps:
 * from memory, then IndexedDB, then the network for the clients whose version changed. `fetchMaps(ids)` returns
 * raw rows {id, service_area_version, service_area_polygons, service_area_variants}.
 */
const _mem = new Map();
let _loaded = false;
export async function attachMaps(rows, fetchMaps) {
  if (!_loaded) { for (const [k, v] of await readMaps()) if (!_mem.has(k)) _mem.set(k, v); _loaded = true; }
  const need = rows.filter(r => r.service_area_version && _mem.get(String(r.id))?.v !== r.service_area_version).map(r => r.id);
  if (need.length) {
    let fresh = [];
    try { fresh = await fetchMaps(need); }
    catch (e) {
      // Keep an older map rather than fail the whole sync; with no map at all, the sync must fail loudly.
      if (need.some(id => !_mem.has(String(id)))) throw e;
      console.warn('Map refresh failed, keeping the cached maps:', e);
    }
    const saved = fresh.map(f => ({ id: String(f.id), v: f.service_area_version, p: f.service_area_polygons ?? null, va: f.service_area_variants ?? null }));
    for (const s of saved) _mem.set(s.id, s);
    writeMaps(saved);
  }
  for (const r of rows) {
    const m = r.service_area_version ? _mem.get(String(r.id)) : null;
    r.service_area_polygons = m ? m.p : null;
    r.service_area_variants = m ? m.va : null;
  }
  return rows;
}

/** Test hook. */
export function _resetMapCacheForTests() { _mem.clear(); _loaded = false; _dbp = null; }
