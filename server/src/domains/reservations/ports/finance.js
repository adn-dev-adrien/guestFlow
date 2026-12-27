/**
 * Finance — what the reservations call of the finance domain (above them): the refund register and its obligations, the payment links'
 * ledger, the platform penalties and statement, the cash-note excess.
 *
 *   cashNoteExcessCents
 *       `finance/utils/cashNoteExcess.js`
 *   commissionBookingSentence
 *       `finance/utils/commissionBooking.js`
 *   linkAmountCents, acompteHeldByLink, findPaidStaleLink, staleLinks
 *       `finance/utils/ledgerLinks.js`
 *   listPlatformPenalties, previewPlatformPenalty, declarePlatformPenalty, removePlatformPenalty
 *       `finance/controllers/platformPenaltiesController.js`
 *   platformPenaltiesFor
 *       `finance/models/platformPenaltiesModel.js`
 *   updatePlatformStatement, previewPlatformStatement
 *       `finance/controllers/platformStatementController.js`
 *   overpaymentContext, postesLeft
 *       `finance/models/refundInputModel.js`
 *   closeRefundObligation
 *       `finance/controllers/refundObligationsController.js`
 *   refundObligationsReady, listRefundObligations, openObligationAmountFor, trimLoweredObligations
 *       `finance/models/refundObligationsModel.js`
 *   listRefunds, buildRefundRegister, createRefund, previewRefund, removeRefund
 *       `finance/controllers/refundsController.js`
 *   addRefundRow, listRefundsByReservation, nettedRefundIds, refundTotalsByReservation, refundTotalsIn, overpaymentRefundedTtc, indemnityGivenBack
 *       `finance/models/refundsModel.js`
 *   withChequeBankDays, pendingChequesOfStay
 *       `finance/models/pendingChequesModel.js`
 *   vatRateForRow
 *       `finance/models/vatRegimeModel.js`
 * `db/bootstrap.js` (a composition root) wires it, lazily: nothing of the domain above is loaded until a function is called, and an
 * unwired port throws `RESERVATIONS_FINANCE_PORT_UNWIRED`. Each function is a thin delegation with the arguments and the return value of the function
 * it names.
 * The read of the refund obligations the stays make (specs/tech/owner-read-views.md, rule 6), in `finance/models/stayFinanceReadsModel.js`:
 *   sumOpenLoweredObligations(db, reservationId)
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('RESERVATIONS_FINANCE_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  cashNoteExcessCents: (...args) => wired().cashNoteExcessCents(...args),
  withChequeBankDays: (...args) => wired().withChequeBankDays(...args),
  pendingChequesOfStay: (...args) => wired().pendingChequesOfStay(...args),
  commissionBookingSentence: (...args) => wired().commissionBookingSentence(...args),
  linkAmountCents: (...args) => wired().linkAmountCents(...args),
  acompteHeldByLink: (...args) => wired().acompteHeldByLink(...args),
  findPaidStaleLink: (...args) => wired().findPaidStaleLink(...args),
  staleLinks: (...args) => wired().staleLinks(...args),
  listPlatformPenalties: (...args) => wired().listPlatformPenalties(...args),
  previewPlatformPenalty: (...args) => wired().previewPlatformPenalty(...args),
  declarePlatformPenalty: (...args) => wired().declarePlatformPenalty(...args),
  removePlatformPenalty: (...args) => wired().removePlatformPenalty(...args),
  platformPenaltiesFor: (...args) => wired().platformPenaltiesFor(...args),
  updatePlatformStatement: (...args) => wired().updatePlatformStatement(...args),
  previewPlatformStatement: (...args) => wired().previewPlatformStatement(...args),
  overpaymentContext: (...args) => wired().overpaymentContext(...args),
  postesLeft: (...args) => wired().postesLeft(...args),
  closeRefundObligation: (...args) => wired().closeRefundObligation(...args),
  refundObligationsReady: (...args) => wired().refundObligationsReady(...args),
  listRefundObligations: (...args) => wired().listRefundObligations(...args),
  openObligationAmountFor: (...args) => wired().openObligationAmountFor(...args),
  trimLoweredObligations: (...args) => wired().trimLoweredObligations(...args),
  listRefunds: (...args) => wired().listRefunds(...args),
  buildRefundRegister: (...args) => wired().buildRefundRegister(...args),
  addRefundRow: (...args) => wired().addRefundRow(...args),
  listRefundsByReservation: (...args) => wired().listRefundsByReservation(...args),
  nettedRefundIds: (...args) => wired().nettedRefundIds(...args),
  refundTotalsByReservation: (...args) => wired().refundTotalsByReservation(...args),
  refundTotalsIn: (...args) => wired().refundTotalsIn(...args),
  overpaymentRefundedTtc: (...args) => wired().overpaymentRefundedTtc(...args),
  indemnityGivenBack: (...args) => wired().indemnityGivenBack(...args),
  vatRateForRow: (...args) => wired().vatRateForRow(...args),
  createRefund: (...args) => wired().createRefund(...args),
  previewRefund: (...args) => wired().previewRefund(...args),
  removeRefund: (...args) => wired().removeRefund(...args),
  sumOpenLoweredObligations: (...args) => wired().sumOpenLoweredObligations(...args),
};
