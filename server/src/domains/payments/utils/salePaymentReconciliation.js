/**
 * Whether a payment of a sale outside a stay has been reconciled with the bank (specs/resources/outside-booking-fiche-page.md rule 30), for the
 * badge of the visit's ledger row. A plugin lists them with `sdk.coreModule('salePaymentReconciliation')`; it never reads the bank tables itself.
 *
 *   badgesOf(payments) → Map<paymentId, { tone, label } | null>
 *
 * `payments[i]` = `{ id, source, tenders: [{ method }] }` (a `standalone_sale_payments` row, as `standaloneSale.paymentsOf` lists it). Cash, cheque, holiday
 * voucher and the other methods that never reach the bank carry no badge. A card or transfer payment, and any payment-link payment, is « À rapprocher »
 * until covered, then « Rapproché »: covered when a confirmed card batch counted it (`bank_reconciliation_sale_payments`), or — a Mollie link payment —
 * when the credit that carries its immediate tranche is confirmed (the `#immediat` line of its split). Without the bank reconciliation's tables
 * (the plugin was never installed) nothing is ever covered. Read-only.
 */
const database = () => require('../../../database');
const salePaymentReconciliationModel = require('../models/salePaymentReconciliationModel');

const PENDING = Object.freeze({ tone: 'pending', label: 'À rapprocher' });
const DONE = Object.freeze({ tone: 'done', label: 'Rapproché' });
const BANK_METHODS = new Set(['card', 'transfer']);

const hasTable = (db, name) => Boolean(salePaymentReconciliationModel.findSqliteMasterByTypeAndName(db, name));
const linkIdOf = (payment) => {
  const found = /^payment-link:(\d+)$/.exec(String(payment.source || ''));
  return found ? found[1] : null;
};
const reachesBank = (payment) => Boolean(linkIdOf(payment)) || (payment.tenders || []).some((t) => BANK_METHODS.has(t.method));

function coveredByBatch(db, ids) {
  if (!ids.length || !hasTable(db, 'bank_reconciliation_sale_payments')) return new Set();
  const marks = ids.map(() => '?').join(',');
  return new Set(salePaymentReconciliationModel.listBankReconciliationSalePaymentsBySalePaymentId(db, marks, ...ids).map((r) => r.salePaymentId));
}

function coveredByMollie(db, payments) {
  const covered = new Set();
  if (!hasTable(db, 'mollie_payment_splits') || !hasTable(db, 'bank_reconciliation_lines')) return covered;
  payments.forEach((payment) => {
    const linkId = linkIdOf(payment);
    if (!linkId) return;
    const split = salePaymentReconciliationModel.findMolliePaymentSplitsBySourceTypeAndSourceKey(db, linkId);
    if (!split || !split.ledgerKey) return;
    const line = salePaymentReconciliationModel.findBankReconciliationLinesByReservationIdAndLedgerKey(db, `${split.ledgerKey}#immediat`);
    if (line) covered.add(payment.id);
  });
  return covered;
}

function badgesOf(payments) {
  const db = database();
  const banked = payments.filter(reachesBank);
  const byBatch = coveredByBatch(db, banked.map((p) => Number(p.id)));
  const byMollie = coveredByMollie(db, banked);
  return new Map(payments.map((payment) => {
    if (!reachesBank(payment)) return [payment.id, null];
    return [payment.id, byBatch.has(Number(payment.id)) || byMollie.has(payment.id) ? DONE : PENDING];
  }));
}

/** Whether a confirmed card batch counted this payment: re-filing it would orphan the bank line (rule 30), so « Modifier » is refused. */
function isCovered(paymentId) {
  return coveredByBatch(database(), [Number(paymentId)]).size > 0;
}

module.exports = { badgesOf, isCovered };
