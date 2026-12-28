/**
 * Whether a payment of a sale outside a stay has been reconciled with the bank (specs/resources/outside-booking-fiche-page.md rule 30), for the
 * badge of the visit's ledger row. A plugin lists them with `sdk.coreModule('salePaymentReconciliation')`; it never reads the bank tables itself.
 *
 *   badgesOf(payments) → Map<paymentId, { tone, label } | null>
 *
 * `payments[i]` = `{ id, source, tenders: [{ method, plannedBankDate }] }` (a `standalone_sale_payments` row, as `standaloneSale.paymentsOf` lists it). A cheque
 * with a planned bank date is a receipt of its own (specs/payments/cheque-planned-bank-date.md rule 27): covered when a line matched it; a cheque without
 * one (recorded before), cash, holiday voucher and the other methods that never reach the bank carry no badge. A card or transfer payment, and any payment-link payment, is « À rapprocher »
 * until covered, then « Rapproché »: covered when a confirmed card batch counted it (`bank_reconciliation_sale_payments`), or — a Mollie link payment —
 * when the credit that carries its immediate tranche is confirmed (the `#immediat` line of its split). Without the bank reconciliation's tables
 * (the plugin was never installed) there is nothing to wait for: no payment carries a badge. Read-only.
 */
const database = () => require('../../../database');
const salePaymentReconciliationModel = require('../models/salePaymentReconciliationModel');
const { datedChequeOf } = require('../../pricing/utils/paymentTenders');
const { bankWatchesDay } = require('./pluginLedgerTranches');

const PENDING = Object.freeze({ tone: 'pending', label: 'À rapprocher' });
const DONE = Object.freeze({ tone: 'done', label: 'Rapproché' });
const BANK_METHODS = new Set(['card', 'transfer']);

const hasTable = (db, name) => Boolean(salePaymentReconciliationModel.findSqliteMasterByTypeAndName(db, name));
const linkIdOf = (payment) => {
  const found = /^payment-link:(\d+)$/.exec(String(payment.source || ''));
  return found ? found[1] : null;
};
const reachesBankNow = (payment) => Boolean(linkIdOf(payment)) || (payment.tenders || []).some((t) => BANK_METHODS.has(t.method));
const reachesBank = (payment) => reachesBankNow(payment) || Boolean(datedChequeOf(payment));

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

function coveredCheques(db, ids) {
  if (!ids.length || !hasTable(db, 'bank_reconciliation_lines')) return new Set();
  return new Set(ids.filter((id) => salePaymentReconciliationModel.findBankReconciliationLineOfSaleCheque(db, id)));
}

function badgesOf(payments) {
  const db = database();
  // payment-row-status rule 9 — with no bank reconciliation to wait for (tables absent, plugin off or removed, Qonto disconnected, a payment before its start date) the payment is simply collected: no badge.
  if (!hasTable(db, 'bank_reconciliation_lines')) return new Map(payments.map((payment) => [payment.id, null]));
  const watched = (payment) => bankWatchesDay(payment.paidAt);
  const banked = payments.filter((payment) => reachesBank(payment) && watched(payment));
  const byBatch = coveredByBatch(db, banked.map((p) => Number(p.id)));
  const byMollie = coveredByMollie(db, banked);
  const byCheque = coveredCheques(db, banked.filter(datedChequeOf).map((p) => Number(p.id)));
  return new Map(payments.map((payment) => {
    if (!reachesBank(payment) || !watched(payment)) return [payment.id, null];
    const done = (!reachesBankNow(payment) || byBatch.has(Number(payment.id)) || byMollie.has(payment.id))
      && (!datedChequeOf(payment) || byCheque.has(Number(payment.id)));
    return [payment.id, done ? DONE : PENDING];
  }));
}

/** Whether the bank proof already holds this payment (a confirmed card batch, or its cheque matched): re-filing it would orphan the bank line (rule 30), so « Modifier » is refused. */
function isCovered(paymentId) {
  return coveredByBatch(database(), [Number(paymentId)]).size > 0 || coveredCheques(database(), [Number(paymentId)]).size > 0;
}

module.exports = { badgesOf, isCovered };
