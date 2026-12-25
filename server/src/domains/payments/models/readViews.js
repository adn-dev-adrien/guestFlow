/**
 * The views the payments domain publishes for the other domains and the plugins to read (specs/tech/owner-read-views.md): a plain
 * projection of one table each. Created at the end of `bootstrap` by `db/readViews.js`.
 *
 * `payment_links` exposes every column: the readers pass the whole row to the quote fiche, the ledger and the reconciliation
 * (`SELECT *`, `l.*`). The installments, the settlements and the tenders expose the columns their readers name.
 * `payment_allocations` and `payment_allocations_dirty` have no view: nobody outside the payments domain reads them (the
 * reservations read the allocations through their `paymentLedger` port).
 */
const views = [
  {
    name: 'read_payment_links',
    sql: `SELECT
      id, reservationId, type, providerLinkId, url, amountCents, currency, status, providerPaymentId, createdAt, paidAt,
      expiresAt, lastPolledAt, provider, remoteCancelPendingAt, cancelReason, installmentId, lastLookAt, deactivationAlertedAt,
      takenByReservationId, unpaidReadAt, noticeJudgedAt, withdrawnAt, noticeClosedReason, basketJson, origin,
      qontoPaymentLinkId, qontoPaymentId, saleRef
      FROM payment_links`,
  },
  {
    name: 'read_reservation_installments',
    sql: `SELECT
      id, reservationId, number, dueDate, amountCents, paid, paidDate, requestedAt, paidSplit
      FROM reservation_installments`,
  },
  {
    name: 'read_payment_settlements',
    sql: `SELECT
      id, reservationId, paidDate, parts
      FROM payment_settlements`,
  },
  {
    name: 'read_payment_tenders',
    sql: `SELECT
      settlementId, method, amountCents, internal, source, plannedBankDate, chequeNumber
      FROM payment_tenders`,
  },
  {
    name: 'read_vat_external_rates',
    sql: `SELECT
      vatClass, rate
      FROM vat_external_rates`,
  },
];

module.exports = { views };
