// The statements behind the tourist-tax freeze decision (utils/touristTaxFreeze.js): run on the handle they are given, never
// opened or wrapped here. The SQL routing fragments (`taxOnArrivalSql`) are built by the util and passed in.

function reservationColumns(database) {
  return database.prepare('PRAGMA table_info(reservations)').all();
}

function taxOnArrivalOfStay(db, taxOnArrivalFragment, reservationId) {
  return db.prepare(`SELECT ${taxOnArrivalFragment} AS onArrival FROM reservations r WHERE r.id = ?`).get(reservationId);
}

function taxOnArrivalOfPlatform(db, taxOnArrivalFragment, platform) {
  return db.prepare(`SELECT ${taxOnArrivalFragment} AS onArrival FROM (SELECT 0 AS touristTaxInComplement, ? AS platform) r`).get(platform);
}

function installmentPlanOf(db, reservationId) {
  return db.prepare('SELECT id, paid, paidSplit FROM reservation_installments WHERE reservationId = ?').all(reservationId);
}

function storedFreezeRow(database, reservationId) {
  return database.prepare(`
    SELECT id, touristTaxInComplement, touristTaxDeclaredAt, touristTaxFrozenAt,
           balancePaid, complementPaid
    FROM reservations WHERE id = ?
  `).get(reservationId);
}

module.exports = { reservationColumns, taxOnArrivalOfStay, taxOnArrivalOfPlatform, installmentPlanOf, storedFreezeRow };
