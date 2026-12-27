/**
 * specs/platforms/grouped-listing-price-grid.md §5 — `ical_listings.reportedPrices`: the grid last typed on the platforms (JSON), NULL until a first report.
 * `schema.sql` creates it on a fresh database; an older one gets it here. Idempotent: a database already migrated is left alone.
 */

function run(db) {
  const columns = db.prepare('PRAGMA table_info(ical_listings)').all();
  if (!columns.length || columns.some((c) => c.name === 'reportedPrices')) return;
  db.exec('ALTER TABLE ical_listings ADD COLUMN reportedPrices TEXT');
}

module.exports = { run };
