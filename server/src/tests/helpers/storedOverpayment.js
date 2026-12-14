// The stored trop-perçu of a stay in euros, through the one formula of specs/pricing/pricing-components.md §3 rule 76 (the stay's
// allocations less its stored total): what the suites read where they used to hand a row to the pure function.
// The suites state a stay by its stored paid buckets, so the helper derives the stay-level allocations they stand for, once per
// database, the way the every-boot repair does (`paymentAllocationsSync.backfillStayLevelAllocations`).
const { overpayment } = require('../../domains/pricing/utils/pricing/refunds/overpayment');
const { overpaymentContext } = require('../../domains/finance/models/refundInputModel');
const { backfillStayLevelAllocations } = require('../../domains/payments/utils/paymentAllocationsSync');

const booted = new WeakSet();
function boot(db) {
  if (booted.has(db)) return;
  booted.add(db);
  require('../../migrations/steps/baselineSeeds').ensureLineSequencesAndVatPeriod(db);
  backfillStayLevelAllocations(db);
}

module.exports = {
  backfillStayLevelAllocations,
  storedOverpaymentTtc: (db, id, { autoComplementCents = 0 } = {}) => {
    boot(db);
    return overpayment(overpaymentContext(db, id, { autoComplementCents })).cents / 100;
  },
};
