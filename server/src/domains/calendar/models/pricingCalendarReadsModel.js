/**
 * What the pricing reads of the calendar tables (specs/tech/owner-read-views.md, rule 6): the platforms and the iCal sources are above the
 * pricing, so it asks through its `calendar` port, wired by `db/bootstrap.js`. Same statement text as before the move.
 *
 * `weRemitPlatformSql` and `taxOnArrivalPlatformSql` are the owner's text of the three-way tourist-tax routing
 * (specs/tourist-tax/per-platform-tourist-tax-three-way.md): predicates over a stay aliased `r` that the pricing and the finance embed in
 * their own queries, which must keep them inline (they filter and join on stay columns), so the calendar hands the text back.
 */

function listDirectPlatformNames(db) {
  return db.prepare('SELECT name FROM platforms WHERE countsAsDirect = 1').all();
}

function weRemitPlatformSql() {
  return `EXISTS (
    SELECT 1 FROM platforms pl
    WHERE lower(pl.name) = lower(r.platform)
      AND pl.touristTaxRemittedByPlatform = 0
  )
  OR EXISTS (
    SELECT 1 FROM ical_sources s
    JOIN platforms pl ON lower(pl.name) = lower(s.platformLabel)
    WHERE (lower(s.platformKey) = lower(r.platform) OR lower(s.platformLabel) = lower(r.platform))
      AND pl.touristTaxRemittedByPlatform = 0
  )`;
}

function taxOnArrivalPlatformSql() {
  return `EXISTS (
    SELECT 1 FROM platforms pl
    WHERE lower(pl.name) = lower(r.platform) AND pl.collectsTouristTax = 0
  )
  OR EXISTS (
    SELECT 1 FROM ical_sources s JOIN platforms pl ON lower(pl.name) = lower(s.platformLabel)
    WHERE (lower(s.platformKey) = lower(r.platform) OR lower(s.platformLabel) = lower(r.platform))
      AND pl.collectsTouristTax = 0
  )`;
}

module.exports = { listDirectPlatformNames, weRemitPlatformSql, taxOnArrivalPlatformSql };
