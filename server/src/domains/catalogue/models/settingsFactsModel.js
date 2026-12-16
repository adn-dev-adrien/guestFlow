// What the settings screens say of the catalogue (the summary counts, the property figures of the terms variables): settings sits
// below the catalogue, so it asks for them through its `catalogueFacts` port (specs/tech/owner-read-views.md, rule 6).

const count = (db, sql) => db.prepare(sql).get().n;

const countProperties = (db) => count(db, 'SELECT COUNT(*) AS n FROM properties');
const countActiveOptions = (db) => count(db, 'SELECT COUNT(*) AS n FROM options WHERE archivedAt IS NULL');
const countResources = (db) => count(db, 'SELECT COUNT(*) AS n FROM resources');

function propertiesForTerms(database, orderSql) {
  return database.prepare(`SELECT name, defaultCautionAmount FROM properties ${orderSql}`).all();
}

module.exports = { countProperties, countActiveOptions, countResources, propertiesForTerms };
