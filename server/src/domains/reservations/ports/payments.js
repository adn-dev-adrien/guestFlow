/**
 * Payments — what the reservations call of the payments domain (above them): the payment links, the settlements, the installments, the
 * allocations and the paid-line judgment of a stay. Each name is the payments module of that name (`createModulePort`); `db/bootstrap.js`
 * (a composition root) wires them, lazily.
 */
const { createModulePort } = require('../../../shared/lazyModulePort');

module.exports = createModulePort('RESERVATIONS_PAYMENTS', [
  'forceItemContribsCapture',
  'installmentOverrideGuard',
  'installmentPaidSplit',
  'installmentPayment',
  'installmentSummary',
  'installmentsController',
  'installmentsModel',
  'paidLineJudgment',
  'paymentAllocationsSync',
  'paymentEffectDeps',
  'paymentLinkDeactivation',
  'paymentLinkLifecycle',
  'paymentLinksModel',
  'paymentPollRunner',
  'paymentProviders',
  'paymentSettlementService',
  'paymentSettlementsController',
  'paymentSettlementsModel',
  'pluginLedgerTranches',
  'withdrawnPayments',
]);
