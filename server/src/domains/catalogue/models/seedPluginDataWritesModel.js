/**
 * SQL moved out of server/scripts/seed-plugin-data.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function insertProperties(db) {
  return db.prepare("INSERT INTO properties (name) VALUES ('Gîte du retrait')").run();
}

function insertResources(db, propertyId) {
  return db.prepare(`INSERT INTO resources (name, quantity, price, priceType, propertyId, isComplex)
    VALUES ('Bain nordique', 1, 30, 'per_hour', ?, 1)`).run(propertyId);
}

module.exports = {
  insertProperties,
  insertResources,
};
