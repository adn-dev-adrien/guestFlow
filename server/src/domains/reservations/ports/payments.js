/**
 * Payments — what the reservations call of the payments domain (above them): the payment links, the settlements, the installments, the
 * allocations and the paid-line judgment of a stay.
 *
 *   captureContribsOnFlip, captureBucketSplit, clearContribsOnUnflip
 *       `payments/utils/forceItemContribsCapture.js`
 *   newOverrideRefusal
 *       `payments/utils/installmentOverrideGuard.js`
 *   computeInstallmentPaidSplit, planBaseCents, parsePaidSplit
 *       `payments/utils/installmentPaidSplit.js`
 *   recordInstallmentPayment
 *       `payments/utils/installmentPayment.js`
 *   readInstallmentSummary, readPlanTaxBooks
 *       `payments/utils/installmentSummary.js`
 *   installmentPlanFor, markInstallmentPaid, installmentPlanClaimOf, installmentPlatformChangeRefusal, retireChangedInstallmentLinks, syncInstallmentsAfterSave, putInstallments, removeInstallments
 *       `payments/controllers/installmentsController.js`
 *   listInstallmentsFor, listInstallmentsIn, installmentPaidSplitOf
 *       `payments/models/installmentsModel.js`
 *   beginPaidLines, notesOnKey, owedBackByKey, paidLineWayBack, paidCustomKeys, noteExcessCents, platformComplementClaims, refundedLoweredLines, refundedLoweredCents, settledLoweredCents, labelTakenRefusal, paidLineRenameRefusal
 *       `payments/utils/paidLineJudgment.js`
 *   syncStayAllocations, flushDirtyAllocations, lineRefsByKey, taxRoutedToComplement
 *       `payments/utils/paymentAllocationsSync.js`
 *   checkConflict
 *       `payments/utils/paymentEffectDeps.js`
 *   deactivateAbandonedLinks, deactivateOpenLinksBeforeDelete
 *       `payments/utils/paymentLinkDeactivation.js`
 *   withdrawLinksOverlapping, withdrawSupersededLinks
 *       `payments/utils/paymentLinkLifecycle.js`
 *   updateLinkStatus, retireSettledLinks, retireSettledLinksIn, listLinksForStay, listLinksForReservation, retireLinksForAmountChange
 *       `payments/models/paymentLinksModel.js`
 *   stampNoticeJudged, retireOpenLinkAsAmountChanged, retireOpenLinkAsSettled (each takes the database as first argument)
 *       `payments/models/paymentLinksModel.js`
 *   retryLinkCancellation (with the payment effects' dependencies, supplied by the composition root)
 *       `payments/utils/paymentPollRunner.js`
 *   activePaymentProvider, declaredPaymentProvider, paymentProviderSummary
 *       `payments/utils/paymentProviders.js`
 *   flippedParts, prepareSettlement, recordSettlement, takeBackReconciledRefusal, settlementToCents
 *       `payments/utils/paymentSettlementService.js`
 *   collectRemainder, modifySettlement
 *       `payments/controllers/paymentSettlementsController.js`
 *   projectedSettlementAggregates, listSettlementsFor, listSettlementsIn, syncSettlementsIn, listSettlementsForTarget, syncSettlements
 *       `payments/models/paymentSettlementsModel.js`
 *   decorateLedger
 *       `payments/utils/pluginLedgerTranches.js`
 *   isUnsettledPayment, stayIsReadOnly
 *       `payments/utils/withdrawnPayments.js`
 * `db/bootstrap.js` (a composition root) wires it, lazily: nothing of the domain above is loaded until a function is called, and an
 * unwired port throws `RESERVATIONS_PAYMENTS_PORT_UNWIRED`. Each function is a thin delegation with the arguments and the return value of the function
 * it names; the link deactivations get the payment links model from the composition root, never from the caller.
 * The reads of the payment tables the stays make (the owner-read-views spec, rule 6), all in `payments/models/stayPaymentReadsModel.js`:
 *   listInstallmentPaidSplitRows, listPaymentLinksByCancelReasonAndReservationId, listPaymentLinksByStatusAndCancelReason, listPaymentAllocationsByDocumentRef, listPaymentAllocationsByDocumentRefAndLineRef, listPaymentSettlementsByReservationIdAndId, findReservationInstallmentsByIdAndReservationId, listPaymentSettlementMethodsByReservationId, listReservationInstallmentNumbersByReservationId, listOpenDepositLinksOfStay, listOpenInstallmentDepositLinks, listVatExternalRates, paymentMoneyTerms, listPaymentDeadlineCandidates
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('RESERVATIONS_PAYMENTS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  captureContribsOnFlip: (...args) => wired().captureContribsOnFlip(...args),
  captureBucketSplit: (...args) => wired().captureBucketSplit(...args),
  clearContribsOnUnflip: (...args) => wired().clearContribsOnUnflip(...args),
  newOverrideRefusal: (...args) => wired().newOverrideRefusal(...args),
  computeInstallmentPaidSplit: (...args) => wired().computeInstallmentPaidSplit(...args),
  planBaseCents: (...args) => wired().planBaseCents(...args),
  parsePaidSplit: (...args) => wired().parsePaidSplit(...args),
  recordInstallmentPayment: (...args) => wired().recordInstallmentPayment(...args),
  readInstallmentSummary: (...args) => wired().readInstallmentSummary(...args),
  readPlanTaxBooks: (...args) => wired().readPlanTaxBooks(...args),
  installmentPlanFor: (...args) => wired().installmentPlanFor(...args),
  markInstallmentPaid: (...args) => wired().markInstallmentPaid(...args),
  installmentPlanClaimOf: (...args) => wired().installmentPlanClaimOf(...args),
  installmentPlatformChangeRefusal: (...args) => wired().installmentPlatformChangeRefusal(...args),
  retireChangedInstallmentLinks: (...args) => wired().retireChangedInstallmentLinks(...args),
  syncInstallmentsAfterSave: (...args) => wired().syncInstallmentsAfterSave(...args),
  putInstallments: (...args) => wired().putInstallments(...args),
  removeInstallments: (...args) => wired().removeInstallments(...args),
  listInstallmentsIn: (...args) => wired().listInstallmentsIn(...args),
  listInstallmentsFor: (...args) => wired().listInstallmentsFor(...args),
  installmentPaidSplitOf: (...args) => wired().installmentPaidSplitOf(...args),
  beginPaidLines: (...args) => wired().beginPaidLines(...args),
  notesOnKey: (...args) => wired().notesOnKey(...args),
  owedBackByKey: (...args) => wired().owedBackByKey(...args),
  paidLineWayBack: (...args) => wired().paidLineWayBack(...args),
  paidCustomKeys: (...args) => wired().paidCustomKeys(...args),
  noteExcessCents: (...args) => wired().noteExcessCents(...args),
  platformComplementClaims: (...args) => wired().platformComplementClaims(...args),
  refundedLoweredLines: (...args) => wired().refundedLoweredLines(...args),
  refundedLoweredCents: (...args) => wired().refundedLoweredCents(...args),
  settledLoweredCents: (...args) => wired().settledLoweredCents(...args),
  labelTakenRefusal: (...args) => wired().labelTakenRefusal(...args),
  paidLineRenameRefusal: (...args) => wired().paidLineRenameRefusal(...args),
  syncStayAllocations: (...args) => wired().syncStayAllocations(...args),
  flushDirtyAllocations: (...args) => wired().flushDirtyAllocations(...args),
  lineRefsByKey: (...args) => wired().lineRefsByKey(...args),
  taxRoutedToComplement: (...args) => wired().taxRoutedToComplement(...args),
  checkConflict: (...args) => wired().checkConflict(...args),
  deactivateAbandonedLinks: (...args) => wired().deactivateAbandonedLinks(...args),
  deactivateOpenLinksBeforeDelete: (...args) => wired().deactivateOpenLinksBeforeDelete(...args),
  withdrawLinksOverlapping: (...args) => wired().withdrawLinksOverlapping(...args),
  withdrawSupersededLinks: (...args) => wired().withdrawSupersededLinks(...args),
  updateLinkStatus: (...args) => wired().updateLinkStatus(...args),
  retireSettledLinksIn: (...args) => wired().retireSettledLinksIn(...args),
  retireSettledLinks: (...args) => wired().retireSettledLinks(...args),
  listLinksForStay: (...args) => wired().listLinksForStay(...args),
  listLinksForReservation: (...args) => wired().listLinksForReservation(...args),
  retireLinksForAmountChange: (...args) => wired().retireLinksForAmountChange(...args),
  stampNoticeJudged: (...args) => wired().stampNoticeJudged(...args),
  retireOpenLinkAsAmountChanged: (...args) => wired().retireOpenLinkAsAmountChanged(...args),
  retireOpenLinkAsSettled: (...args) => wired().retireOpenLinkAsSettled(...args),
  retryLinkCancellation: (...args) => wired().retryLinkCancellation(...args),
  activePaymentProvider: (...args) => wired().activePaymentProvider(...args),
  declaredPaymentProvider: (...args) => wired().declaredPaymentProvider(...args),
  paymentProviderSummary: (...args) => wired().paymentProviderSummary(...args),
  flippedParts: (...args) => wired().flippedParts(...args),
  prepareSettlement: (...args) => wired().prepareSettlement(...args),
  recordSettlement: (...args) => wired().recordSettlement(...args),
  takeBackReconciledRefusal: (...args) => wired().takeBackReconciledRefusal(...args),
  settlementToCents: (...args) => wired().settlementToCents(...args),
  collectRemainder: (...args) => wired().collectRemainder(...args),
  modifySettlement: (...args) => wired().modifySettlement(...args),
  projectedSettlementAggregates: (...args) => wired().projectedSettlementAggregates(...args),
  listSettlementsIn: (...args) => wired().listSettlementsIn(...args),
  syncSettlementsIn: (...args) => wired().syncSettlementsIn(...args),
  listSettlementsFor: (...args) => wired().listSettlementsFor(...args),
  listSettlementsForTarget: (...args) => wired().listSettlementsForTarget(...args),
  syncSettlements: (...args) => wired().syncSettlements(...args),
  decorateLedger: (...args) => wired().decorateLedger(...args),
  isUnsettledPayment: (...args) => wired().isUnsettledPayment(...args),
  stayIsReadOnly: (...args) => wired().stayIsReadOnly(...args),
  listInstallmentPaidSplitRows: (...args) => wired().listInstallmentPaidSplitRows(...args),
  listPaymentLinksByCancelReasonAndReservationId: (...args) => wired().listPaymentLinksByCancelReasonAndReservationId(...args),
  listPaymentLinksByStatusAndCancelReason: (...args) => wired().listPaymentLinksByStatusAndCancelReason(...args),
  listPaymentAllocationsByDocumentRef: (...args) => wired().listPaymentAllocationsByDocumentRef(...args),
  listPaymentAllocationsByDocumentRefAndLineRef: (...args) => wired().listPaymentAllocationsByDocumentRefAndLineRef(...args),
  listPaymentSettlementsByReservationIdAndId: (...args) => wired().listPaymentSettlementsByReservationIdAndId(...args),
  findReservationInstallmentsByIdAndReservationId: (...args) => wired().findReservationInstallmentsByIdAndReservationId(...args),
  listPaymentSettlementMethodsByReservationId: (...args) => wired().listPaymentSettlementMethodsByReservationId(...args),
  listReservationInstallmentNumbersByReservationId: (...args) => wired().listReservationInstallmentNumbersByReservationId(...args),
  listOpenDepositLinksOfStay: (...args) => wired().listOpenDepositLinksOfStay(...args),
  listOpenInstallmentDepositLinks: (...args) => wired().listOpenInstallmentDepositLinks(...args),
  listVatExternalRates: (...args) => wired().listVatExternalRates(...args),
  paymentMoneyTerms: (...args) => wired().paymentMoneyTerms(...args),
  listPaymentDeadlineCandidates: (...args) => wired().listPaymentDeadlineCandidates(...args),
};
