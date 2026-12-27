/**
 * What the reservations read of the calendar tables (specs/tech/owner-read-views.md, rule 6): the platforms, the iCal sources and the dates-taken
 * notices are above the reservations, so they ask through their `calendar` port, wired by `db/bootstrap.js`. Same statement text as before the
 * move, the tables of the stays, the clients and the properties read through their views.
 */

/** A schema without the table answers nothing, as the stay's settings provider always has. */
function findPlatformCommission(db, name) {
  try { return db.prepare('SELECT commissionPercent FROM platforms WHERE name = ?').get(name); } catch { return undefined; }
}

// Grouped-platform-listings rule 23 — the listing a stay was imported from (`{ id, name }`), null otherwise.
function listingOfReservation(db, reservationId) {
  try {
    return db.prepare(`
      SELECT l.id, l.name FROM read_reservations r
      JOIN ical_sources s ON s.id = r.sourceIcalSourceId JOIN ical_listings l ON l.id = s.listingId
      WHERE r.id = ?
    `).get(Number(reservationId)) || null;
  } catch { return null; }
}

function findPlatforms(db, platform) {
  return db.prepare('SELECT name, commissionPercent FROM platforms WHERE lower(name) = lower(?)').get(platform);
}

function findDatesTakenNoticesByReservationIdAndConvertedReservationId(db, reservationId, convertedReservationId) {
  return db.prepare(`
    SELECT 1 FROM dates_taken_notices
     WHERE reservationId = ? OR reservationId IN (SELECT id FROM read_reservations WHERE convertedReservationId = ?) LIMIT 1
  `).get(reservationId, convertedReservationId);
}

function listDatesTakenNoticesByAcknowledgedAtAndKind(db, today) {
  return db.prepare(`
    SELECT n.id, n.reservationId, n.takenByReservationId, n.noticeStatus, n.noticeReason,
           r.startDate, r.endDate, c.firstName, c.lastName, p.name AS propertyName
      FROM dates_taken_notices n
      JOIN read_reservations r ON r.id = n.reservationId
      LEFT JOIN read_clients c ON c.id = r.clientId
      LEFT JOIN read_properties p ON p.id = r.propertyId
     WHERE n.acknowledgedAt IS NULL AND r.kind IN ('devis', 'reservation') AND date(r.endDate) >= date(?)
     ORDER BY n.createdAt DESC, n.id DESC
  `).all(today);
}

/** The reservations created during the last 24 hours, with the iCal source they came from (the dashboard card). */
function listNewReservationRows(database) {
  return database.prepare(`
        SELECT r.id AS reservationId, r.startDate, r.endDate, r.createdAt,
               r.sourceType, r.sourcePlatformKey, r.platform, s.name AS sourceName,
               d.id AS siteDevisId,
               c.firstName, c.lastName, p.name AS propertyName
          FROM read_reservations r
          LEFT JOIN read_clients c      ON c.id = r.clientId
          LEFT JOIN read_properties p   ON p.id = r.propertyId
          LEFT JOIN ical_sources s ON s.id = r.sourceIcalSourceId
          LEFT JOIN read_reservations d ON d.kind = 'devis'
                                  AND d.convertedReservationId = r.id
                                  AND d.requestOrigin = 'public'
         WHERE r.kind = 'reservation'
           AND datetime(r.createdAt) > datetime('now', '-24 hours')
         ORDER BY datetime(r.createdAt) DESC, r.id DESC
      `).all();
}

module.exports = {
  findPlatformCommission,
  findPlatforms,
  listingOfReservation,
  findDatesTakenNoticesByReservationIdAndConvertedReservationId,
  listDatesTakenNoticesByAcknowledgedAtAndKind,
  listNewReservationRows,
};
