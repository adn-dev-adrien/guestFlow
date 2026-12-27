// What the settings screens say of the catalogue (the summary counts, the property figures of the terms variables): settings sits
// below the catalogue, so it asks for them through its `catalogueFacts` port (specs/tech/owner-read-views.md, rule 6).

const { insuranceOffered } = require('../utils/quotePostProcessors');

const count = (db, sql) => db.prepare(sql).get().n;

const countProperties = (db) => count(db, 'SELECT COUNT(*) AS n FROM properties');
// The number the « Options » tab lists (specs/settings/settings-rationalization.md rule 43): not the per-property early /
// late options (edited on each property, rule 15) nor the cancellation insurance while no plugin offers it.
const countActiveOptions = (db) => count(db, `SELECT COUNT(*) AS n FROM options WHERE archivedAt IS NULL
  AND COALESCE(autoOptionType, '') NOT IN ('early_check_in', 'late_check_out')
  ${insuranceOffered() ? '' : 'AND COALESCE(isCancellationInsurance, 0) <> 1'}`);
const countResources = (db) => count(db, 'SELECT COUNT(*) AS n FROM resources');

function propertiesForTerms(database, orderSql) {
  return database.prepare(`SELECT name, defaultCautionAmount FROM properties ${orderSql}`).all();
}

module.exports = { countProperties, countActiveOptions, countResources, propertiesForTerms };
