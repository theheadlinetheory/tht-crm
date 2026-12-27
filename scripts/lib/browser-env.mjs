// Just enough browser for node to import the app's real modules: a fake page, and the database client replaced by
// one the test controls. Import this first, then load modules with app('name.js').
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

const loader = `
export async function resolve(spec, ctx, next) {
  if (/supabase-client\\.js(\\?|$)/.test(spec)) return { url: 'data:text/javascript,export const supabase = globalThis.__db;', shortCircuit: true };
  if (/\\/delegate\\.js(\\?|$)/.test(spec)) return { url: 'data:text/javascript,export const registerActions = m => Object.assign(globalThis.__actions ||= {}, m); export const initDelegation = () => {};', shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(loader));

function element(id = '') {
  const el = {
    id, value: '', textContent: '', innerHTML: '', className: '', checked: false, isConnected: true,
    style: {}, dataset: {}, children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    append(...c) { el.children.push(...c); }, appendChild(c) { el.children.push(c); if (c.id) byId.set(c.id, c); return c; },
    remove() { el.isConnected = false; }, setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    addEventListener() {}, removeEventListener() {}, focus() {}, select() {}, insertAdjacentHTML() {},
    querySelector: sel => { for (const c of el.children) { if (c.tag === sel) return c; const d = c.querySelector?.(sel); if (d) return d; } return null; }, querySelectorAll: () => [],
    closest: () => null, contains: () => false,
  };
  return el;
}
const byId = new Map();
const body = element('body');
const store = new Map();
const g = globalThis;
g.window = g;
if (!process.env.APP_LOG) console.log = console.warn = console.error = () => {}; // the app's own logging
g.document = {
  body, head: element('head'), documentElement: element('html'), hidden: false, readyState: 'loading',
  getElementById: id => byId.get(id) || null,
  createElement: tag => Object.assign(element(), { tag }),
  addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
};
g.localStorage = g.sessionStorage = undefined;
Object.defineProperty(g, 'localStorage', { configurable: true, value: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) } });
g.location = { hash: '', search: '', pathname: '/', origin: 'http://test', href: 'http://test/' };
g.history = { replaceState() {} };
g.addEventListener = () => {};
g.removeEventListener = () => {};
g.alerts = [];
g.alert = m => g.alerts.push(String(m));
g.confirm = () => true;
g.requestAnimationFrame = fn => setTimeout(fn, 0);
g.MutationObserver = class { observe() {} disconnect() {} };

/** Put an element on the fake page under an id. */
export function place(id, props = {}) { const el = Object.assign(element(id), props); byId.set(id, el); return el; }

/** The text of the "Not saved" notices on screen. */
export function notices() {
  const panel = byId.get('not-saved');
  return (panel?.children || []).filter(c => c.isConnected).map(c => c.children[0].children.map(x => x.textContent).join(' | '));
}

/**
 * The fake database. handler(query) answers every query ({table, op, values, filters}) with {data, error}, or
 * never. Inserts into client_errors are kept in db.reports.
 */
export function fakeDb(handler) {
  // Any chain of filters, awaited once.
  const builder = query => {
    const run = () => {
      if (query.table === 'client_errors') { db.reports.push(query.values); return Promise.resolve({ data: null, error: null }); }
      db.calls.push(query);
      return Promise.resolve(db.handler(query));
    };
    const chain = new Proxy({}, { get(_, k) {
      if (k === 'then') return (a, b) => run().then(a, b);
      return (...args) => {
        if (['insert', 'update', 'upsert', 'delete'].includes(k)) { query.op = k; query.values = args[0] ?? null; }
        else if (['eq', 'is', 'in'].includes(k)) query.filters.push([k, ...args]);
        return chain;
      };
    } });
    return chain;
  };
  const db = {
    handler, calls: [], reports: [],
    from(table) { return builder({ table, op: 'select', values: null, filters: [] }); },
    rpc(name, args) { return builder({ table: name, op: 'rpc', values: args, filters: [] }); },
    auth: { getSession: async () => ({ data: { session: null } }), getUser: async () => ({ data: { user: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    channel: () => { const c = { on: () => c, subscribe: () => c }; return c; },
    removeChannel() {},
  };
  g.__db = db;
  return db;
}

const token = readFileSync(new URL('../../version.json', import.meta.url), 'utf8').match(/"v"\s*:\s*"([^"]+)"/)[1];
/** A module of the app, the same instance its own imports get. */
export const app = name => import(new URL(`../../js/${name}?v=${token}`, import.meta.url));
