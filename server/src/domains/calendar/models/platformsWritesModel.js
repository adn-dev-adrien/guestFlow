/**
 * Platform writes that plugins ask of the core (specs/tech/architecture-boundaries.md rules 5 and 7), bound to the caller's handle.
 */

const hasColumn = (database, table, column) => database.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

function create(database) {
  return {
    /** Accounting export's erasure: every platform loses its commission account, its « TVA déductible » box and its commission VAT regime. */
    clearCommissionAccounting() {
      database.prepare('UPDATE platforms SET commissionAccountNumber = NULL, hasVatOnCommission = 0').run();
      if (hasColumn(database, 'platforms', 'commissionVatRegime')) database.prepare("UPDATE platforms SET commissionVatRegime = 'no_vat'").run();
    },
  };
}

module.exports = { create };
