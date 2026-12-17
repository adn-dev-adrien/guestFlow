/**
 * What the reservations read of the payments (specs/tech/owner-read-views.md, rule 6): the links, the installments, the settlements and the
 * allocations are above the reservations, so they ask through their `payments` port, wired by `db/bootstrap.js`. Same statement text
 * as before the move, the tables of the stays read through their views.
 */

// A statement is prepared once per database handle, on its first use, then reused: a quote reads it per article. A statement that
// fails to prepare (a table the schema lacks) is not kept, so it is retried as before.
const STATEMENTS = new WeakMap();
function prepared(db, sql) {
  let byHandle = STATEMENTS.get(db);
  if (!byHandle) { byHandle = new Map(); STATEMENTS.set(db, byHandle); }
  let statement = byHandle.get(sql);
  if (!statement) { statement = db.prepare(sql); byHandle.set(sql, statement); }
  return statement;
}

function listInstallmentPaidSplitRows(db, reservationId) {
  return db.prepare('SELECT id, paid, paidSplit FROM reservation_installments WHERE reservationId = ?').all(reservationId);
}

function listPaymentLinksByCancelReasonAndReservationId(db, DATES_TAKEN, reservationId, convertedReservationId) {
  return db.prepare(`
    SELECT l.id, l.status, l.providerLinkId, l.remoteCancelPendingAt, l.lastLookAt, l.unpaidReadAt, l.paidAt,
           l.providerPaymentId, l.takenByReservationId, l.noticeJudgedAt, l.noticeClosedReason
      FROM payment_links l
     WHERE l.cancelReason = ?
       AND (l.reservationId = ? OR l.reservationId IN (SELECT id FROM read_reservations WHERE convertedReservationId = ?))
  `).all(DATES_TAKEN, reservationId, convertedReservationId);
}

function listPaymentLinksByStatusAndCancelReason(db, DATES_TAKEN) {
  return db.prepare(`
      SELECT DISTINCT COALESCE(r.convertedReservationId, r.id) AS stayId
        FROM payment_links l
        JOIN read_reservations r ON r.id = l.reservationId
       WHERE l.status = 'cancelled' AND l.cancelReason = ? AND l.noticeJudgedAt IS NULL
         AND l.remoteCancelPendingAt IS NULL AND l.lastLookAt IS NULL AND l.paidAt IS NULL AND l.providerPaymentId IS NULL
         AND (l.unpaidReadAt IS NOT NULL OR COALESCE(l.providerLinkId, '') = '' OR l.takenByReservationId IS NULL)
       ORDER BY stayId
    `).all(DATES_TAKEN);
}

function listPaymentAllocationsByDocumentRef(db, pa0) {
  return db.prepare(`SELECT paymentRef, lineRef, amountCents, kind, refundId, books, at FROM payment_allocations
    WHERE documentRef = ? ORDER BY id`).all(pa0);
}

function listPaymentAllocationsByDocumentRefAndLineRef(db, pa0) {
  return db.prepare("SELECT lineRef, SUM(amountCents) AS cents, MAX(CASE WHEN kind = 'payment' THEN at END) AS paidAt FROM payment_allocations WHERE documentRef = ? AND lineRef IS NOT NULL GROUP BY lineRef").all(pa0);
}

function listPaymentSettlementsByReservationIdAndId(db, join, id, ...ids) {
  return db.prepare(`SELECT id, targetKind, targetKey, parts FROM payment_settlements WHERE reservationId = ? AND id IN (${join})`).all(id, ...ids);
}

function findReservationInstallmentsByIdAndReservationId(db, id2, id) {
  return db.prepare('SELECT paidSplit FROM reservation_installments WHERE id = ? AND reservationId = ?').get(id2, id);
}

function listPaymentSettlementMethodsByReservationId(db, id) {
  return db.prepare('SELECT s.id, t.method FROM payment_settlements s JOIN payment_tenders t ON t.settlementId = s.id WHERE s.reservationId = ? ORDER BY t.id').all(id);
}

function listReservationInstallmentNumbersByReservationId(db, id) {
  return db.prepare('SELECT id, number FROM reservation_installments WHERE reservationId = ?').all(id);
}

function listOpenDepositLinksOfStay(db, id) {
  return db.prepare("SELECT * FROM payment_links WHERE reservationId = ? AND status = 'open' AND type IN ('deposit', 'balance', 'full') ORDER BY id").all(id);
}

function listOpenInstallmentDepositLinks(db, id) {
  return db.prepare("SELECT * FROM payment_links WHERE reservationId = ? AND status = 'open' AND type = 'installment-deposit' ORDER BY id").all(id);
}

function listVatExternalRates(db) {
  return prepared(db, 'SELECT vatClass, rate FROM vat_external_rates').all();
}

/**
 * The payments terms of the « money is recorded on this stay » predicate (`reservations/utils/stayMoney.js`): a paid installment, a paid
 * link, each written by the owner, as a SQL text on the stay row `alias`; '' when the handle lacks the table (`shape`).
 */
function paymentMoneyTerms(shape, alias) {
  return {
    installments: shape.installments ? `EXISTS (SELECT 1 FROM reservation_installments i WHERE i.reservationId = ${alias}.id AND i.paid = 1)` : '',
    links: shape.links ? `EXISTS (SELECT 1 FROM payment_links pl WHERE pl.reservationId = ${alias}.id AND (pl.status = 'paid' OR pl.paidAt IS NOT NULL))` : '',
  };
}

module.exports = {
  listInstallmentPaidSplitRows,
  listPaymentLinksByCancelReasonAndReservationId,
  listPaymentLinksByStatusAndCancelReason,
  listPaymentAllocationsByDocumentRef,
  listPaymentAllocationsByDocumentRefAndLineRef,
  listPaymentSettlementsByReservationIdAndId,
  findReservationInstallmentsByIdAndReservationId,
  listPaymentSettlementMethodsByReservationId,
  listReservationInstallmentNumbersByReservationId,
  listOpenDepositLinksOfStay,
  listOpenInstallmentDepositLinks,
  listVatExternalRates,
  paymentMoneyTerms,
};
