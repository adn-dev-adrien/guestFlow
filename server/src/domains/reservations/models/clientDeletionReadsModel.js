// What the clients' delete guard reads of the stays and the compensations of a cancelled stay, which sit above the clients: the
// reservations domain answers through the clients' `clientStays` port, wired by `db/bootstrap.js` (specs/tech/owner-read-views.md,
// rule 6). Same statements as `clients/models/deletionGuardModel.js` ran.

function listReservationsByKindAndConvertedReservationId(db, placeholders, ...base) {
  return db.prepare(`SELECT id FROM reservations WHERE kind = 'devis' AND convertedReservationId IN (${placeholders})`).all(...base);
}

function findReservationsById(db, placeholders, ...all) {
  return db.prepare(`SELECT 1 FROM reservations WHERE id IN (${placeholders})
      AND COALESCE(cautionReceived, 0) = 1 AND COALESCE(cautionReturned, 0) = 0 LIMIT 1`).get(...all);
}

function listReservationsByColumn(db, column, value) {
  return db.prepare(`SELECT id FROM reservations WHERE ${column} = ?`).all(value);
}

function findReservationsPaidFlag(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservations WHERE id IN (${marks})
                  AND (depositPaid = 1 OR balancePaid = 1 OR complementPaid = 1 OR endOfStayComplementPaid = 1)`).get(...ids);
}

function findCancellationCompensations(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM cancellation_compensations WHERE reservationId IN (${marks})`).get(...ids);
}

function findReservationsSettledNotes(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservations WHERE id IN (${marks})
                  AND midStaySettledNotes IS NOT NULL AND trim(midStaySettledNotes) NOT IN ('', '[]')`).get(...ids);
}

function findCancelledReservations(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservations WHERE id IN (${marks}) AND kind = 'cancelled'`).get(...ids);
}

function findSupersededReservations(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservations WHERE id IN (${marks}) AND kind = 'superseded'`).get(...ids);
}

function listConvertedDevisAmong(db, marks, ids) {
  return db.prepare(`SELECT r.id FROM reservations r WHERE r.id IN (${marks}) AND r.kind = 'devis' AND r.convertedReservationId IS NOT NULL`)
    .all(...ids).map((row) => row.id);
}

module.exports = {
  listReservationsByKindAndConvertedReservationId,
  findReservationsById,
  listReservationsByColumn,
  findReservationsPaidFlag,
  findCancellationCompensations,
  findReservationsSettledNotes,
  findCancelledReservations,
  findSupersededReservations,
  listConvertedDevisAmong,
};
