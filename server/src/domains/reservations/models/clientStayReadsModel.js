// The stays of a client as the client lists and the client fiche show them, joined to the property's name: the clients domain sits
// below reservations and the catalogue, so it asks for these rows through its `clientStays` port (specs/tech/owner-read-views.md, rule 6).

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

function listOpenDevisRows(database) {
  return database.prepare(`
      SELECT id, clientId, devisNumber AS number, devisStatus AS status FROM reservations
      WHERE kind = 'devis' AND clientId IS NOT NULL AND COALESCE(devisStatus, 'draft') IN ('draft', 'sent', 'accepted') ORDER BY id
    `).all();
}

// The clients that no stay names. `noBookingSql` is the clients domain's own fragment for the bookings outside a stay (a plugin table), aliased on `c`.
function listOrphanClients(database, noBookingSql) {
  return database.prepare(`
      SELECT c.id, c.firstName, c.lastName, c.email, c.phone
        FROM read_clients c
       WHERE NOT EXISTS (SELECT 1 FROM reservations r WHERE r.clientId = c.id)${noBookingSql}
       ORDER BY c.lastName, c.firstName
    `).all();
}

function isOrphanClient(database, clientId, noBookingSql) {
  return database.prepare(`
      SELECT 1 FROM read_clients c
       WHERE c.id = ?
         AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.clientId = c.id)${noBookingSql}
    `).get(clientId);
}

function countOrphanClients(database, noBookingSql) {
  return database.prepare(`
      SELECT COUNT(*) AS count FROM read_clients c
      WHERE NOT EXISTS (SELECT 1 FROM reservations r WHERE r.clientId = c.id)${noBookingSql}
    `).get();
}

function countClientsKeptForTheirDevis(database) {
  return database.prepare(`
      SELECT COUNT(*) AS count FROM read_clients c
      WHERE NOT EXISTS (SELECT 1 FROM reservations r WHERE r.clientId = c.id AND r.kind = 'reservation')
        AND EXISTS (SELECT 1 FROM reservations r WHERE r.clientId = c.id AND r.kind = 'devis')
    `).get();
}

function listOrphanClientIds(database, noBookingSql) {
  return database.prepare(`
        SELECT id FROM read_clients c
        WHERE NOT EXISTS (SELECT 1 FROM reservations r WHERE r.clientId = c.id)${noBookingSql}
      `).all().map((row) => row.id);
}

// Which of `clientIds` no stay names (at most a few hundred at a time: the caller chunks).
function listClientIdsWithoutStay(database, clientIds) {
  if (!clientIds.length) return [];
  return database.prepare(`
    SELECT id FROM read_clients
    WHERE id IN (${clientIds.map(() => '?').join(',')})
      AND NOT EXISTS (SELECT 1 FROM reservations WHERE reservations.clientId = read_clients.id)
  `).all(...clientIds).map((row) => row.id);
}

function listClientsByClientIdAndSourceType(database, kindFilter) {
  return database.prepare(`
    SELECT c.id, c.firstName, c.lastName, c.email, c.phone
    FROM read_clients c
    WHERE (trim(ifnull(c.email, '')) != '' OR trim(ifnull(c.phone, '')) != '')
      AND (SELECT COUNT(*) FROM reservations r WHERE r.clientId = c.id ${kindFilter}) >= 2
      AND EXISTS (SELECT 1 FROM reservations r WHERE r.clientId = c.id AND r.sourceType = 'ical' ${kindFilter})
    ORDER BY c.id
  `).all();
}

module.exports = {
  listStayRowsWithPlatform,
  listStayRows,
  listReservationRowsOfClient,
  listDevisRowsOfClient,
  prepareSelectReservationsByClientId,
  listOpenDevisRows,
  listOrphanClients,
  isOrphanClient,
  countOrphanClients,
  countClientsKeptForTheirDevis,
  listOrphanClientIds,
  listClientIdsWithoutStay,
  listClientsByClientIdAndSourceType,
};
