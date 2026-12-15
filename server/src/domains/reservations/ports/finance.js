/**
 * Finance — what the reservations call of the finance domain (above them): the refund register and its obligations, the payment links'
 * ledger, the platform penalties and statement, the cash-note excess. Each name is the finance module of that name (`createModulePort`);
 * `db/bootstrap.js` (a composition root) wires them, lazily.
 */
const { createModulePort } = require('../../../shared/lazyModulePort');

module.exports = createModulePort('RESERVATIONS_FINANCE', [
  'cashNoteExcess',
  'commissionBooking',
  'ledgerLinks',
  'platformPenaltiesController',
  'platformPenaltiesModel',
  'platformStatementController',
  'refundInputModel',
  'refundObligationsController',
  'refundObligationsModel',
  'refundsController',
  'refundsModel',
  'vatRegimeModel',
]);
