/**
 * What the emails read of the calendar tables (specs/tech/owner-read-views.md, rule 6): the iCal sources are above the emails, so they ask through
 * their `calendar` port, wired by `db/bootstrap.js`. Same statement text as before the move, the tables of the stays, the clients and the
 * properties read through their views.
 */

function reservationRow(db, reservationId) {
  return db.prepare(`
      SELECT r.*, c.firstName, c.lastName, p.name AS propertyName, s.name AS sourceName
        FROM read_reservations r
        LEFT JOIN read_clients c       ON c.id = r.clientId
        LEFT JOIN read_properties p    ON p.id = r.propertyId
        LEFT JOIN ical_sources s  ON s.id = r.sourceIcalSourceId
       WHERE r.id = ?
    `).get(Number(reservationId));
}

module.exports = { reservationRow };
