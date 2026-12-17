/**
 * The id of the payment that paid a receipt (specs/accounting/accounting-receipts-connector.md rule 18, specs/accounting/accounting-sales-connector.md
 * rule 17): the Mollie payment id, else the provider payment id of a paid Qonto link, else null. One definition for the bank-credits export and
 * the sales export, so a payment carries the same id in both. Read-only: every statement is a SELECT.
 */

const { linkLedgerKey } = require('./molliePaymentSplits');

const placeholders = (ids) => ids.map(() => '?').join(',');

/**
 * @param {object} deps
 * @param {object} deps.db
 * @param {{ listInstallments: (id: number) => object[], listLinks: (id: number) => object[] }} deps.core
 */
function createPaymentIds({ db, core }) {
  /** The payment id of the stay receipt `baseKey` (`deposit`, `balance`, `installment-2`, `complement`…), or null. */
  function stayPaymentId(reservationId, baseKey) {
    const keys = baseKey === 'complement' ? ['complement', 'checkoutComplement'] : [baseKey];
    const split = db.prepare(`SELECT molliePaymentId FROM mollie_payment_splits WHERE COALESCE(reservationId, 0) = ? AND ledgerKey IN (${placeholders(keys)})
      AND molliePaymentId IS NOT NULL ORDER BY paidAt LIMIT 1`).get(Number(reservationId), ...keys);
    if (split) return String(split.molliePaymentId);
    let numbers = new Map();
    try { numbers = new Map(core.listInstallments(reservationId).map((i) => [Number(i.id), Number(i.number)])); } catch { /* no plan */ }
    let links = [];
    try { links = core.listLinks(reservationId); } catch { /* no link */ }
    const link = links.find((l) => l.status === 'paid' && l.providerPaymentId && keys.includes(linkLedgerKey(l, (id) => numbers.get(Number(id)) ?? null)));
    return link ? String(link.providerPaymentId) : null;
  }

  /** The payment id of a sale outside a stay: the one of its payment link when `linkId` is given, else the card tranche keyed `base`. */
  function salePaymentId(base, linkId) {
    if (linkId) {
      const split = db.prepare("SELECT molliePaymentId FROM mollie_payment_splits WHERE sourceType = 'link' AND sourceKey = ? AND molliePaymentId IS NOT NULL").get(String(linkId));
      if (split) return String(split.molliePaymentId);
      const link = db.prepare('SELECT providerPaymentId FROM read_payment_links WHERE id = ?').get(Number(linkId));
      return link && link.providerPaymentId ? String(link.providerPaymentId) : null;
    }
    const split = db.prepare('SELECT molliePaymentId FROM mollie_payment_splits WHERE ledgerKey = ? AND molliePaymentId IS NOT NULL ORDER BY paidAt LIMIT 1').get(base);
    return split ? String(split.molliePaymentId) : null;
  }

  return { stayPaymentId, salePaymentId };
}

module.exports = { createPaymentIds };
