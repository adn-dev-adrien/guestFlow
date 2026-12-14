/**
 * SQL moved out of server/src/domains/payments/utils/directPaymentPolicy.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findAppSettingsById(db, column) {
  return db.prepare(`SELECT ${column} AS value FROM app_settings WHERE id = 1`).get();
}

module.exports = {
  findAppSettingsById,
};
