// The reads behind the operator notifications (utils/notificationService.js).

function devisRow(db, devisId) {
  return db.prepare(`
      SELECT r.*, c.firstName, c.lastName, c.email AS clientEmail, c.phone AS clientPhone,
             p.name AS propertyName
        FROM read_reservations r
        LEFT JOIN read_clients c    ON c.id = r.clientId
        LEFT JOIN read_properties p ON p.id = r.propertyId
       WHERE r.id = ? AND r.kind = 'devis'
    `).get(Number(devisId));
}

function devisOptions(db, devisId) {
  return db.prepare(`
      SELECT o.title, o.showsPlanningCard, ro.quantity, ro.totalPrice, ro.offered
        FROM read_reservation_options ro
        LEFT JOIN read_options o ON o.id = ro.optionId
       WHERE ro.reservationId = ?
    `).all(Number(devisId));
}

function devisResources(db, devisId) {
  return db.prepare(`
      SELECT r.name, rr.quantity, rr.totalPrice, rr.offered
        FROM read_reservation_resources rr
        LEFT JOIN read_resources r ON r.id = rr.resourceId
       WHERE rr.reservationId = ?
    `).all(Number(devisId));
}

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

module.exports = { devisRow, devisOptions, devisResources, reservationRow };
