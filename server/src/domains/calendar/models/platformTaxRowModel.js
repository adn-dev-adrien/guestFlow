// The tourist-tax mode row of a platform (specs/tourist-tax/per-platform-tourist-tax-three-way.md).

function byName(db, needle) {
  return db.prepare(
    'SELECT collectsTouristTax AS c, touristTaxRemittedByPlatform AS r FROM platforms WHERE lower(name) = ? LIMIT 1'
  ).get(needle);
}

function bySourceKeyOrLabel(db, needle) {
  return db.prepare(`
      SELECT pl.collectsTouristTax AS c, pl.touristTaxRemittedByPlatform AS r
      FROM ical_sources s JOIN platforms pl ON lower(pl.name) = lower(s.platformLabel)
      WHERE lower(s.platformKey) = ? OR lower(s.platformLabel) = ? LIMIT 1
    `).get(needle, needle);
}

module.exports = { byName, bySourceKeyOrLabel };
