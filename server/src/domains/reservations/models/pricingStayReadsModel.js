// What the pricing reads of the stays and their lines, which sit above it: the reservations domain answers through the pricing's
// `reservations` port, wired by `db/bootstrap.js` (specs/tech/owner-read-views.md, rule 6). Same statements as the pricing models ran.

function stayRow(database, reservationId) {
  return database.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(reservationId));
}

/** The stored lines of a stay with their rowid (`rid`), in the order the boot backfill stamps them. `notDepartureCharge` is the pricing's SQL filter of the custom lines. */
function listStayLinesWithRowid(database, reservationId, notDepartureCharge) {
  return {
    options: database.prepare('SELECT rowid AS rid, * FROM reservation_options WHERE reservationId = ? ORDER BY rowid').all(reservationId),
    resources: database.prepare('SELECT rowid AS rid, * FROM reservation_resources WHERE reservationId = ? ORDER BY rowid').all(reservationId),
    custom: database.prepare(`SELECT rowid AS rid, * FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge} ORDER BY sortOrder, id`).all(reservationId),
  };
}

/** The cents of the lines of a stay that are not offered, options + resources + custom lines. */
function sumPricedExtrasCents(database, reservationId, notDepartureCharge) {
  return database.prepare(`SELECT
      COALESCE((SELECT SUM(CAST(ROUND(totalPrice * 100) AS INTEGER)) FROM reservation_options WHERE reservationId = ? AND COALESCE(offered, 0) = 0), 0)
    + COALESCE((SELECT SUM(CAST(ROUND(totalPrice * 100) AS INTEGER)) FROM reservation_resources WHERE reservationId = ? AND COALESCE(offered, 0) = 0), 0)
    + COALESCE((SELECT SUM(CAST(ROUND(amount * 100) AS INTEGER)) FROM reservation_custom_options WHERE reservationId = ? AND COALESCE(offered, 0) = 0${notDepartureCharge}), 0) AS total`)
    .get(reservationId, reservationId, reservationId).total;
}

function bucketAmountsOf(database, reservationId) {
  return database.prepare('SELECT depositAmount, balanceAmount, complementAmount, endOfStayComplementAmount FROM reservations WHERE id = ?')
    .get(Number(reservationId));
}

function taxOnArrivalOfStay(database, taxOnArrivalFragment, reservationId) {
  return database.prepare(`SELECT ${taxOnArrivalFragment} AS onArrival FROM reservations r WHERE r.id = ?`).get(reservationId);
}

function storedFreezeRow(database, reservationId) {
  return database.prepare(`
    SELECT id, touristTaxInComplement, touristTaxDeclaredAt, touristTaxFrozenAt,
           balancePaid, complementPaid
    FROM reservations WHERE id = ?
  `).get(reservationId);
}

function stayTaxFacts(database, reservationId) {
  return database.prepare('SELECT touristTaxTotal, startDate, endDate FROM reservations WHERE id = ?').get(Number(reservationId));
}

module.exports = { stayRow, listStayLinesWithRowid, sumPricedExtrasCents, bucketAmountsOf, taxOnArrivalOfStay, storedFreezeRow, stayTaxFacts };
