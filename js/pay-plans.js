// ═══════════════════════════════════════════════════════════
// PAY PLANS — load pay plans from the server (table setter_pay_plans), once per login, on demand.
// The database decides which rows a login gets: an SDR their own, admins and employees all of them.
// No static imports, so node can test it (scripts/test-pay-plans.mjs).
// ═══════════════════════════════════════════════════════════

const RETRY_AFTER_MS = 30000;

// numeric columns may arrive as numbers or strings; null stays null.
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export function rowToPlan(row) {
  const at = num(row.tier_at), pay = num(row.tier_pay);
  return {
    paypal: row.paypal || null,
    biweeklyBase: num(row.biweekly_base),
    startDate: row.start_date || null, // 'YYYY-MM-DD'; a partial month's base is prorated (sdr-pay.js)
    endDate: row.end_date || null,
    emailPay: num(row.email_pay),
    coldCallPay: num(row.cold_call_pay),
    tier: at != null && pay != null ? { at, pay } : undefined,
    demo: demoTerms(row),
  };
}

// Demo Tracker terms (demo-pay.js); undefined = not paid per demo.
function demoTerms(row) {
  const show = num(row.demo_show_pay), bonus = num(row.demo_close_bonus);
  if (show == null || bonus == null) return undefined;
  const from = row.demo_terms_from || null;
  return { show, bonus, from, priorShow: from ? num(row.demo_prior_show_pay) : null, priorBonus: from ? num(row.demo_prior_close_bonus) : null };
}

let status = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
let plans = new Map();
let pending = null;
let failedAt = 0;
let generation = 0; // a load that outlives its login is dropped
const resetHooks = [];

export const payPlansState = () => status;
export const planFor = (name) => plans.get(name) || null;

/** True when a screen that shows pay should start a load: never loaded, or the last failure is old enough. */
export const needsPayPlans = () => status === 'idle' || (status === 'error' && Date.now() - failedAt >= RETRY_AFTER_MS);

/** The user came back to a pay screen: let a failed load be tried again straight away. */
export function clearPayPlansError() { if (status === 'error') status = 'idle'; }

/** fn runs on every reset, for screens that keep pay data of their own. */
export function onPayPlansReset(fn) { resetHooks.push(fn); }

export function resetPayPlans() {
  generation++;
  status = 'idle';
  plans = new Map();
  pending = null;
  for (const fn of resetHooks) fn();
}

async function fetchRows() {
  const { supabase } = await import('./supabase-client.js?v=20270101180000');
  const { data, error } = await supabase.from('setter_pay_plans')
    .select('setter,paypal,biweekly_base,start_date,end_date,email_pay,cold_call_pay,tier_at,tier_pay,'
      + 'demo_show_pay,demo_close_bonus,demo_terms_from,demo_prior_show_pay,demo_prior_close_bonus');
  if (error) throw error;
  return data || [];
}

/** Never rejects: read payPlansState() afterwards. Calling it again after a failure tries again. */
export function loadPayPlans(fetch = fetchRows) {
  if (status === 'ready') return Promise.resolve();
  if (pending) return pending;
  const mine = generation;
  status = 'loading';
  pending = Promise.resolve().then(fetch).then((rows) => {
    if (mine !== generation) return;
    plans = new Map(rows.map((r) => [r.setter, rowToPlan(r)]));
    status = 'ready';
    pending = null;
  }).catch((e) => {
    if (mine !== generation) return;
    console.warn('Pay plans failed to load:', e);
    status = 'error';
    failedAt = Date.now();
    pending = null;
  });
  return pending;
}
