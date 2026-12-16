/**
 * What the finance reads of the calendar tables (specs/tech/owner-read-views.md, rule 6): the closures, the booking-pace ledger, the platforms and
 * the iCal sources are above the finance, so it asks through its `calendar` port, wired by `db/bootstrap.js`. Same statement text as before the move.
 *
 * `platformCollectsSql` is the owner's text of the predicate « the platform collects the tourist tax from the guest » over a stay
 * aliased `r`, which the tourist-tax report keeps inline in its own query.
 */

function listClosures(database) {
  return database.prepare('SELECT propertyId, startDate, endDate FROM establishment_closures').all();
}

/** The cancellation ledger of the booking pace; `propertyId` narrows it like the finance's scope (`l.propertyId = ?`). */
function listPaceCancellations(database, propertyId) {
  const scoped = propertyId != null && propertyId !== '';
  return database.prepare(`SELECT * FROM booking_pace_cancellations l WHERE 1 = 1${scoped ? ' AND l.propertyId = ?' : ''}`)
    .all(...(scoped ? [Number(propertyId)] : []));
}

function listPaceCancellationDays(database, propertyId) {
  const scoped = propertyId != null && propertyId !== '';
  return database.prepare(`SELECT l.reservationCreatedAt AS createdAt FROM booking_pace_cancellations l WHERE 1 = 1${scoped ? ' AND l.propertyId = ?' : ''}`)
    .all(...(scoped ? [Number(propertyId)] : []));
}

/** The prepared lookup of the label an iCal platform key stands for; throws when a minimal schema has no iCal sources. */
function prepareIcalLabelOfKey(database) {
  return database.prepare('SELECT platformLabel FROM ical_sources WHERE lower(platformKey) = lower(?) AND TRIM(COALESCE(platformLabel, \'\')) <> \'\' LIMIT 1');
}

function platformCollectsSql() {
  return `(
  lower(COALESCE(NULLIF(TRIM(r.platform), ''), 'direct')) <> 'direct'
  AND (
    EXISTS (SELECT 1 FROM platforms pl WHERE lower(pl.name) = lower(r.platform) AND pl.collectsTouristTax = 1)
    OR EXISTS (
      SELECT 1 FROM ical_sources s JOIN platforms pl ON lower(pl.name) = lower(s.platformLabel)
      WHERE (lower(s.platformKey) = lower(r.platform) OR lower(s.platformLabel) = lower(r.platform))
        AND pl.collectsTouristTax = 1
    )
  )
)`;
}

module.exports = { listClosures, listPaceCancellations, listPaceCancellationDays, prepareIcalLabelOfKey, platformCollectsSql };
