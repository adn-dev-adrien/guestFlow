// The stays of a client as the client lists and the client fiche show them, joined to the property's name: the clients domain sits
// below reservations and the catalogue, so it asks for these rows through its `clientStays` port (the owner-read-views spec, rule 6).

function listStayRowsWithPlatform(database) {
  return database.prepare(`
      SELECT r.id, r.clientId, r.startDate, r.endDate, r.platform, p.name AS propertyName
      FROM reservations r LEFT JOIN read_properties p ON p.id = r.propertyId
      WHERE r.kind = 'reservation' AND r.clientId IS NOT NULL
    `).all();
}

function listStayRows(database) {
  return database.prepare(`
      SELECT r.id, r.clientId, r.startDate, r.endDate, p.name AS propertyName
      FROM reservations r LEFT JOIN read_properties p ON p.id = r.propertyId
      WHERE r.kind = 'reservation' AND r.clientId IS NOT NULL
    `).all();
}

function listReservationRowsOfClient(database, clientId) {
  return database.prepare(`
      SELECT r.id, r.clientId, r.propertyId, p.name AS propertyName, r.startDate, r.endDate,
        r.kind, r.platform, r.finalPrice, r.adults, r.children, r.teens, r.babies, r.departureSasDoneAt
      FROM reservations r
      LEFT JOIN read_properties p ON p.id = r.propertyId
      WHERE r.kind IN ('reservation', 'cancelled', 'superseded') AND r.clientId = ?
    `).all(Number(clientId));
}

function listDevisRowsOfClient(database, clientId) {
  return database.prepare(`
      SELECT d.id, d.clientId, d.propertyId, p.name AS propertyName, d.devisNumber, d.devisStatus AS status,
        d.startDate, d.endDate, d.finalPrice
      FROM reservations d
      LEFT JOIN read_properties p ON p.id = d.propertyId
      WHERE d.kind = 'devis' AND d.clientId = ?
    `).all(Number(clientId));
}

// `number`, `gross` and `kindFilter` are SQL fragments the diagnostic script picks from the columns of the file it reads.
function prepareSelectReservationsByClientId(db, number, gross, kindFilter) {
  return db.prepare(`
    SELECT r.id, ${number} AS reservationNumber, r.startDate, r.endDate, r.platform, r.sourceType,
           ${gross} AS platformGrossAmount, p.name AS propertyName
    FROM reservations r LEFT JOIN read_properties p ON p.id = r.propertyId
    WHERE r.clientId = ? ${kindFilter}
    ORDER BY r.startDate, r.id
  `);
}

module.exports = { listStayRowsWithPlatform, listStayRows, listReservationRowsOfClient, listDevisRowsOfClient, prepareSelectReservationsByClientId };
