// ═══════════════════════════════════════════════════════════
// COLD-CALL QUEUE ORDER — the one place a call queue is put in order
// ═══════════════════════════════════════════════════════════
// Import-free so node can test it (scripts/test-cold-call-order.mjs). Both the Manager table and the rep's
// "Who to call, in this order" card get their rows from repQueue, so the two can never disagree.
//
// Rules: snowstorm clients first (the manager ends that with the row's snow button). Then, when a dragged order is
// saved, that order and nothing else: any client can sit anywhere, capped or retainer included (Lars 2026-12-04, capped
// clients used to sink to the bottom and retainers stayed above pay-per-meeting). A client not in the dragged order yet
// goes in front of it while it is a new client (first two weeks), otherwise behind it. With no dragged order, and among
// clients not in it: new clients, retainers, pinned, fewest meetings this week, name.
// A rep's own dragged order (crm_settings cold_call_order_by_rep) replaces only the dragged-order step.

const key = email => String(email || '').toLowerCase().trim();

/** The rep's own dragged order, or [] when none is saved. */
export function savedRepOrder(orderByRep, email) {
  const o = orderByRep && orderByRep[key(email)];
  return Array.isArray(o) ? o : [];
}

/** The dragged order that applies to one rep: their own if saved, with clients they were given afterwards placed
 *  behind it in the all-clients order; otherwise the all-clients order. */
export function effectiveOrder(globalOrder, repOrder) {
  const g = Array.isArray(globalOrder) ? globalOrder : [];
  if (!Array.isArray(repOrder) || !repOrder.length) return g;
  const seen = new Set(repOrder);
  return [...repOrder, ...g.filter(n => !seen.has(n))];
}

/** Sort client rows ({name, capped, newClient, snow:{active}, retainer, pinned, bookedWeek}) into call order. Returns a new array. */
export function sortClientRows(rows, order) {
  const at = new Map((order || []).map((n, i) => [n, i]));
  const manual = at.size > 0;
  const pos = r => (at.has(r.name) ? at.get(r.name) : r.newClient ? -1 : 1e6);
  return [...rows].sort((a, b) =>
    (b.snow.active - a.snow.active) || (manual ? (pos(a) - pos(b)) : 0) ||
    (!!b.newClient - !!a.newClient) || (b.retainer - a.retainer) || (b.pinned - a.pinned) ||
    (a.bookedWeek - b.bookedWeek) || a.name.localeCompare(b.name));
}

/** One rep's queue: only the clients they cover, in their order. `rows` must be every cold-calling client
 *  (the cap flags are worked out across all of them before this is called). */
export function repQueue(rows, { email, covers, order, orderByRep }) {
  return sortClientRows(rows.filter(covers), effectiveOrder(order, savedRepOrder(orderByRep, email)));
}

/** Drag `from` onto `target` (after it when `after`) within the names shown. Returns the new order. */
export function moveName(names, from, target, after) {
  const out = names.filter(n => n !== from);
  const i = out.indexOf(target);
  if (i < 0) return names.slice();
  out.splice(i + (after ? 1 : 0), 0, from);
  return out;
}

/** Pinning moves the client to the top of every saved rep order that rep still covers. Returns the same object
 *  when nothing changed. */
export function pinInRepOrders(orderByRep, name, coversFor) {
  let changed = false;
  const out = {};
  for (const [email, list] of Object.entries(orderByRep || {})) {
    if (Array.isArray(list) && list.length && list[0] !== name && coversFor(email)) {
      out[email] = [name, ...list.filter(n => n !== name)];
      changed = true;
    } else out[email] = list;
  }
  return changed ? out : orderByRep;
}

/** View-only sort of the Manager table by its "Week meetings" number. `dir` 'asc' = fewest first, 'desc' = most first,
 *  anything else = the rows as given. Ties keep the order they came in (the call order); a missing number counts as 0.
 *  Returns a new array and saves nothing. To keep it, save the names as a dragged order: sortClientRows then keeps
 *  that order as it is (only snowstorm clients still jump to the top). */
export function sortByAllMeetings(rows, totalOf, dir) {
  if (dir !== 'asc' && dir !== 'desc') return [...rows];
  const n = r => Number(totalOf(r)) || 0;
  const sign = dir === 'asc' ? 1 : -1;
  return rows.map((r, i) => ({ r, i, n: n(r) })).sort((a, b) => sign * (a.n - b.n) || (a.i - b.i)).map(x => x.r);
}

/** The header click cycle: call order → fewest first → most first → call order. */
export function nextMeetingsSort(dir) {
  return dir === 'asc' ? 'desc' : dir === 'desc' ? '' : 'asc';
}
