/**
 * specs/payments/cheque-planned-bank-date.md §5 — `payment_tenders.plannedBankDate`, the day a cheque is expected on the account.
 * NULL on every existing row (rule 23: nothing is re-dated). Idempotent.
 */

function run(db) {
  const columns = db.prepare('PRAGMA table_info(payment_tenders)').all();
  if (columns.length && !columns.some((c) => c.name === 'plannedBankDate')) db.exec('ALTER TABLE payment_tenders ADD COLUMN plannedBankDate TEXT');
}

module.exports = { run };
