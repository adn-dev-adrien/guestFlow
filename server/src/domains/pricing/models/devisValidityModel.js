/**
 * SQL moved out of server/src/domains/pricing/utils/devisValidity.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findAppSettingsById(db) {
  return db.prepare('SELECT quoteValidityDays FROM read_app_settings WHERE id = 1').get();
}

module.exports = {
  findAppSettingsById,
};
