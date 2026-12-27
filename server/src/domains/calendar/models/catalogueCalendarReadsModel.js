/**
 * What the catalogue reads of the calendar tables (specs/tech/owner-read-views.md, rule 6): the platforms, the iCal sources and the closures are
 * above the catalogue, so it asks through its `calendar` port, wired by `db/bootstrap.js`. Same statement text as before the move. The
 * channel lookups let a missing table throw: their callers answer their own defaults.
 */

function directChannelNames(database) {
  return database.prepare('SELECT name FROM platforms WHERE countsAsDirect = 1').all().map((r) => r.name);
}

function choreFreeChannelRows(database) {
  return database.prepare('SELECT name FROM platforms WHERE forbidsGuestChores = 1').all();
}

function babyBedFreeChannelRows(database) {
  return database.prepare('SELECT name FROM platforms WHERE babyBedFree = 1').all();
}

function guestContactRows(database) {
  return database.prepare('SELECT name, relaysGuestEmail, reviewWhereFr, reviewWhereEn FROM platforms').all();
}

function taxRowByName(db, needle) {
  return db.prepare(
    'SELECT collectsTouristTax AS c, touristTaxRemittedByPlatform AS r FROM platforms WHERE lower(name) = ? LIMIT 1'
  ).get(needle);
}

function taxRowByIcalSource(db, needle) {
  return db.prepare(`
      SELECT pl.collectsTouristTax AS c, pl.touristTaxRemittedByPlatform AS r
      FROM ical_sources s JOIN platforms pl ON lower(pl.name) = lower(s.platformLabel)
      WHERE lower(s.platformKey) = ? OR lower(s.platformLabel) = ? LIMIT 1
    `).get(needle, needle);
}

function listActiveIcalSourceColors(database) {
  return database.prepare(`
        SELECT platformKey, platformColor
        FROM ical_sources
        WHERE isActive = 1
          AND platformKey IS NOT NULL
          AND trim(platformKey) != ''
          AND platformColor IS NOT NULL
          AND trim(platformColor) != ''
        ORDER BY updatedAt DESC, id DESC
      `).all();
}

function listClosureRangesOfProperty(database, propertyId) {
  return database.prepare(`
          SELECT startDate, endDate, label FROM establishment_closures
          WHERE propertyId IS NULL OR propertyId = ?
          ORDER BY startDate
        `).all(Number(propertyId));
}

function listIcalSourcesOfProperty(database, id) {
  return database.prepare(`
        SELECT id, propertyId, name, url, platformKey, platformLabel, platformColor, isActive,
          collectsTouristTax, touristTaxRemittedByPlatform,
          lastSyncAt, lastSyncStatus, lastSyncMessage, lastImportedCount, createdAt, updatedAt
        FROM ical_sources
        WHERE propertyId = ? AND listingId IS NULL
        ORDER BY name COLLATE NOCASE, id DESC
      `).all(id);
}

function listPlatformIdsAndNames(database) {
  return database.prepare(`
        SELECT id, name
        FROM platforms
        ORDER BY name COLLATE NOCASE ASC
      `).all();
}

module.exports = {
  directChannelNames,
  choreFreeChannelRows,
  babyBedFreeChannelRows,
  guestContactRows,
  taxRowByName,
  taxRowByIcalSource,
  listActiveIcalSourceColors,
  listClosureRangesOfProperty,
  listIcalSourcesOfProperty,
  listPlatformIdsAndNames,
};
