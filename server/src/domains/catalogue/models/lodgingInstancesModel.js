/**
 * The properties the Studio lists as lodging instances (specs/guest-app/guest-app-studio-subject-interface.md rule 3).
 */

const { PROPERTY_ORDER_SQL } = require('../utils/propertyOrder');

function listPropertyNames(db) {
  return db.prepare(`SELECT id, name FROM properties ${PROPERTY_ORDER_SQL}`).all();
}

module.exports = { listPropertyNames };
