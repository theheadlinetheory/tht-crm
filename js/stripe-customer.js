// The "Stripe customer" field in a client's settings (admins only). Saving goes through the database function
// set_client_stripe_customer, which checks the format, refuses another client's id and records who changed it.
// No imports, so scripts/test-stripe-customer.mjs can load it.

export const STRIPE_CUSTOMER_FORMAT = /^cus_[A-Za-z0-9]{8,64}$/;

export function stripeCustomerFieldHtml(c, { esc, jsArg }) {
  const current = String(c.stripeCustomerId || '');
  return `<div style="margin-bottom:8px">
        <label style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px">Stripe customer</label>
        <div style="display:flex;gap:6px;margin-top:3px">
          <input type="text" id="stripe-customer-${esc(c.id)}" placeholder="cus_..." value="${esc(current)}" spellcheck="false" autocomplete="off"
            style="width:220px;box-sizing:border-box;padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font);background:var(--card);color:var(--text)">
          <button onclick="saveStripeCustomer(${jsArg(c.id)}, this)" style="padding:6px 12px;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--text);font-size:11px;font-weight:600;cursor:pointer;font-family:var(--font)">Save</button>
        </div>
        <div style="font-size:10px;color:var(--text-muted);margin-top:2px">Who this client's invoices go to. From Stripe &gt; Customers. Saved with its own button.</div>
      </div>`;
}

// client: the state row, updated on success. rpc: supabase.rpc. Returns true when something was stored.
export async function saveStripeCustomerId({ client, value, rpc, confirm, toast }) {
  const next = String(value || '').trim();
  const current = String(client.stripeCustomerId || '').trim();
  if (next === current) { toast('No change'); return false; }
  if (next && !STRIPE_CUSTOMER_FORMAT.test(next)) { toast('That is not a Stripe customer id. It starts with "cus_".', 'error'); return false; }
  if (current && !confirm(`${next ? 'Change' : 'Remove'} the Stripe customer of ${client.name}?\n\nInvoices already made, drafts included, stay on the old customer.`)) return false;
  const { data, error } = await rpc('set_client_stripe_customer', { p_client_id: client.id, p_customer_id: next });
  if (error || !data?.ok) { toast(`Not saved: ${error?.message || data?.error || 'no answer'}`, 'error'); return false; }
  client.stripeCustomerId = next;
  toast('Stripe customer saved', 'success');
  return true;
}
