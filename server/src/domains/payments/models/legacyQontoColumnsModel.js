/**
 * The every-boot reconcile of the two Qonto column names of `payment_links` (specs/plugins/plugins-phase-3a-online-payment.md rule 6,
 * specs/hosting/self-update-and-releases.md rules 31 and 39; specs/tech/architecture-boundaries.md rule 15).
 *
 * `qontoPaymentLinkId` / `qontoPaymentId` stay beside the provider-neutral `providerLinkId` / `providerPaymentId`, and the triggers of
 * `schema.sql` keep each pair equal. A release older than the rename only knows the legacy names: a row it wrote while it ran on this
 * schema (an automatic rollback, then a roll-forward) holds the legacy name alone, and is copied across here. Writes nothing once the
 * pairs are in step.
 */
const PAIRS = [
  ['qontoPaymentLinkId', 'providerLinkId'],
  ['qontoPaymentId', 'providerPaymentId'],
];

/** @returns {number} the cells copied */
function reconcileLegacyQontoColumns(db) {
  let copied = 0;
  for (const [legacy, neutral] of PAIRS) {
    copied += db.prepare(`UPDATE payment_links SET ${legacy} = ${neutral} WHERE ${legacy} IS NULL AND ${neutral} IS NOT NULL`).run().changes;
    copied += db.prepare(`UPDATE payment_links SET ${neutral} = ${legacy} WHERE ${neutral} IS NULL AND ${legacy} IS NOT NULL`).run().changes;
  }
  return copied;
}

module.exports = { reconcileLegacyQontoColumns };
