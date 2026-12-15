/**
 * The `platforms` reads behind the channel lookups of `utils/platformNameFormat.js` and `utils/platformTaxMode.js`: which
 * platforms count as direct, forbid guest chores, relay the guest's e-mail, and the tourist-tax mode a platform name resolves to.
 * Every function takes the handle first and lets a missing table throw: the callers answer their own defaults.
 */
function directChannelNames(database) {
  return database.prepare('SELECT name FROM platforms WHERE countsAsDirect = 1').all().map((r) => r.name);
}

function choreFreeChannelRows(database) {
  return database.prepare('SELECT name FROM platforms WHERE forbidsGuestChores = 1').all();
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

module.exports = { directChannelNames, choreFreeChannelRows, guestContactRows, taxRowByName, taxRowByIcalSource };
