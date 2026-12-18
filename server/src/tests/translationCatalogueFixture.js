/**
 * Shared fixture for the translation-catalogue suites (specs/site/translation-catalogue.md).
 *
 * A sibling module rather than an export from one of the suites: a test file must never have to
 * import — and therefore re-run — another one (CLAUDE.md §9).
 */

const { testDb, insertRow } = require('./testDb');

/** A database on the real schema: the two source tables and the catalogue (the legacy `titleEn` / `nameEn` columns are gone). */
function freshDb() {
  return testDb();
}

function addOption(db, { id, title, description = '', category = '', archivedAt = null }) {
  insertRow(db, 'options', { id, title, description, category, archivedAt });
}

function addResource(db, { id, name }) {
  insertRow(db, 'resources', { id, name });
}

/** The two options and the resource used across the suites, with one description and one category. */
function seedSources(db) {
  addOption(db, { id: 12, title: 'Animation-animaux sauvage', description: 'Partez à la recherche des indices', category: 'Animations' });
  addOption(db, { id: 21, title: 'Jus de pomme 1L', description: '3 pommes — Pressoir du Pilat', category: 'Boissons' });
  addResource(db, { id: 2, name: 'Bain nordique' });
  return db;
}

module.exports = { freshDb, addOption, addResource, seedSources };
