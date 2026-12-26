/**
 * What `stayPaymentsRead` reads of a stay's payments (specs/accounting/stay-invoices.md rule 2): the installments, the settlements and tenders and the paid
 * payment links are the payments domain's own tables; the stay itself is read through the reservations' view.
 */

function create(db) {
  return {
    stay: (reservationId) => db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(Number(reservationId)) || null,
    installments: (reservationId) => db.prepare(
      'SELECT id, number, amountCents, paid, paidDate, paidMethod, paidSplit FROM reservation_installments WHERE reservationId = ? ORDER BY number',
    ).all(Number(reservationId)),
    // A stay converted from a quote keeps the links paid on the quote (`convertedReservationId`).
    paidLinks: (reservationId) => db.prepare(
      `SELECT id, type, installmentId, paidAt FROM payment_links WHERE status = 'paid' AND basketJson IS NULL
        AND (reservationId = ? OR reservationId IN (SELECT id FROM read_reservations WHERE convertedReservationId = ?)) ORDER BY paidAt, id`,
    ).all(Number(reservationId), Number(reservationId)),
    tenders: (reservationId) => db.prepare(`SELECT s.id AS settlementId, s.targetKind, s.targetKey, t.method, t.amountCents, t.internal
      FROM payment_settlements s JOIN payment_tenders t ON t.settlementId = s.id WHERE s.reservationId = ? ORDER BY s.id, t.position`).all(Number(reservationId)),
    // specs/payments/cancellation-insurance.md rule 36 — the processor-priced insurance lines of the stay (their stored split) and the options the stay sold, in cents: what an invoice cuts the options of a payment by.
    insuranceLines: (reservationId) => db.prepare(`SELECT totalPrice, insurancePremiumCents, insuranceMarginVatRate FROM read_reservation_options
      WHERE reservationId = ? AND offered = 0 AND insurancePremiumCents IS NOT NULL AND totalPrice > 0`).all(Number(reservationId)),
    optionsTotalCents: (reservationId) => Math.round(Number(db.prepare(`SELECT
      COALESCE((SELECT SUM(totalPrice) FROM read_reservation_options WHERE reservationId = ? AND offered = 0), 0)
      + COALESCE((SELECT SUM(amount) FROM read_reservation_custom_options WHERE reservationId = ? AND offered = 0), 0) AS total`)
      .get(Number(reservationId), Number(reservationId)).total) * 100),
  };
}

module.exports = { create };
