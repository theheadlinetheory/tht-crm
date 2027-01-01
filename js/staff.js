// ═══════════════════════════════════════════════════════════
// STAFF — who sends, who is copied, who counts as a founder: read from crm_settings (keys staff_*)
// ═══════════════════════════════════════════════════════════
// Import-free so node can test it (scripts/test-staff.mjs). The database decides who may change these; the server
// functions read the same rows. staffProblem() is the same rule as staff_setting_problem() in the database; what this
// page saves must also pass staffSaveProblem(), which is stricter for a few settings.

export const STAFF_KINDS = {
  staff_mail_sender: ['sender', 'Mailbox lead emails go out from'],
  staff_owner: ['sender', 'Mailbox for invoices, hiring and check-ins'],
  staff_lead_mail_cc: ['emails', 'Copied on every email to a client'],
  staff_invoice_cc: ['emails', 'Copied on invoices'],
  staff_call_review_readers: ['emails', 'Founders: see the call reviews'],
  staff_first_admins: ['emails', 'New accounts that start as admin'],
  staff_checkin_guest: ['email', 'Invited to every check-in call'],
  staff_checkin_hosts: ['emails', 'Calendars that can hold check-in calls'],
  staff_checkin_mailboxes: ['emails', 'Mail the check-in brief reads'],
  staff_third_call_calendars: ['emails', 'Calendars that hold third calls'],
  staff_all_campaign_reps: ['emails', 'Dialer logins that may get every campaign'],
  staff_signing_names: ['names', 'Dialer logins that sign with another name'],
  staff_slack_owner: ['slack', 'Slack: may send backup invoices and delegate'],
  staff_slack_payments: ['slack', 'Slack channel: client payments'],
  staff_slack_aimfox: ['slack', 'Slack channel: LinkedIn campaigns'],
  staff_slack_aimfox_tags: ['slacks', 'Slack: tagged there'],
  staff_slack_pipeline_dm: ['slacks', 'Slack: gets pipeline alerts'],
  staff_slack_support: ['slack', 'Slack channel: support questions'],
};

// Used only when a setting could not be read, or is not there yet. The database still decides what anyone sees.
const FALLBACK = {
  staff_mail_sender: { name: 'The Headline Theory', email: 'contact@theheadlinetheory.com' },
  staff_owner: { name: 'Aidan Hutchinson', email: 'aidan@theheadlinetheory.com' },
  staff_lead_mail_cc: ['aidan@theheadlinetheory.com', 'lars@theheadlinetheory.com'],
  staff_invoice_cc: ['lars@theheadlinetheory.com'],
  staff_call_review_readers: ['lars@theheadlinetheory.com', 'aidan@theheadlinetheory.com'],
};

const EMAIL = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[a-z]{2,}$/;
const SLACK = /^[UWCDG][A-Z0-9]{8,}$/;
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isList = (v, re) => Array.isArray(v) && v.length > 0 && v.every(x => typeof x === 'string' && re.test(x));
const small = list => list.every(x => x === x.toLowerCase());

/** What is wrong with a value, in words, or '' when it can be saved. */
export function staffProblem(key, v) {
  const kind = STAFF_KINDS[key]?.[0];
  if (kind === 'sender') return isMap(v) && /^[^"<>\r\n]+$/.test(v.name || '') && EMAIL.test(v.email || '') && v.email === v.email.toLowerCase() ? '' : 'Give a name and an email address in small letters.';
  if (kind === 'email') return typeof v === 'string' && EMAIL.test(v) && v === v.toLowerCase() ? '' : 'Give one email address in small letters.';
  if (kind === 'emails') return isList(v, EMAIL) && small(v) ? '' : 'Give at least one email address, one per line, in small letters.';
  if (kind === 'names') return isMap(v) && Object.keys(v).length && Object.entries(v).every(([k, n]) => EMAIL.test(k) && k === k.toLowerCase() && String(n).trim()) ? '' : 'Give one "address = name" per line.';
  if (kind === 'slack') return typeof v === 'string' && SLACK.test(v) ? '' : 'Give one Slack id (for example C0123456789).';
  if (kind === 'slacks') return isList(v, SLACK) ? '' : 'Give at least one Slack id, one per line.';
  return 'No such setting.';
}

// Mailboxes the server works in, and calendar or mailbox lists it reads: only the company's own addresses.
const COMPANY_ONLY = ['staff_mail_sender', 'staff_owner', 'staff_checkin_hosts', 'staff_checkin_mailboxes', 'staff_third_call_calendars'];
const COMPANY = /@theheadlinetheory\.com$/;

/** What is wrong with a value someone wants to save, or ''. A stored value is still read by staffProblem() alone, as the
 * server reads it. */
export function staffSaveProblem(key, v) {
  const problem = staffProblem(key, v);
  if (problem || !COMPANY_ONLY.includes(key)) return problem;
  const addresses = STAFF_KINDS[key][0] === 'sender' ? [v.email] : v;
  return addresses.every(a => COMPANY.test(a)) ? '' : 'Only company addresses (@theheadlinetheory.com) can be used here.';
}

// A client's extra copy addresses, in the shape the database accepts.
const ADDRESS = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[A-Za-z]{2,}$/;
const NAMED = /(^|[,;\n])\s*(?:"[^"]*"\s*|[^,;<>"@\n]*)<\s*([^<>\s]+)\s*>(?=\s*(?:[,;\n]|$))/g;

/** "Name <a@x.com>; b@y.com," becomes "a@x.com, b@y.com". problem says what is still wrong, and then nothing is saved. */
export function tidyCc(text) {
  const parts = String(text ?? '').replace(NAMED, '$1$2').split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
  const wrong = parts.find(p => !ADDRESS.test(p));
  return {
    value: parts.join(', '),
    list: parts.filter(p => ADDRESS.test(p)),
    problem: wrong ? `Not saved: "${wrong}" is not an email address. Separate addresses with commas.` : '',
  };
}

/** The stored value as the text the form shows. */
export function staffText(key, v) {
  const kind = STAFF_KINDS[key]?.[0];
  if (v == null) return '';
  if (kind === 'sender') return `${v.name || ''}\n${v.email || ''}`;
  if (kind === 'names') return Object.entries(v).map(([k, n]) => `${k} = ${n}`).join('\n');
  return Array.isArray(v) ? v.join('\n') : String(v);
}

/** The form's text as the value to store. What does not fit comes out in a shape staffProblem refuses. */
export function staffFromText(key, text) {
  const kind = STAFF_KINDS[key]?.[0];
  const lines = String(text ?? '').split('\n').map(s => s.trim()).filter(Boolean);
  if (kind === 'sender') return { name: lines[0] || '', email: lines.slice(1).join(' ') }; // a third line is refused, not dropped
  if (kind === 'names') return Object.fromEntries(lines.map(l => { const i = l.indexOf('='); return i < 0 ? [l, ''] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
  if (kind === 'emails' || kind === 'slacks') return lines.flatMap(l => l.split(/[,;\s]+/)).filter(Boolean);
  return lines.join(' ');
}

/** One setting out of the CRM settings the page has read (state.savedSettings, values already parsed). */
export function readStaff(settings, key) {
  const v = settings?.[key];
  return v !== undefined && !staffProblem(key, v) ? v : FALLBACK[key];
}

/** Who is copied on a client's email: our staff, then the client's own extra addresses, as send-email does it. */
export function leadMailCcs(settings, client) {
  const extra = tidyCc(client?.leadMailCc).list;
  return [...new Set([...readStaff(settings, 'staff_lead_mail_cc'), ...extra])];
}
