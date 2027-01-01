// ═══════════════════════════════════════════════════════════
// CLIENT-RULES — what is special about one client, by the client's id
// ═══════════════════════════════════════════════════════════
// One setting, cold_call_client_rules (the key starts with cold_call_ so that SDRs may read it):
//   { client id: { onboarded_on, not_in_setter_stats, second_invoice_contact, booking_notes: [{ tag, head, rest, until }] } }
// By id, so a renamed or split client keeps its own rules. These were lists of names in the code.
import { state } from './app.js?v=20270101210601';

export const clientRules = (client) => state.savedSettings?.cold_call_client_rules?.[String(client?.id ?? '')] || {};
