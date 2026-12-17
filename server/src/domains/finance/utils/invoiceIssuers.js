/**
 * The invoice issuer (specs/resources/resource-booking-pricing-and-invoicing.md rules 1-2, 14, 17). A plugin declares one with
 * `ctx.invoiceIssuer`; a plugin that sells asks for it here and never requires the issuer's plugin, so neither depends
 * on the other.
 *
 * Issuer contract (every member async but `id` and `isReady`):
 *   id                                 → the issuing plugin's id
 *   isReady()                          → true when an invoice can be issued now (connected, with the scopes)
 *   issue(request)                     → { invoiceId, number, totalCents, clientId } — request: { idempotencyKey,
 *                                        client: { lastName, firstName, street, postcode, city, countryCode, clientId },
 *                                        issueDate, performanceDate, performanceEndDate?, items: [{ title, amountCents, vatRate }],
 *                                        discount: { title, amountCents, vatRate } | null, expectedTotalCents, paid }
 *   findCardBatch(date)                → { transactionId, settledAt } | null — the day's on-site card credit
 *   attach({ invoiceId, transactionId, idempotencyKey }) → { attachmentId }  (transactionId: the bank's readable id or its UUID, both accepted)
 *   cancel(invoiceId)                  → void — optional: cancels the invoice at the issuer (a stay payment undone, stay-invoices rule 10)
 *   invoiceStatus(invoiceId)           → 'paid' | 'unpaid' | 'canceled' | …
 *   invoicePdf(invoiceId)              → { bytes, fileName } | null — the issuer's own PDF, read live (never stored); null while not rendered
 *   invoiceAppUrl(invoiceId)           → Promise<string> — where the operator opens the invoice in the issuer's web app (optional, like `markPaid`)
 *   markPaid({ invoiceId, paidAt })    → { done } — optional (rule 38): « marquer payée » tried again after `issue`
 *                                        answered `markPending: true`; `done: false` when the issuer does not offer it
 *
 * `issue` answers `markPending: true` when the invoice is numbered but « marquer payée » failed: the invoice is kept.
 * Refusals are thrown as errors carrying `code`: `ISSUER_NEEDS_ADDRESS`, `ISSUER_REAUTH`, `ISSUER_AMOUNT_MISMATCH`,
 * `ISSUER_AMOUNT_UNREACHABLE`, `ISSUER_REFUSED` (a 4xx validation answer: carries the issuer's own message, never retried).
 */

const registry = require('../../settings/ports/pluginHost').registry;

function current() {
  const record = registry.all().find((r) => r.invoiceIssuer && registry.isLive(r.id));
  return record ? record.invoiceIssuer : null;
}

// Rule 2 — offered only while its plugin is live and connected.
function ready() {
  const issuer = current();
  if (!issuer) return false;
  try { return Boolean(issuer.isReady()); } catch { return false; }
}

module.exports = { current, ready };
