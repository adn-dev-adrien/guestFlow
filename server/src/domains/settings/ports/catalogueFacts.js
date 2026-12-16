/**
 * CatalogueFacts — what the settings screens say of the catalogue, which sits above settings: the catalogue answers and
 * `db/bootstrap.js` (a composition root) wires it (specs/tech/owner-read-views.md, rule 6).
 *
 *   countProperties(db) / countActiveOptions(db) / countResources(db)   `catalogue/models/settingsFactsModel.js`
 *   propertiesForTerms(db, orderSql)                                    idem
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('SETTINGS_CATALOGUE_FACTS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  countProperties: (db) => wired().countProperties(db),
  countActiveOptions: (db) => wired().countActiveOptions(db),
  countResources: (db) => wired().countResources(db),
  propertiesForTerms: (db, orderSql) => wired().propertiesForTerms(db, orderSql),
};
