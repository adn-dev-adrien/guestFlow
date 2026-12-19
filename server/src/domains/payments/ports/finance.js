/**
 * Finance — what the payments call of the finance domain (above them): the refunds, the refund obligations, the ledger of payment links, the prepaid money and the receipts.
 *
 *   listRefundsByReservation(reservationId)
 *       `finance/models/refundsModel.js`
 *   overpaymentRefundedTtcIn(db, reservationId)
 *       `finance/models/refundsModel.js`, on the given database
 *   overpaymentContext(db, reservationId)
 *       `finance/models/refundInputModel.js`
 *   refundObligationsReady() / trimLoweredObligations(reservationId, cents)
 *       `finance/models/refundObligationsModel.js`
 *   refundObligationsReadyIn(db) / refundObligationForLinkIn(db, linkId, origin) / openRefundObligationIn(db, entry) / openThenSettleRefundObligationIn(db, entry, by)
 *       `finance/models/refundObligationsModel.js`, on the given database
 *   linkAmountCents, acompteIsLinkMoney, bookPaidAfterAmountChange, inspectStaleLinks
 *       `finance/utils/ledgerLinks.js`
 *   heldPrepaidCents, reclaimPrepaid, prepaidReductionCents, reducePrepaidComponents
 *       `finance/utils/prepaidSources.js`
 *   settlePrepaidAtConversion, confirmPrepaidWithoutLink
 *       `finance/utils/prepaidReceipts.js` (the quote model it converts through is supplied by the composition root)
 *   freezeReceiptLineSplits(db, stay, days)
 *       `finance/utils/receiptLineSplits.js`
 *   salesOfDocument
 *       `finance/utils/accounting/standaloneDocuments.js`
 * `db/bootstrap.js` (a composition root) wires it, lazily: nothing of the domain above is loaded until a function is called, and an
 * unwired port throws `PAYMENTS_FINANCE_PORT_UNWIRED`. Each function is a thin delegation with the arguments and the return value of the function it names;
 * a model a function needs is supplied by the composition root, never by the caller.
 * The reads of the refund tables the payments make (specs/tech/owner-read-views.md, rule 6), all in `finance/models/paymentFinanceReadsModel.js`:
 *   findRefundObligationsByReservationIdAndOrigin, listReservationRefundsByReservationIdAndMethod, listReservationRefundLinesByRefundId
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('PAYMENTS_FINANCE_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  listRefundsByReservation: (...args) => wired().listRefundsByReservation(...args),
  overpaymentRefundedTtcIn: (...args) => wired().overpaymentRefundedTtcIn(...args),
  overpaymentContext: (...args) => wired().overpaymentContext(...args),
  refundObligationsReady: (...args) => wired().refundObligationsReady(...args),
  trimLoweredObligations: (...args) => wired().trimLoweredObligations(...args),
  refundObligationsReadyIn: (...args) => wired().refundObligationsReadyIn(...args),
  refundObligationForLinkIn: (...args) => wired().refundObligationForLinkIn(...args),
  openRefundObligationIn: (...args) => wired().openRefundObligationIn(...args),
  openThenSettleRefundObligationIn: (...args) => wired().openThenSettleRefundObligationIn(...args),
  linkAmountCents: (...args) => wired().linkAmountCents(...args),
  acompteIsLinkMoney: (...args) => wired().acompteIsLinkMoney(...args),
  bookPaidAfterAmountChange: (...args) => wired().bookPaidAfterAmountChange(...args),
  inspectStaleLinks: (...args) => wired().inspectStaleLinks(...args),
  heldPrepaidCents: (...args) => wired().heldPrepaidCents(...args),
  reclaimPrepaid: (...args) => wired().reclaimPrepaid(...args),
  prepaidReductionCents: (...args) => wired().prepaidReductionCents(...args),
  reducePrepaidComponents: (...args) => wired().reducePrepaidComponents(...args),
  settlePrepaidAtConversion: (...args) => wired().settlePrepaidAtConversion(...args),
  confirmPrepaidWithoutLink: (...args) => wired().confirmPrepaidWithoutLink(...args),
  freezeReceiptLineSplits: (...args) => wired().freezeReceiptLineSplits(...args),
  salesOfDocument: (...args) => wired().salesOfDocument(...args),
  findRefundObligationsByReservationIdAndOrigin: (...args) => wired().findRefundObligationsByReservationIdAndOrigin(...args),
  listReservationRefundsByReservationIdAndMethod: (...args) => wired().listReservationRefundsByReservationIdAndMethod(...args),
  listReservationRefundLinesByRefundId: (...args) => wired().listReservationRefundLinesByRefundId(...args),
};
