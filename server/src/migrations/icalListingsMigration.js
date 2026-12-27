/**
 * specs/platforms/grouped-platform-listings.md §4.1 — grouped platform listings. `schema.sql` already creates the two listing tables and, on a fresh
 * database, the end state of `ical_sources`; a database that predates them gets the `listingId` column and the unique index of
 * `(propertyId, platformKey, ifnull(listingId, 0))` here. Every existing source keeps `listingId = NULL`, so the new index keeps every existing pair distinct.
 * Idempotent: a database already migrated is left alone.
 */

const INDEX = 'uniq_ical_sources_property_platform';

function run(db) {
  const columns = db.prepare('PRAGMA table_info(ical_sources)').all();
  if (!columns.length) return;
  if (!columns.some((c) => c.name === 'listingId')) db.exec('ALTER TABLE ical_sources ADD COLUMN listingId INTEGER REFERENCES ical_listings(id) ON DELETE CASCADE');
  const index = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(INDEX);
  if (index && /listingId/.test(index.sql || '')) return;
  // As the former hygiene entry did: duplicates already stored leave the index out with a warning rather than stop the boot.
  const duplicates = db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM ical_sources GROUP BY propertyId, platformKey, ifnull(listingId, 0) HAVING COUNT(*) > 1)').get().n;
  if (duplicates > 0) {
    console.warn(`[migration:ical-listings] ${INDEX} not created: ${duplicates} duplicated (propertyId, platformKey) pair(s) in ical_sources`); // eslint-disable-line no-console
    return;
  }
  db.exec(`DROP INDEX IF EXISTS ${INDEX}`);
  db.exec(`CREATE UNIQUE INDEX ${INDEX} ON ical_sources(propertyId, platformKey, ifnull(listingId, 0))`);
}

module.exports = { run };
