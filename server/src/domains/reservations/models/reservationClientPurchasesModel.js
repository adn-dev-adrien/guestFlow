// The stays of a client as the « Achats » list of the client sheet and the client merge read and move them (specs/clients/client-purchases-and-merge.md rules 2, 12):
// the clients domain sits below the reservations, so it asks for these through its `clientPurchasesPort` (wired by `db/bootstrap.js`).

/** The stays and the cancelled stays of the client: a devis is not a purchase, a superseded stay is replaced by the one listed. */
function staysOf(db, clientId) {
  return db.prepare(`
    SELECT r.id, r.startDate, r.endDate, r.kind, r.finalPrice, p.name AS propertyName
    FROM reservations r LEFT JOIN read_properties p ON p.id = r.propertyId
    WHERE r.clientId = ? AND r.kind IN ('reservation', 'cancelled')
  `).all(Number(clientId));
}

/** The baths added on the page of the client's stays (`reservation_resources` lines with hourly sessions, owned here): sub-lines of their stay in the « Achats » list. */
function stayBathsOf(db, clientId) {
  return db.prepare(`
    SELECT rr.reservationId, rr.lineId, rr.sessions, rr.totalPrice, rs.name AS resourceName
    FROM reservation_resources rr
    JOIN reservations r ON r.id = rr.reservationId
    LEFT JOIN read_resources rs ON rs.id = rr.resourceId
    WHERE r.clientId = ? AND r.kind IN ('reservation', 'cancelled') AND COALESCE(rr.sessions, '') NOT IN ('', '[]')
    ORDER BY rr.reservationId, rr.lineId
  `).all(Number(clientId));
}

/** → { stays, devis } the rows the merge would move. */
function countOf(db, clientId) {
  const row = db.prepare(`
    SELECT SUM(kind != 'devis') AS stays, SUM(kind = 'devis') AS devis FROM reservations WHERE clientId = ?
  `).get(Number(clientId));
  return { stays: Number(row.stays) || 0, devis: Number(row.devis) || 0 };
}

function moveClient(db, fromId, toId) {
  return db.prepare('UPDATE reservations SET clientId = ? WHERE clientId = ?').run(Number(toId), Number(fromId)).changes;
}

module.exports = { staysOf, stayBathsOf, countOf, moveClient };
