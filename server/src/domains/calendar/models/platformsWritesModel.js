/**
 * Platform writes that plugins ask of the core (specs/tech/architecture-boundaries.md rules 5 and 7), bound to the caller's handle.
 */

function create(database) {
  return {
    /** Accounting export's erasure: every platform loses its commission account, its « TVA déductible » box and its commission VAT regime. */
    clearCommissionAccounting() {
      database.prepare("UPDATE platforms SET commissionAccountNumber = NULL, hasVatOnCommission = 0, commissionVatRegime = 'no_vat'").run();
    },
  };
}

module.exports = { create };
