/**
 * What `stayPaymentsRead` reads of a stay's payments (specs/accounting/stay-invoices.md rule 2): the installments, the settlements and tenders and the paid
 * payment links are the payments domain's own tables; the stay itself is read through the reservations' view.
 */

const { notDepartureCharge } = require('../../reservations/utils/departureChargeLines');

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
    // The links paid from the guest app: `basketJson` names the order or the note they paid (`source`, `ref`).
    basketLinks: (reservationId) => db.prepare("SELECT id, paidAt, basketJson FROM payment_links WHERE status = 'paid' AND basketJson IS NOT NULL AND reservationId = ? ORDER BY paidAt, id")
      .all(Number(reservationId)).map((row) => ({ id: row.id, paidAt: row.paidAt, basket: JSON.parse(row.basketJson) })),
    tenders: (reservationId) => db.prepare(`SELECT s.id AS settlementId, s.targetKind, s.targetKey, t.method, t.amountCents, t.internal
      FROM payment_settlements s JOIN payment_tenders t ON t.settlementId = s.id WHERE s.reservationId = ? ORDER BY s.id, t.position`).all(Number(reservationId)),
    // specs/payments/cancellation-insurance.md rule 36 — the options the stay sold (lines and custom lines, in cents, with the stored split of a processor-priced insurance line): what an invoice cuts the options of a payment by.
    optionLines: (reservationId) => [
      ...db.prepare(`SELECT totalPrice AS euros, insurancePremiumCents AS premiumCents, insuranceMarginVatRate AS marginVatRate, COALESCE(collectAt, CASE WHEN COALESCE(inComplement, 0) = 1 THEN 'arrival' ELSE 'plan' END) AS collectAt FROM read_reservation_options
        WHERE reservationId = ? AND offered = 0 AND totalPrice > 0`).all(Number(reservationId)),
      ...db.prepare("SELECT amount AS euros, NULL AS premiumCents, NULL AS marginVatRate, COALESCE(collectAt, CASE WHEN COALESCE(inComplement, 0) = 1 THEN 'arrival' ELSE 'plan' END) AS collectAt FROM read_reservation_custom_options WHERE reservationId = ? AND offered = 0 AND amount > 0" + notDepartureCharge(db)).all(Number(reservationId)),
    ].map((row) => ({ totalCents: Math.round(Number(row.euros) * 100), premiumCents: row.premiumCents == null ? null : Number(row.premiumCents), marginVatRate: Number(row.marginVatRate) || 0, collectAt: row.collectAt })),
  };
}

module.exports = { create };
