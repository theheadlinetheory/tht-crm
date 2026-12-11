// ═══════════════════════════════════════════════════════════
// WEEKLY TEMPLATE — the pure text half of Weekly Updates: the default email
// template, its placeholders, the greeting rule and token substitution.
//
// Deliberately IMPORT-FREE and browser-global-free, like weekly-context.js:
// weekly-updates.js imports app.js and can never be loaded by node, so the
// logic that decides what a client reads lives here, where
// scripts/test-weekly-template.mjs can exercise it. Keep it that way.
// ═══════════════════════════════════════════════════════════

const str = v => (v == null ? '' : String(v));

export const DEFAULT_WEEKLY_UPDATE_TEMPLATE = `Hey {CLIENT_FIRST},

Quick end of week update.

This week we sent {SENT} emails, got {REPLIES} responses, and {POSITIVES} positive responses. {PPM_NOTE}

Enjoy your weekend!`;

// Pay-per-meeting clients hear that we are still booking their positives;
// retainer clients get the replies handed straight over, so for them the
// token resolves to nothing.
export const PPM_NOTE = 'Still in talks with some of them to figure out meeting times.';

export const WEEKLY_TOKENS = ['{CLIENT_FIRST}','{CLIENT_NAME}','{SENT}','{REPLIES}','{POSITIVES}','{PPM_NOTE}','{WEEK_RANGE}'];

const INTERNAL_DOMAIN = '@theheadlinetheory.com';
const splitAddrs = v => (Array.isArray(v) ? v : str(v).split(/[,;\s]+/))
  .map(e => str(e).trim().toLowerCase()).filter(e => e.includes('@'));

// "Hey Team," whenever more than one client-side person is on the email —
// whether they sit on the To line (clients.notify_email often holds several
// addresses) or on Cc. Our own @theheadlinetheory.com addresses never count:
// aidan@ is CC'd on every send. Until 2026-09-04 only the Cc list was
// checked, so a client with two To addresses and no Cc was greeted by one
// person's first name (Denair, Landry's), and a Cc that duplicated a To
// address was stripped by the sender before it could count (Dallas, Peak,
// Woody's). Addresses are de-duplicated case-insensitively before counting.
//
// override = clients.weekly_update_greeting (Settings → Clients → "Weekly
// Update Greeting"). When set it is the greeting, full stop — it beats both
// the first name and "Team". Added 2026-11-25 for Gorilla ("Max and Katlyn"):
// one shared inbox, two people, and Contact First Name could not carry both
// because pass-offs, SMS and invoices read that field too.
export function weeklyGreeting(first, toLine, ccList, override){
  const forced = str(override).trim();
  if(forced) return forced;
  const people = new Set(splitAddrs(toLine).concat(splitAddrs(ccList || [])).filter(e => !e.endsWith(INTERNAL_DOMAIN)));
  return people.size > 1 ? 'Team' : (str(first).trim() || 'there');
}

// ctx.ppm: true for pay-per-meeting (per_lead) clients → {PPM_NOTE} becomes
// the sentence; false (retainer) → blank. Trailing spaces a blank token leaves
// behind are trimmed per line so "responses. " never reaches a client.
export function applyWeeklyTemplate(tpl, ctx){
  let out = str(tpl);
  const map = {
    '{CLIENT_FIRST}': ctx.first || 'there',
    '{CLIENT_NAME}': ctx.name || '',
    '{SENT}': String(ctx.sent ?? 0),
    '{REPLIES}': String(ctx.replies ?? 0),
    '{POSITIVES}': String(ctx.positives ?? 0),
    '{PPM_NOTE}': ctx.ppm ? PPM_NOTE : '',
    '{WEEK_RANGE}': ctx.rangeLabel || ''
  };
  for(const [k,v] of Object.entries(map)) out = out.split(k).join(v);
  return out.replace(/[ \t]+$/gm, '').trim();
}


// ─── Several locations, one email (clients.weekly_update_group) ───────────
// Clients that share a Weekly Update Group (Settings → Clients) are one
// customer with several locations: Timesavers Tampa + Timesavers Orlando both
// belong to Joel. They get ONE email with the stats broken out per location,
// not one email each (Aidan, 2026-12-11).

// Location label = the client name minus the words every member starts with:
// ["Timesavers Tampa","Timesavers Orlando"] → ["Tampa","Orlando"]. Names with
// no shared lead-in, or where stripping would leave one blank, stay whole.
export function weeklyGroupLabels(names){
  const words = (names || []).map(n => str(n).trim().split(/\s+/).filter(Boolean));
  let k = 0;
  while(words.length > 1 && words.every(w => w.length > k && w[k].toLowerCase() === words[0][k].toLowerCase())) k++;
  if(words.some(w => w.length <= k)) k = 0;
  return words.map(w => w.slice(k).join(' '));
}

const STAT_TOKENS = ['{SENT}','{REPLIES}','{POSITIVES}'];

// parts = [{ label, sent, replies, positives }], one per location. Every
// template line that carries a stats token is written once per location as
// "<label>: <line>"; the pay-per-meeting sentence is said once, after them.
// A location with no sends and no replies that week is left out (a location
// that has not launched yet should not read "sent 0 emails"); if that leaves
// nobody, every location is shown. A template with no stats line falls back
// to the plain template on the combined totals.
export function applyWeeklyGroupTemplate(tpl, ctx, parts){
  const all = (parts || []).filter(Boolean);
  const live = all.filter(p => (p.sent || 0) > 0 || (p.replies || 0) > 0);
  const shown = live.length ? live : all;
  const lines = str(tpl).split('\n');
  if(!shown.length || !lines.some(l => STAT_TOKENS.some(t => l.includes(t)))) return applyWeeklyTemplate(tpl, ctx);
  const out = [];
  for(const line of lines){
    if(!STAT_TOKENS.some(t => line.includes(t))){ out.push(line); continue; }
    const hasNote = line.includes('{PPM_NOTE}');
    const bare = line.split('{PPM_NOTE}').join('');
    const blocks = shown.map(p => `${p.label}: ` + applyWeeklyTemplate(bare, { ...ctx, sent: p.sent, replies: p.replies, positives: p.positives, ppm: false }));
    if(hasNote && ctx.ppm) blocks.push(PPM_NOTE);
    out.push(blocks.join('\n\n'));
  }
  return applyWeeklyTemplate(out.join('\n'), ctx);
}

// rows = one per client, each carrying .group (clients.weekly_update_group).
// Rows whose group is shared by two or more clients in the run collapse into
// ONE row. It keeps the name, recipients and thread of the member that already
// has a weekly-update thread (so the email lands where the customer's history
// is), totals the stats, and lists each location in .parts for the body.
// A group with a single member in the run is left exactly as it was.
export function mergeWeeklyGroups(rows){
  const key = r => str(r.group).trim().toLowerCase();
  const buckets = new Map();
  for(const r of rows || []){ const k = key(r); if(k) buckets.set(k, (buckets.get(k) || []).concat(r)); }
  const done = new Set();
  const out = [];
  for(const r of rows || []){
    const k = key(r);
    const members = k ? buckets.get(k) : [r];
    if(members.length < 2){ out.push(r); continue; }
    if(done.has(k)) continue;
    done.add(k);
    const byName = members.slice().sort((a, b) => str(a.name).localeCompare(str(b.name)));
    const primary = byName.find(m => m.threadFound && m.to) || byName.find(m => m.to) || byName[0];
    const ordered = [primary].concat(byName.filter(m => m !== primary));
    const labels = weeklyGroupLabels(ordered.map(m => m.name));
    const sum = f => ordered.reduce((n, m) => n + (m[f] || 0), 0);
    const cat = f => ordered.flatMap(m => (m.ctx && m.ctx[f]) || []);
    out.push({
      ...primary,
      title: str(primary.group).trim(),
      members: ordered.map(m => m.name),
      parts: ordered.map((m, i) => ({ label: labels[i], name: m.name, sent: m.sent || 0, replies: m.replies || 0, positives: m.positives || 0 })),
      sent: sum('sent'), replies: sum('replies'), positives: sum('positives'),
      campaigns: ordered.flatMap(m => m.campaigns || []),
      ctx: primary.ctx ? {
        ...primary.ctx,
        meetings: cat('meetings'), passed: cat('passed'), work: cat('work'), swcl: cat('swcl'),
        checkins: {
          had: ordered.flatMap(m => (m.ctx && m.ctx.checkins && m.ctx.checkins.had) || []),
          upcoming: ordered.flatMap(m => (m.ctx && m.ctx.checkins && m.ctx.checkins.upcoming) || []),
        },
        unmatched: ordered.every(m => m.ctx && m.ctx.unmatched),
      } : primary.ctx,
    });
  }
  return out;
}
