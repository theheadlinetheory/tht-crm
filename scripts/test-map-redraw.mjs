// node scripts/test-map-redraw.mjs: a map that was drawn again leaves no timer behind that touches the removed one.
// Leaflet throws "reading '_leaflet_pos'" when a removed map is moved.
import { registerHooks } from 'node:module';
registerHooks({ // the one outside import (the database client) becomes a stand-in
  resolve: (s, c, next) => (s.startsWith('https:') ? { url: 'data:text/javascript,' + encodeURIComponent('const p=()=>new Proxy(function(){},{get:(t,k)=>k==="then"?()=>p():p(),apply:()=>p()});export const createClient=()=>p();'), shortCircuit: true } : next(s, c)),
});
const timers = []; let errors = 0, maps = 0;
globalThis.window = globalThis; globalThis.location = { search: '', hash: '', hostname: 'localhost', pathname: '/', origin: 'http://localhost' };
globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const el = () => ({ addEventListener() {}, innerHTML: '', style: {}, classList: { add() {}, remove() {}, toggle() {} }, querySelector: () => null, querySelectorAll: () => [], appendChild() {} });
globalThis.document = { getElementById: el, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: el, body: el(), head: el() };
globalThis.addEventListener = () => {};
const layer = () => new Proxy({}, { get: (t, k, self) => (k === 'then' ? undefined : () => self) });
globalThis.L = {
  map: () => {
    maps++; let removed = false, late = 0;
    const move = () => { if (removed) { errors++; throw new TypeError("Cannot read properties of undefined (reading '_leaflet_pos')"); } late++; return m; };
    const m = new Proxy({ setView: move, invalidateSize: move, fitBounds: move, remove: () => { removed = true; }, moves: () => late }, { get: (t, k) => t[k] || (k === 'then' ? undefined : () => m) });
    return m;
  },
  tileLayer: layer, marker: layer, featureGroup: layer, divIcon: layer, icon: layer, control: layer, geoJSON: layer,
};
globalThis.L.Control = { extend: () => layer };
globalThis.L.control = () => ({ addTo() { return this; }, onAdd: null }); globalThis.L.DomUtil = { create: el }; globalThis.L.DomEvent = { disableClickPropagation() {}, disableScrollPropagation() {} };
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = globalThis.setInterval = () => 0; // nothing of the app itself may run
const { renderServiceAreaMap } = await import('../js/maps.js');
globalThis.setTimeout = (f, ms) => { timers.push(f); return timers.length; };
const opts = { lat: 40, lng: -80, clientName: '' };
renderServiceAreaMap('m', 'd1', opts);
const kept = renderServiceAreaMap('m', 'd1', opts);
const before = kept.moves(); const n = timers.length;
for (const f of timers) { try { f(); } catch { /* counted above */ } }
globalThis.setTimeout = realTimeout;
const ok = maps === 2 && n >= 6 && errors === 0 && kept.moves() > before;
console.log(ok ? 'ok  the removed map is left alone, the map on screen is still fitted' : `FAIL maps=${maps} timers=${n} errors=${errors} fitted=${kept.moves() - before}`);
process.exit(ok ? 0 : 1);
