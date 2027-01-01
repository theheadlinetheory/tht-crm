// ═══════════════════════════════════════════════════════════
// WEEKLY UPDATES — Template-based end-of-week client emails
// Stats: fulfillment smartlead-proxy `weekly_client_stats` (Sat→today,
//   /sequence-analytics sums — the only accurate date-ranged endpoint).
// Send: fulfillment `weekly-update-send` edge fn — sends FROM
//   lars@theheadlinetheory.com via Gmail on dedicated "<Client> weekly
//   update" threads (first send starts the thread, later weeks reply into
//   it). Recipients from the CRM DB: TO = clients.weekly_update_emails
//   ("Weekly Update Emails", blank → clients.notify_email), CC = aidan@ +
//   clients.other_contacts ("Additional Contacts"). Both live on the client
//   row and are editable in Settings → Clients; the
//   CCs are ALSO editable here, on the idle checklist and on review rows.
//   Lars's signature appended. The Client Info sheet is NOT used.
// ═══════════════════════════════════════════════════════════
import { replaceSetting } from './settings-merge.js?v=20270101210000';
import { supabase } from './supabase-client.js?v=20270101210000';
import { state } from './app.js?v=20270101210000';
import { render } from './render.js?v=20270101210000';
import { showToast, sbSaveSettings, sbUpdateClient } from './api.js?v=20270101210000';
import { esc, str, svgIcon, jsArg } from './utils.js?v=20270101210000';
import { crmWeekContext, ctxCheckinLines, ctxDay, ctxSummary, ctxSection } from './weekly-context.js?v=20270101210000';
import { DEFAULT_WEEKLY_UPDATE_TEMPLATE, WEEKLY_TOKENS, PPM_NOTE, applyWeeklyTemplate, applyWeeklyGroupTemplate, mergeWeeklyGroups, weeklyGreeting } from './weekly-template.js?v=20270101210000';
import { clientKeywords, tallyStats, refreshRows } from './weekly-stats.js?v=20270101210000';
import { agoLabel } from './analysis.js?v=20270101210000';
import { readKept, writeKept, dropKept, keptDates } from './kept-data.js?v=20270101210000';

// Both live on the fulfillment-dashboard Supabase project (verify_jwt=false)
const STATS_PROXY_URL = 'https://zrmobsgcfcloufajemxj.supabase.co/functions/v1/smartlead-proxy';
const SEND_FN_URL = 'https://zrmobsgcfcloufajemxj.supabase.co/functions/v1/weekly-update-send';
const RECAP_FN_URL = 'https://zrmobsgcfcloufajemxj.supabase.co/functions/v1/client-week-recap';

// Sends the caller's Supabase session token so the edge function can prove the
// request came from a signed-in @theheadlinetheory.com user. weekly-update-send
// emails real clients from lars@, and its URL is in this public repo — without
// this header anyone could POST it arbitrary copy. The function verifies the
// token against this project's auth server before sending anything.
async function sendFn(payload){
  const { data: { session } } = await supabase.auth.getSession();
  if(!session) throw new Error('Your session expired. Reload the page and sign in again.');
  const resp = await fetch(SEND_FN_URL,{
    method:'POST',
    headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer '+session.access_token },
    body: JSON.stringify(payload) });
  const data = await resp.json().catch(()=>({ error:'weekly-update-send returned a non-JSON response ('+resp.status+')' }));
  if(!resp.ok || data.error) throw new Error(data.error || ('weekly-update-send failed ('+resp.status+')'));
  return data;
}

// The week's context for the compose screen: what we delivered, Tim's notes,
// and check-in calls. Same CRM-session auth as sendFn — the function is
// verify_jwt=false and its URL is in this public repo, so it verifies the
// caller's own CRM session before reading anything.
//
// Never throws: a failed recap must cost the context panel, not the drafts.
// Prepare takes about a minute and rebuilds every email from the template, so
// losing a whole run to a Slack outage would be a bad trade.
async function fetchRecap(range, names){
  try{
    const { data: { session } } = await supabase.auth.getSession();
    if(!session) throw new Error('Your session expired. Reload the page and sign in again.');
    const resp = await fetch(RECAP_FN_URL,{
      method:'POST',
      headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer '+session.access_token },
      body: JSON.stringify({ start: range.start, end: range.end, client_names: names }) });
    const data = await resp.json().catch(()=>({ error:'client-week-recap returned a non-JSON response ('+resp.status+')' }));
    if(!resp.ok || data.error) throw new Error(data.error || ('client-week-recap failed ('+resp.status+')'));
    return { clients: data.clients || {}, errors: data.errors || [], unmatched: data.unmatched || [] };
  }catch(e){
    return { clients:{}, errors:[], unmatched:[], failed: str(e.message) };
  }
}

function getWeekly(){
  if(!state.weekly) state.weekly = { step:'idle', rows:[], unmatched:[], statErrors:[], progress:'', tplOpen:false, tplDraft:null, rangeLabel:'', selectedClients:null, inactiveOpen:false };
  return state.weekly;
}

// ─── Idle-screen client selection (who gets drafts this run) ───
// selectedClients semantics: null/undefined = every active client is selected
// (so a newly-added client defaults in). The moment the user ticks/unticks
// anything we materialize an explicit array of client names. Names that no
// longer match a client are simply ignored downstream, so a roster change
// between sessions never breaks the run. An inactive client can also be ticked
// on — its name lands in the explicit array too. renderWeeklyUpdates()'s
// checklist AND weeklyPrepare()'s build filter BOTH resolve selection here, so
// they can never diverge.
function weeklySelectedNames(){
  const w = getWeekly();
  if(w.selectedClients==null) return new Set((state.clients||[]).filter(c=>c.status!=='inactive').map(c=>c.name));
  return new Set(w.selectedClients);
}
export function weeklyToggleClient(name){
  const w = getWeekly();
  const sel = weeklySelectedNames(); // materializes null → current active set
  if(sel.has(name)) sel.delete(name); else sel.add(name);
  w.selectedClients = [...sel];
  render();
}
export function weeklySelectAllClients(){
  getWeekly().selectedClients = null; // null = every active client (new ones default in)
  render();
}
export function weeklyClearClients(){
  getWeekly().selectedClients = []; // explicit empty = none selected
  render();
}
// Deactivate from the weekly checklist: defer to settings.js's global (confirm
// dialog + Supabase write + toast + revert-on-error), then — only if the client
// really is inactive now — drop the name from this run's explicit selection so
// a just-retired client can't linger ticked in the inactive section.
export async function weeklyDeactivateClient(clientId){
  await window.deactivateClient(clientId);
  const c = (state.clients||[]).find(x=>str(x.id)===str(clientId));
  if(!c || c.status!=='inactive') return; // confirm cancelled or write failed+reverted
  const w = getWeekly();
  if(Array.isArray(w.selectedClients)) w.selectedClients = w.selectedClients.filter(n=>n!==c.name);
  render();
}

function currentTemplate(){
  return str(state.savedSettings?.weekly_update_template) || DEFAULT_WEEKLY_UPDATE_TEMPLATE;
}

// The report week is the most recent COMPLETED Saturday → Friday week (local
// timezone). On a Friday that's the week ending today (send at EOD); any other
// day it's the week that ended last Friday.
// (Smartlead's per-day bucketing inside the range uses America/New_York,
// matching the campaign sending schedules.)
function weekRange(){
  // Report the most recent COMPLETED Saturday→Friday week. On a FRIDAY that's
  // the week ending TODAY: updates go out at EOD, after the day's sends are
  // done, so the numbers are final (weekend replies to Friday's emails land in
  // next week's count). Any other day reports the previous Sat→Fri week — the
  // current one isn't complete yet. Verified against the send cadence:
  // run Fri Jul 10 → Jul 4–Jul 10; run Sat Jul 11 → Jul 4–Jul 10.
  const now = new Date();
  const daysSinceSat = (now.getDay() + 1) % 7; // Sun=0..Sat=6 → Sat:0, Sun:1, ... Fri:6
  const curStart = new Date(now); curStart.setDate(now.getDate() - daysSinceSat); // Saturday of this week
  const start = new Date(curStart);
  if(now.getDay()!==5) start.setDate(curStart.getDate() - 7); // not Friday → previous week's Saturday
  const end = new Date(start); end.setDate(start.getDate() + 6); // that week's Friday
  const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const label = d => d.toLocaleDateString('en-US',{ month:'short', day:'numeric' });
  return { start: iso(start), end: iso(end), label: `${label(start)} – ${label(end)}` };
}

// One pull from the stats service. Smartlead's shared rate cap (800/min, self-capped at 780 in the fulfillment
// dashboard) gets bursty around the :00/:30 cache-sync crons — one automatic retry after the window clears.
// Null when the run was abandoned meanwhile.
async function pullStats(range, runClients, { stale, progress }){
  const once = async () => {
    const resp = await fetch(STATS_PROXY_URL,{ method:'POST', headers:{ 'Content-Type':'application/json' },
      // client_keywords scopes the proxy's pull to the ticked clients' campaigns
      // (+ every ACTIVE campaign + anything touched this week, so the unmatched
      // warning below still works) instead of every campaign in the account.
      body: JSON.stringify({ action:'weekly_client_stats', start_date: range.start, end_date: range.end,
        client_keywords: [...new Set(runClients.flatMap(clientKeywords))] }) });
    const payload = await resp.json().catch(()=>({ error:'Stats proxy returned a non-JSON response ('+resp.status+')' }));
    if(!resp.ok || payload.error) throw new Error(payload.error || ('Stats fetch failed ('+resp.status+')'));
    return payload;
  };
  try{ return await once(); }
  catch(e){
    if(stale()) return null;
    progress('Smartlead rate-limit collision — retrying in 20s...');
    await new Promise(r=>setTimeout(r,20000));
    if(stale()) return null;
    progress('Retrying stats pull...');
    return await once();
  }
}
const activeClients = () => (state.clients||[]).filter(c=>c.status!=='inactive');

function buildBody(row, rangeLabel){
  const tctx = { ...row, name: row.title || row.name, first: row.greetName, rangeLabel };
  return row.parts ? applyWeeklyGroupTemplate(currentTemplate(), tctx, row.parts) : applyWeeklyTemplate(currentTemplate(), tctx);
}

// Ask the stats service again for the week on screen, without losing what was typed (weekly-stats.js decides).
export async function weeklyRefreshStats(){
  const w = getWeekly();
  if(w.statsRefreshing || w.step!=='review') return;
  const names = new Set(w.rows.flatMap(r=>r.members||[r.name]));
  const runClients = (state.clients||[]).filter(c=>names.has(c.name));
  const run = w.runId;
  const stale = () => state.weekly!==w || w.runId!==run || w.step!=='review';
  w.statsRefreshing = true; render();
  try{
    const payload = await pullStats(w.range, runClients, { stale, progress: ()=>{} });
    if(!payload || stale()) return;
    if(!(payload.data||[]).length) throw new Error('the stats service answered without any campaign');
    const t = tallyStats(payload.data, runClients, activeClients());
    const r = refreshRows(w.rows, t.byClient, row=>buildBody(row, w.rangeLabel));
    w.statErrors = t.errors; w.unmatched = t.unmatched; w.statsAt = new Date().toISOString(); w.statsCached = fromCache(payload);
    saveDraftNow();
    showToast((r.changed ? `Stats refreshed: ${r.changed} client${r.changed===1?'':'s'} changed` : 'Stats refreshed: no change')
      + (r.edited ? `, ${r.edited} with your own text: check the numbers in it` : '')
      + (r.kept ? `. ${r.kept} kept the earlier numbers (some of their campaigns did not load)` : ''), r.edited||r.kept?'error':'success');
  }catch(e){ if(!stale()) showToast('Stats not refreshed, the earlier numbers stay: '+e.message,'error'); }
  finally{ w.statsRefreshing = false; render(); }
}

// The stats service says so when it answered from its own copy: the numbers can then be older than the time shown.
const fromCache = payload => !!payload.cached;
const STATS_OLD_MS = 24*3600000;
const statsOld = w => !w.statsAt || Date.now()-Date.parse(w.statsAt) > STATS_OLD_MS;
function statsAgeHtml(w){
  const at = w.statsAt ? new Date(w.statsAt) : null;
  const label = at ? `Stats fetched ${agoLabel(w.statsAt)} (${at.toLocaleString('en-US',{ weekday:'short', hour:'numeric', minute:'2-digit' })})` : 'Stats fetched at an unknown time';
  return `<div style="font-size:12px;margin-top:4px;color:${statsOld(w)?'#b45309':'var(--text-muted)'}" title="When the CRM asked for them. The stats service may answer from its own copy, and does not say how old that is.">${esc(label)}${w.statsCached?' <b style="color:#b45309">from the cache</b>':''}
    ${w.step==='review'?`<button ${btnG} ${w.statsRefreshing?'disabled':''} onclick="weeklyRefreshStats()">${w.statsRefreshing?'Refreshing…':'Refresh stats'}</button>`:''}</div>`;
}

// ─── Prepare: pull stats, match campaigns → clients, resolve recipients ───
export async function weeklyPrepare(){
  const w = getWeekly();
  // Honor the idle-screen selection — build only for the ticked clients.
  const sel = weeklySelectedNames();
  const runClients = (state.clients||[]).filter(c=>sel.has(c.name));
  if(!runClients.length){ showToast('Select at least one client','error'); return; }
  const range = weekRange();
  const runId = (w.runId||0)+1; w.runId = runId; // Back/re-prep abandons stale in-flight runs
  w.step='preparing'; w.progress='Pulling Smartlead stats for '+range.label+'... (can take ~1 min)';
  w.rows=[]; w.unmatched=[]; w.statErrors=[]; w.recapError=''; w.rangeLabel=range.label; w.range=range;
  render();
  const stale = () => state.weekly!==w || w.runId!==runId || w.step!=='preparing';
  try{
    const payload = await pullStats(range, runClients, { stale, progress: p=>{ w.progress=p; render(); } });
    if(!payload || stale()) return;
    w.statsAt = new Date().toISOString(); w.statsCached = fromCache(payload);
    const { byClient, unmatched, errors } = tallyStats(payload.data || [], runClients, activeClients());
    w.statErrors = errors; w.unmatched = unmatched;

    w.progress='Resolving recipients and pulling the week\'s context...'; render();
    const names = Object.keys(byClient);
    // Both depend only on the client list, not on the stats, so they run
    // together. fetchRecap never rejects, so Promise.all cannot lose the
    // preview to a recap failure.
    const [preview, recap] = await Promise.all([
      sendFn({ action:'preview', client_names: names }),
      fetchRecap(range, names),
    ]);
    if(stale()) return;
    w.recapError = recap.failed || '';

    const perClient = names.map((name)=>{
      const b = byClient[name]; const p = (preview.clients||{})[name] || {};
      const first = str(p.first) || str(b.client.contactFirstName).trim().split(' ')[0] || 'there';
      const ccList = p.cc || [];
      // More than one client-side person on the email — on To OR Cc — gets a
      // "Hey Team," greeting instead of one person's first name. The rule
      // (and why To counts) lives in weekly-template.js.
      const greetName = weeklyGreeting(first, p.to, ccList, b.client.weeklyUpdateGreeting);
      const multiStakeholder = greetName === 'Team';
      // Pay-per-meeting clients get the {PPM_NOTE} sentence after the stats;
      // retainers get a blank. Same per_lead/retainer split as dashboard.js.
      const ppm = str(b.client.billingModel) !== 'retainer';
      const row = {
        name, first, multiStakeholder, greetName, ppm, group: str(b.client.weeklyUpdateGroup).trim(), sent:b.sent, replies:b.replies, positives:b.positives, campaigns:b.campaigns,
        to: str(p.to), cc: ccList.join(', '), threadFound: !!p.threadFound,
        previewError: p.error ? str(p.error) : '',
        sendStatus: null, error: ''
      };
      // The CRM half is computed here, not fetched — lead_tracker and pass_offs
      // are already in state from bootstrapData(). Stored on the row so the
      // localStorage draft carries it through a reload.
      const server = (recap.clients || {})[name] || {};
      const local = crmWeekContext({
        clientName: name,
        range,
        trackerEntries: state.trackerEntries || [],
        passOffs: state.passOffs || [],
        clientNames: (state.clients || []).map(c => c.name),
      });
      row.ctx = {
        meetings: local.meetings,
        passed: local.passed,
        work: server.work || [],
        swcl: server.swcl || [],
        checkins: server.checkins || { had: [], upcoming: [] },
        errors: recap.errors || [],
        // recap.unmatched lists requested CRM names client-week-recap could not
        // resolve to a fulfillment client. On a total fetch failure (recap.failed
        // set), fetchRecap's catch path returns unmatched:[] — so nobody gets
        // wrongly flagged as unmatched just because the whole fetch died.
        unmatched: (recap.unmatched || []).includes(name)
      };
      row.ctxOpen = false;
      return row;
    });
    // Clients sharing a Weekly Update Group (several locations of one
    // customer — Timesavers Tampa + Orlando) collapse into ONE email whose
    // stats are broken out per location. Rules live in weekly-template.js.
    w.rows = mergeWeeklyGroups(perClient).map(row=>{
      row.body = row.autoBody = buildBody(row, range.label);
      row.include = row.sent>0 && !!row.to;
      return row;
    }).sort((a,b)=>b.sent-a.sent || a.name.localeCompare(b.name));

    w.step='review';
    saveDraftNow();
  }catch(e){
    if(stale()) return;
    w.step='idle';
    showToast('Weekly update prep failed: '+e.message,'error');
  }
  render();
}

// ─── Send all included rows sequentially ───
export async function weeklySendAll(){
  const w = getWeekly();
  const targets = w.rows.filter(r=>r.include && r.sendStatus!=='sent');
  if(!targets.length){ alert('No clients selected to send.'); return; }
  const preview = targets.map(r=>`• ${r.title||r.name} → ${r.to}`).join('\n');
  const old = statsOld(w) ? '\n\nThe stats in these emails were fetched '+(w.statsAt?agoLabel(w.statsAt):'at an unknown time')+'. Cancel and use "Refresh stats" for newer ones.' : '';
  if(!confirm(`Send ${targets.length} weekly update email${targets.length===1?'':'s'} now?\n\n${preview}\n\nSent from lars@theheadlinetheory.com on each client's "weekly update" thread (CC aidan@ + client stakeholders). Your signature is appended automatically.${old}`)) return;
  w.step='sending'; w.statsRefreshing=false;
  let sent=0, failed=0;
  for(const row of targets){
    row.sendStatus='sending'; render();
    try{
      const res = await sendFn({ action:'send', client_name:row.name, body_text:row.body });
      row.sendStatus='sent'; row.threadId=res.threadId; sent++;
    }catch(e){
      row.sendStatus='failed'; row.error=str(e.message); failed++;
    }
    render();
    saveDraftNow(); // persist sent/failed progress in case the tab dies mid-run
  }
  w.step='done';
  if(failed===0) clearDraft(); else saveDraftNow(); // clear only on a clean full send
  const lastRun = { range:w.rangeLabel, sentAt:new Date().toISOString(), sent, failed,
    clients: w.rows.filter(r=>r.sendStatus==='sent').map(r=>r.name) };
  try{
    await sbSaveSettings({ weekly_update_last_run: lastRun });
    state.savedSettings = { ...(state.savedSettings||{}), weekly_update_last_run: lastRun };
  }catch(e){ /* non-fatal — history only */ }
  showToast(`Weekly updates: ${sent} sent${failed?`, ${failed} failed`:''}`, failed?'error':'success');
  render();
}

// ─── Test send: fire ONE row's current (edited) body to Lars only ───
// Uses the edge fn's to_override test mode — restricted to an internal
// @theheadlinetheory.com address, a throwaway thread, no CC. The real client
// thread is never touched. Confirms the exact edited body_text transmits
// verbatim (frontend row.body → edge fn → Gmail), formatted as a client sees it.
export async function weeklyTestSend(i){
  const w = getWeekly();
  const row = w.rows[i];
  if(!row || row.testStatus==='sending') return;
  row.testStatus='sending'; render();
  try{
    await sendFn({ action:'send', client_name:row.name, body_text:row.body, to_override:'lars@theheadlinetheory.com' });
    row.testStatus='sent';
    showToast(`Test copy for ${row.title||row.name} sent to lars@theheadlinetheory.com (no client emailed)`, 'success');
  }catch(e){
    row.testStatus='failed';
    showToast('Test send failed: '+str(e.message), 'error');
  }
  render();
}

// Collapsed by default: with ~20 clients the review screen is already long, and
// most weeks there is one thing to mention that you already know. The summary
// line on the collapsed header is what decides whether opening it is worth it.
export function weeklyToggleCtx(i){
  const w = getWeekly();
  const row = w.rows[i];
  if(!row) return;
  row.ctxOpen = !row.ctxOpen;
  weeklyAutosave();
  render();
}

// ─── Draft autosave / restore (localStorage) ───
// state.weekly is in-memory only, so a reload/crash/tab-discard loses hand
// edits. We mirror the whole review state to localStorage (debounced on every
// edit) so it survives until you send. Restored from the idle screen.
const DRAFT_KEY = 'tht_weekly_draft';
let _autosaveTimer = null;
function saveDraftNow(){
  try{
    const w = state.weekly;
    if(w && Array.isArray(w.rows) && w.rows.length){
      writeKept(DRAFT_KEY, JSON.stringify(w));
    }
  }catch(e){ /* quota/serialize — non-fatal, the tab still has the live copy */ }
}
export function weeklyAutosave(){
  if(_autosaveTimer) clearTimeout(_autosaveTimer);
  _autosaveTimer = setTimeout(saveDraftNow, 800);
}
function loadDraftMeta(){
  try{
    const raw = readKept(DRAFT_KEY);
    if(!raw) return null;
    const w = JSON.parse(raw);
    if(!w || !Array.isArray(w.rows) || !w.rows.length) return null;
    return { w, ...keptDates(DRAFT_KEY) };
  }catch(e){ return null; }
}
function clearDraft(){
  clearTimeout(_autosaveTimer);
  dropKept(DRAFT_KEY);
}
export function weeklyRestoreDraft(){
  const meta = loadDraftMeta();
  if(!meta){ showToast('No saved draft found in this browser.','error'); return; }
  const w = meta.w;
  // Coerce transient states so we land cleanly on the review screen.
  if(w.step==='preparing' || w.step==='idle' || w.step==='sending') w.step='review';
  w.runId = w.runId || 0; w.statsRefreshing = false;
  for(const r of w.rows){
    if(r.sendStatus==='sending') r.sendStatus=null;
    if(r.testStatus==='sending') r.testStatus=null;
  }
  state.weekly = w;
  render();
  showToast(`Restored ${w.rows.length} saved draft${w.rows.length===1?'':'s'} — review and send when ready.`,'success');
}
export function weeklyDiscardDraft(){
  if(!confirm('Discard the saved draft? Your written edits will be permanently removed from this browser.')) return;
  clearDraft();
  render();
  showToast('Saved draft discarded.','success');
}

// ─── Additional contacts = the per-client CC list ─────────────────────────
// Stored on the client row itself (clients.other_contacts, comma-separated),
// the same field Settings → Clients → Client Contact Info edits. The sender
// always adds aidan@ on top of it.
// (Was crm_settings.weekly_update_extra_ccs, a JSON blob keyed by client NAME
// — renaming a client orphaned its CCs and nothing surfaced that. Moved onto
// the client row 2026-08-03 so there is one place to look and one to edit.)
const INTERNAL_CCS = ['aidan@theheadlinetheory.com','lars@theheadlinetheory.com'];
const ALWAYS_CC = 'aidan@theheadlinetheory.com';
const normName = s => str(s).toLowerCase().replace(/[^a-z0-9]/g,'');

// Free-typed text → the addresses we actually store. Drops our own internal
// addresses (aidan@ is always CC'd by the sender, lars@ IS the sender), dupes,
// and anyone already on the To line — `toLine` holds one address or several,
// so it is compared address-by-address, not as one joined string (comparing
// the whole string is how pdirlis@ ended up in Dallas Land Care's To AND Cc).
export function parseExtraCcs(value, toLine){
  const to = new Set(str(toLine).split(/[,;\s]+/).map(e=>e.trim().toLowerCase()).filter(Boolean));
  const seen = new Set();
  return str(value).split(/[,;\s]+/).map(e=>e.trim()).filter(e=>e.includes('@'))
    .filter(e=>{
      const x = e.toLowerCase();
      if(INTERNAL_CCS.includes(x) || to.has(x) || seen.has(x)) return false;
      seen.add(x); return true;
    });
}

function clientByName(name){
  const n = normName(name);
  return (state.clients||[]).find(c=>normName(c.name)===n);
}

// Optimistic write to clients.other_contacts, reverted if Supabase rejects it.
// state.clients is the single in-memory copy Settings autosaves from too, so
// patching it here keeps the two screens in agreement without a refetch.
async function saveExtraCcs(client, extras){
  const prev = str(client.otherContacts);
  const value = extras.join(', ');
  if(value === prev) return true; // no-op edit (e.g. blur without a change)
  client.otherContacts = value;
  try{
    await sbUpdateClient(client.id, { other_contacts: value });
    showToast(value ? `CCs saved for ${client.name}` : `CCs cleared for ${client.name}`, 'success');
    return true;
  }catch(e){
    client.otherContacts = prev;
    showToast('CC save failed: '+str(e.message),'error');
    return false;
  }
}

// Review-row editor (post-Prepare). Also refreshes the row's displayed CC line
// so it matches what the sender will actually put on the email.
export async function weeklyCcChange(i, value){
  const w = getWeekly(); const row = w.rows[i]; if(!row) return;
  const extras = parseExtraCcs(value, row.to);
  row.cc = [ALWAYS_CC].concat(extras).join(', ');
  saveDraftNow(); // keep the persisted draft's recipients in sync
  const client = clientByName(row.name);
  if(!client){ showToast(`No CRM client named "${row.name}" — CC not saved`,'error'); render(); return; }
  await saveExtraCcs(client, extras);
  render();
}

// Idle-checklist editor (pre-Prepare) — the one that matters, because the
// greeting is resolved at Prepare time: a second client-side address (To or
// Cc) switches it from "Hey <first name>," to "Hey Team,".
export async function weeklyClientCcChange(clientId, value){
  const client = (state.clients||[]).find(c=>str(c.id)===str(clientId));
  if(!client) return;
  await saveExtraCcs(client, parseExtraCcs(value, str(client.weeklyUpdateEmails).trim() || client.notifyEmail));
  render();
}

// ─── Template editing ───
// An edit belongs to the template as it was when the edit began (tplBase): a colleague's save in between is noticed.
window.weeklyEditTemplate = (text) => {
  const w = getWeekly();
  if(w.tplDraft===null) w.tplBase = state.storedSettings?.weekly_update_template ?? null;
  w.tplDraft = text;
};
export async function weeklySaveTemplate(){
  const w = getWeekly();
  const v = str(w.tplDraft===null ? currentTemplate() : w.tplDraft);
  try{
    const r = await replaceSetting(supabase, 'weekly_update_template', v, (w.tplDraft===null ? state.storedSettings?.weekly_update_template : w.tplBase) ?? null);
    state.storedSettings = { ...(state.storedSettings||{}), weekly_update_template: r.value };
    if(!r.saved){
      w.tplBase = r.value;
      state.savedSettings = { ...(state.savedSettings||{}), weekly_update_template: r.value };
      showToast('Someone else just changed the template. Yours is still in the box: compare it with theirs, then save again.','error');
      render();
      return;
    }
    state.savedSettings = { ...(state.savedSettings||{}), weekly_update_template: v };
    w.tplDraft=null; w.tplOpen=false;
    showToast('Weekly update template saved','success');
  }catch(e){ showToast('Template save failed: '+e.message,'error'); }
  render();
}

export function weeklyResetTemplate(){
  if(!confirm('Reset the weekly update template to the default?')) return;
  const w = getWeekly();
  window.weeklyEditTemplate(DEFAULT_WEEKLY_UPDATE_TEMPLATE);
  render();
}

// ─── Rendering ───
const card = 'background:var(--card);border:1px solid var(--border);border-radius:var(--radius);padding:16px 20px;margin-bottom:12px';
const btnP = 'class="btn btn-primary"';
const btnG = 'style="padding:7px 14px;border-radius:8px;border:1px solid var(--border);background:#f9fafb;color:#6b7280;font-size:12px;font-weight:600;font-family:var(--font);cursor:pointer"';

// esc() escapes &<> but not quotes, so it can't safely fill a quoted attribute
// (an address typed with a stray " would break out of value="…"). Everything
// that renders user-typed text INTO an attribute here goes through this.
const attr = s => esc(s).replace(/"/g,'&quot;').replace(/'/g,'&#39;');

function statChip(label,val,color){
  return `<span style="display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:20px;background:${color}14;color:${color};font-size:12px;font-weight:700">${val} ${esc(label)}</span>`;
}

function renderTemplateEditor(w){
  const tplVal = w.tplDraft===null ? currentTemplate() : w.tplDraft;
  return `<div style="${card}">
    <div style="display:flex;justify-content:space-between;align-items:center;cursor:pointer" onclick="state.weekly.tplOpen=!state.weekly.tplOpen;render()">
      <div style="font-size:13px;font-weight:700;color:var(--text)">${svgIcon('settings',14)} Email Template</div>
      <span style="font-size:12px;color:var(--text-muted)">${w.tplOpen?'▲ collapse':'▼ edit'}</span>
    </div>
    ${w.tplOpen?`
      <div style="margin-top:12px">
        <div style="font-size:11px;color:var(--text-muted);margin-bottom:8px">Placeholders: ${WEEKLY_TOKENS.map(t=>`<code style="background:#f3f4f6;padding:1px 5px;border-radius:4px">${esc(t)}</code>`).join(' ')} — Lars's signature is appended automatically, don't include it here.</div>
        <div style="font-size:11px;color:var(--text-muted);margin-bottom:8px"><code style="background:#f3f4f6;padding:1px 5px;border-radius:4px">{PPM_NOTE}</code> becomes “${esc(PPM_NOTE)}” for pay-per-meeting clients and nothing for retainer clients. <code style="background:#f3f4f6;padding:1px 5px;border-radius:4px">{CLIENT_FIRST}</code> becomes “Team” when more than one client address is on the email (To or CC).</div>
        <textarea rows="9" style="width:100%;border:1px solid var(--border);border-radius:8px;padding:10px;font-size:13px;font-family:var(--font);resize:vertical;box-sizing:border-box"
          oninput="weeklyEditTemplate(this.value)">${esc(tplVal)}</textarea>
        <div style="display:flex;gap:8px;margin-top:8px">
          <button ${btnP} onclick="weeklySaveTemplate()">Save Template</button>
          <button ${btnG} onclick="weeklyResetTemplate()">Reset to Default</button>
        </div>
      </div>`:''}
  </div>`;
}

// Read-only. It surfaces the week's facts; the copy stays hand-written — no
// click-to-insert, no editing here.
function renderCtxPanel(r,i,w){
  const ctx = r.ctx;
  if(!ctx){
    // Old localStorage drafts saved before this feature existed have no
    // row.ctx at all — render nothing rather than a false "unavailable".
    return w.recapError
      ? `<div style="margin-top:10px;font-size:11.5px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:7px 10px">⚠ Context unavailable — ${esc(w.recapError)}</div>`
      : '';
  }
  const summary = w.recapError ? 'unavailable' : ctxSummary(ctx);
  let body = '';
  if(r.ctxOpen){
    if(w.recapError){
      // The CRM-side numbers (meetings/passed, below) never depended on this
      // fetch, so they still render even when the recap fetch failed.
      body += `<div style="margin-top:8px;font-size:11.5px;color:#b45309">⚠ ${esc(w.recapError)} — the CRM-side numbers below are still accurate.</div>`;
    }
    if(ctx.unmatched){
      // Distinct from a quiet week: this client has no fulfillment client
      // record, so work/swcl/checkins were never even looked up (they're only
      // written for resolved ids). Meetings/passed below are CRM-side and
      // still accurate — they don't depend on the fulfillment match.
      body += `<div style="margin-top:8px;font-size:11.5px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:6px 9px">⚠ No fulfillment record matches this client, so work, notes and check-ins could not be looked up.</div>`;
    }
    if((ctx.errors||[]).length){
      // A failed source must look different from a quiet week.
      body += `<div style="margin-top:8px;font-size:11.5px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:6px 9px">⚠ These sources failed to load, so this week may be incomplete: ${esc(ctx.errors.join(' · '))}</div>`;
    }
    body += ctxSection('Meetings booked', (ctx.meetings||[]).map(m=>({
      day: ctxDay(m.date), text: m.apptTime ? `${m.leadName} — ${m.apptTime}` : m.leadName })));
    body += ctxSection('Leads passed', (ctx.passed||[]).map(p=>({
      day: ctxDay(p.date), text: p.contact ? `${p.company} — ${p.contact}` : p.company })));
    body += ctxSection('What we did', [...(ctx.work||[]), ...(ctx.swcl||[])]
      .sort((a,b)=>str(a.date).localeCompare(str(b.date)))
      .map(l=>({ day: ctxDay(l.date), text: str(l.text) })));
    // One sentence, not a labelled section — a client has either a call this
    // week or one next week, never a list of them (bi-weekly cadence).
    for(const line of ctxCheckinLines(ctx.checkins)){
      body += `<div style="margin-top:10px;font-size:12px;color:var(--text-secondary)">${esc(line)}</div>`;
    }
    if(!body) body = `<div style="margin-top:8px;font-size:12px;color:var(--text-muted)">Nothing was logged for this client between ${esc(w.rangeLabel)}.</div>`;
  }
  return `<div style="margin:8px 0 0 26px;border:1px solid var(--border);border-radius:8px;background:#fafafa;padding:7px 10px">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;cursor:pointer" onclick="weeklyToggleCtx(${i})">
      <div style="font-size:11.5px;font-weight:700;color:var(--text-secondary)">${r.ctxOpen?'▾':'▸'} Context — <span style="font-weight:600;color:var(--text-muted)">${esc(summary)}</span></div>
      <span style="font-size:11px;color:var(--text-muted);flex-shrink:0">${r.ctxOpen?'collapse':'show'}</span>
    </div>
    ${body}
  </div>`;
}

function renderRow(r,i,w){
  const sendable = !!r.to;
  const badge =
    r.sendStatus==='sent' ? `<span style="color:var(--green);font-weight:700;font-size:12px">✓ Sent</span>` :
    r.sendStatus==='sending' ? `<span style="color:var(--purple);font-weight:700;font-size:12px">Sending…</span>` :
    r.sendStatus==='failed' ? `<span style="color:var(--red);font-weight:700;font-size:12px" title="${esc(r.error)}">✗ Failed — ${esc(r.error).slice(0,80)}</span>` : '';
  return `<div style="${card};${r.include?'':'opacity:.55'}">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
      <div style="display:flex;align-items:center;gap:10px">
        <input type="checkbox" ${r.include?'checked':''} ${sendable&&w.step!=='sending'?'':'disabled'} style="width:16px;height:16px;accent-color:var(--purple);cursor:pointer"
          onchange="state.weekly.rows[${i}].include=this.checked;weeklyAutosave()">
        <div>
          <div style="font-size:14px;font-weight:700;color:var(--text)">${esc(r.title||r.name)}${r.parts?` <span style="font-weight:600;color:var(--text-muted)">(${esc(r.parts.map(p=>p.label+' '+p.sent).join(' · '))})</span>`:''} ${badge}</div>
          <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            ${sendable?`<span>To: ${esc(r.to)}</span><span>·</span><span>CC:</span><input value="${attr(r.cc)}" ${w.step==='sending'?'disabled':''} onchange="weeklyCcChange(${i},this.value)" title="Comma-separated. Saved to this client's Additional Contacts, so it applies to every future week too. aidan@ is always included; anyone already on the To line is dropped." style="font-size:11.5px;font-family:var(--font);color:var(--text-secondary);border:1px solid var(--border);border-radius:6px;padding:2px 6px;min-width:280px;flex:1;max-width:420px">`:`<span style="color:var(--red);font-weight:600">${r.previewError?esc(r.previewError):'No primary email — set it in Settings → Clients → Client Contact Info'}</span>`}
            <span>·</span><span>${r.threadFound?'↩ replies into the weekly update thread':'✉ starts the weekly update thread'}</span>
          </div>
        </div>
      </div>
      <div style="display:flex;gap:6px;align-items:center">
        ${statChip('sent',r.sent,'#2563eb')}${statChip('replies',r.replies,'#d97706')}${statChip('positive',r.positives,'#059669')}
      </div>
    </div>
    ${r.campaigns.length?`<div style="font-size:10.5px;color:var(--text-muted);margin:6px 0 0 26px">Campaigns: ${esc(r.campaigns.join(', '))}</div>`:''}
    ${r.statsNote?`<div style="margin:8px 0 0 26px;font-size:11.5px;color:#b45309">⚠ The stats changed. ${esc(r.statsNote)} Check the numbers in the text.</div>`:''}
    ${renderCtxPanel(r,i,w)}
    <textarea rows="11" data-weekly-edit="1" ${w.step==='sending'?'disabled':''} style="width:100%;margin-top:10px;${r.h?`height:${esc(r.h)};`:''}border:1px solid var(--border);border-radius:8px;padding:10px;font-size:13px;font-family:var(--font);resize:vertical;box-sizing:border-box"
      oninput="state.weekly.rows[${i}].body=this.value;weeklyAutosave()"
      onmouseup="if(this.style.height)state.weekly.rows[${i}].h=this.style.height">${esc(r.body)}</textarea>
    <div style="display:flex;justify-content:flex-end;align-items:center;gap:10px;margin-top:8px">
      ${r.testStatus==='sent'?`<span style="font-size:11px;color:var(--green);font-weight:600">✓ test sent to lars@</span>`:r.testStatus==='failed'?`<span style="font-size:11px;color:var(--red);font-weight:600">test failed — see toast</span>`:''}
      <button ${btnG} ${(w.step==='sending'||r.testStatus==='sending')?'disabled':''} onclick="weeklyTestSend(${i})" title="Sends this exact (edited) copy to lars@theheadlinetheory.com only — no client is emailed. Confirms your edits transmit verbatim.">${r.testStatus==='sending'?'Sending test…':'✉ Send test to Lars'}</button>
    </div>
  </div>`;
}

// The idle-screen checklist of clients drafts will be built for. Rendered only
// while step==='idle' (hidden during 'preparing'). Reads/writes the same
// selection weeklyPrepare() consumes via weeklySelectedNames().
function renderWeeklyClientSelect(w){
  const b64 = s => btoa(unescape(encodeURIComponent(str(s))));
  const active = (state.clients||[]).filter(c=>c.status!=='inactive').slice().sort((a,b)=>str(a.name).localeCompare(str(b.name)));
  const inactive = (state.clients||[]).filter(c=>c.status==='inactive').slice().sort((a,b)=>str(a.name).localeCompare(str(b.name)));
  const sel = weeklySelectedNames();
  const selCount = active.filter(c=>sel.has(c.name)).length;
  const clientRow = c => {
    const contact = [str(c.contactFirstName).trim(), str(c.contactLastName).trim()].filter(Boolean).join(' ');
    // Status action writes through to the master clients table (same
    // deactivateClient/restoreClient globals as Settings → Clients, incl.
    // their confirm dialogs). Buttons inside the <label> must not toggle the
    // checkbox, hence preventDefault+stopPropagation.
    const action = c.status==='inactive'
      ? `<button style="margin-left:auto;flex-shrink:0;font-size:11px;font-weight:600;color:#059669;background:none;border:none;cursor:pointer;padding:2px 4px" title="Set back to active in the master clients table"
          onclick="event.preventDefault();event.stopPropagation();restoreClient(${jsArg(str(c.id))})">Restore</button>`
      : `<button style="margin-left:auto;flex-shrink:0;font-size:11px;font-weight:600;color:var(--text-muted);background:none;border:none;cursor:pointer;padding:2px 4px" title="Mark inactive in the master clients table — drops out of weekly updates from now on (restorable below or in Settings → Clients)"
          onclick="event.preventDefault();event.stopPropagation();weeklyDeactivateClient(${jsArg(str(c.id))})">Make inactive</button>`;
    // The CC input sits OUTSIDE the <label> — a text input nested inside it
    // inherits the label's click target and fights the checkbox.
    const ccVal = str(c.otherContacts);
    return `<div style="border-top:1px solid var(--border)">
      <label style="display:flex;align-items:center;gap:9px;padding:7px 2px 3px;cursor:pointer">
        <input type="checkbox" ${sel.has(c.name)?'checked':''} style="width:15px;height:15px;accent-color:var(--purple);cursor:pointer"
          onchange="weeklyToggleClient(atob('${b64(c.name)}'))">
        <span style="font-size:13.5px;font-weight:600;color:var(--text)">${esc(c.name)}</span>
        ${contact?`<span style="font-size:11.5px;color:var(--text-muted)">· ${esc(contact)}</span>`:''}
        ${action}
      </label>
      <div style="display:flex;align-items:center;gap:6px;padding:0 2px 8px 24px">
        <span style="font-size:11px;color:var(--text-muted);flex-shrink:0">CC:</span>
        <span style="font-size:11px;color:var(--text-secondary)" title="Edit on the client card">${esc(ccVal) || '—'}</span>
      </div>
    </div>`;
  };
  let html = `<div style="${card}">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <div>
        <div style="font-size:13px;font-weight:700;color:var(--text)">Drafts will be made for these clients</div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:2px"><strong>${selCount}</strong> of ${active.length} client${active.length===1?'':'s'} selected</div>
      </div>
      <div style="display:flex;gap:8px">
        <button ${btnG} onclick="weeklySelectAllClients()">Select all</button>
        <button ${btnG} onclick="weeklyClearClients()">Clear all</button>
      </div>
    </div>
    <div style="margin-top:6px">
      ${active.length?active.map(clientRow).join(''):`<div style="font-size:12px;color:var(--text-muted);padding:8px 2px">No active clients found.</div>`}
    </div>`;
  if(inactive.length){
    const inactiveOn = inactive.filter(c=>sel.has(c.name)).length;
    html += `<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
      <div style="display:flex;justify-content:space-between;align-items:center;cursor:pointer" onclick="state.weekly.inactiveOpen=!state.weekly.inactiveOpen;render()">
        <div style="font-size:12px;font-weight:700;color:var(--text-muted)">Other clients (inactive) — ${inactive.length}${inactiveOn?` · ${inactiveOn} included`:''}</div>
        <span style="font-size:12px;color:var(--text-muted)">${w.inactiveOpen?'▲ collapse':'▼ show'}</span>
      </div>
      ${w.inactiveOpen?`<div style="margin-top:4px">
        <div style="font-size:11px;color:var(--text-muted);padding:4px 2px">Tick one to include it in this run even though it's inactive.</div>
        ${inactive.map(clientRow).join('')}
      </div>`:''}
    </div>`;
  }
  html += `</div>`;
  return html;
}

export function renderWeeklyUpdates(){
  const w = getWeekly();
  const range = weekRange();
  let html = `<div style="max-width:860px;margin:0 auto;padding:8px 20px 60px">`;

  if(w.step==='idle' || w.step==='preparing'){
    const lastRun = state.savedSettings?.weekly_update_last_run;
    html += `<div style="${card}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div>
          <div style="font-size:16px;font-weight:800;color:var(--text)">Weekly Client Updates</div>
          <div style="font-size:12.5px;color:var(--text-muted);margin-top:4px">
            Pulls last week's Smartlead stats (<strong>${esc(range.label)}</strong>, the most recent completed Saturday→Friday week) for every active client,
            fills the template, and lets you review + customize each email before sending them all at once.<br>
            Sent from lars@theheadlinetheory.com on each client's "weekly update" thread. Recipients come from the client's
            profile — TO = Weekly Update Emails, CC = aidan@ + Additional Contacts. Add a CC on any client below and it sticks for every future week.
          </div>
          ${lastRun?`<div style="font-size:11.5px;color:var(--text-muted);margin-top:6px">Last run: ${esc(str(lastRun.range))} — ${lastRun.sent||0} sent${lastRun.failed?`, ${lastRun.failed} failed`:''} (${esc(str(lastRun.sentAt).slice(0,10))})</div>`:''}
        </div>
        <button ${btnP} ${w.step==='preparing'?'disabled':''} onclick="weeklyPrepare()">${svgIcon('send',14,'#fff')} ${w.step==='preparing'?'Preparing…':'Prepare Updates'}</button>
      </div>
      ${w.step==='preparing'?`<div style="margin-top:12px;font-size:12.5px;color:var(--purple);font-weight:600">${esc(w.progress)}</div>`:''}
    </div>`;
    if(w.step==='idle'){
      const draft = loadDraftMeta();
      if(draft){
        const n = draft.w.rows.length;
        const when = draft.at ? new Date(draft.at).toLocaleString('en-US',{ weekday:'short', hour:'numeric', minute:'2-digit' }) : 'earlier';
        html += `<div style="${card};border-color:var(--purple)">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
            <div>
              <div style="font-size:13.5px;font-weight:800;color:var(--purple)">💾 Saved draft found — ${n} client${n===1?'':'s'}</div>
              <div style="font-size:12px;color:var(--text-muted);margin-top:3px">Your edited copy from ${esc(when)}. Restore it instead of re-prepping — Prepare rebuilds every email from the template and discards edits. Only you see it in this browser, until ${esc(new Date(draft.until).toLocaleDateString('en-US',{ month:'short', day:'numeric' }))}.</div>
            </div>
            <div style="display:flex;gap:8px">
              <button ${btnP} onclick="weeklyRestoreDraft()">Restore saved drafts</button>
              <button ${btnG} onclick="weeklyDiscardDraft()">Discard</button>
            </div>
          </div>
        </div>`;
      }
      html += renderWeeklyClientSelect(w);
    }
    html += renderTemplateEditor(w);
  } else {
    const included = w.rows.filter(r=>r.include).length;
    const sentCount = w.rows.filter(r=>r.sendStatus==='sent').length;
    const failedCount = w.rows.filter(r=>r.sendStatus==='failed').length;
    const withSends = w.rows.filter(r=>r.sent>0);
    const zeroSend = w.rows.filter(r=>r.sent===0);
    html += `<div style="${card};position:sticky;top:8px;z-index:50;box-shadow:0 4px 14px rgba(0,0,0,.06)">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div>
          <div style="font-size:15px;font-weight:800;color:var(--text)">Week ${esc(w.rangeLabel)} — ${withSends.length} client${withSends.length===1?'':'s'} with sends, ${zeroSend.length} skipped (0 sends)</div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:2px">
            ${w.step==='done'?`Done: ${sentCount} sent${failedCount?`, ${failedCount} failed`:''}.`:`${included} selected to send.`}
          </div>
          ${statsAgeHtml(w)}
        </div>
        <div style="display:flex;gap:8px">
          <button ${btnG} ${w.step==='sending'?'disabled':''} onclick="state.weekly.step='idle';render()">← Back</button>
          ${w.step!=='done'?`<button ${btnP} ${w.step==='sending'?'disabled':''} onclick="weeklySendAll()">${svgIcon('send',14,'#fff')} ${w.step==='sending'?'Sending…':`Send All (${included})`}</button>`:(failedCount?`<button ${btnP} onclick="weeklySendAll()">${svgIcon('send',14,'#fff')} Retry Failed (${failedCount})</button>`:'')}
        </div>
      </div>
      ${w.statErrors.length?`<div style="margin-top:8px;font-size:11.5px;color:var(--red)">Stats errors: ${esc(w.statErrors.join(' · '))}</div>`:''}
    </div>`;
    // Below the sticky bar, not inside it: the list can run to a dozen lines
    // and would cover the drafts all the way down the page.
    if(w.unmatched.length) html += `<div style="margin:0 0 12px;font-size:11.5px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:8px 10px"><strong>Unmatched campaigns with sends</strong> (no active client's keywords match — add keywords in Settings → Clients): ${esc(w.unmatched.join(' · '))}</div>`;
    html += withSends.map(r=>renderRow(r,w.rows.indexOf(r),w)).join('');
    if(zeroSend.length){
      html += `<div style="margin:18px 0 8px;font-size:12px;font-weight:700;color:var(--text-muted)">Skipped — 0 sends that week (tick to include anyway)</div>`;
      html += zeroSend.map(r=>renderRow(r,w.rows.indexOf(r),w)).join('');
    }
  }

  html += `</div>`;
  return html;
}

// Inline-onclick handlers (app-wide convention)
window.weeklyPrepare = weeklyPrepare;
window.weeklySendAll = weeklySendAll;
window.weeklyRefreshStats = weeklyRefreshStats;
window.weeklyTestSend = weeklyTestSend;
window.weeklyToggleCtx = weeklyToggleCtx;
window.weeklyAutosave = weeklyAutosave;
window.weeklyRestoreDraft = weeklyRestoreDraft;
window.weeklyDiscardDraft = weeklyDiscardDraft;
window.weeklySaveTemplate = weeklySaveTemplate;
window.weeklyResetTemplate = weeklyResetTemplate;
window.weeklyCcChange = weeklyCcChange;
window.weeklyClientCcChange = weeklyClientCcChange;
window.weeklyToggleClient = weeklyToggleClient;
window.weeklyDeactivateClient = weeklyDeactivateClient;
window.weeklySelectAllClients = weeklySelectAllClients;
window.weeklyClearClients = weeklyClearClients;
