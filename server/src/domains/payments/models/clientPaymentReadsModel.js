/**
 * What the client delete guard reads of the payments (specs/tech/owner-read-views.md, rule 6): the links and the installments are above the
 * clients, so the clients ask through their `paymentLinks` port, wired by `db/bootstrap.js`. Same statement text as before the move.
 */

function findPaymentLinksPaid(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM payment_links WHERE reservationId IN (${marks}) AND (status = 'paid' OR paidAt IS NOT NULL)`).get(...ids);
}

function findPaidInstallments(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservation_installments WHERE reservationId IN (${marks}) AND paid = 1`).get(...ids);
}

module.exports = { findPaymentLinksPaid, findPaidInstallments };
