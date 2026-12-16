// The reads and the fall-entry writes behind the tourist-tax journal (utils/touristTaxFall.js, touristTaxFallBooking.js,
// touristTaxBooksHeld.js). `tourist_tax_fall_entries` is pricing's own table.

function stayRow(db, reservationId) {
  return require('../ports/reservations').stayRow(db, reservationId);
}

function installmentPaidRows(db, reservationId) {
  return require('../ports/payments').installmentPaidRows(db, reservationId);
}

function fallEntriesOfDay(db, reservationId, today) {
  return db.prepare('SELECT id, amountCents FROM tourist_tax_fall_entries WHERE reservationId = ? AND entryDate = ? ORDER BY id').all(Number(reservationId), today);
}

function insertFallEntry(db, reservationId, today, amount) {
  db.prepare('INSERT INTO tourist_tax_fall_entries (reservationId, entryDate, amountCents) VALUES (?, ?, ?)').run(Number(reservationId), today, amount);
}

function deleteFallEntry(db, id) {
  db.prepare('DELETE FROM tourist_tax_fall_entries WHERE id = ?').run(id);
}

function setFallEntryAmount(db, id, total) {
  db.prepare('UPDATE tourist_tax_fall_entries SET amountCents = ? WHERE id = ?').run(total, id);
}

function tableColumns(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

// `absorbedSql` and `scopeSql` are the fragments utils/touristTaxFall.js builds (the register's refund scope).
function refundLinesFreeingNights(db, absorbedSql, scopeFragment, reservationId) {
  return db.prepare(`SELECT COALESCE(rl.quantity, 0) AS quantity, rl.amountTtc AS amountTtc, ${absorbedSql} AS absorbed
        FROM reservation_refund_lines rl JOIN reservation_refunds rf ON rf.id = rl.refundId
       WHERE rf.reservationId = ? AND rl.lineKey = 'touristTax' AND ${scopeFragment}`).all(Number(reservationId));
}

function refundLinesTotal(db, totalFragment, reservationId) {
  return db.prepare(`SELECT ${totalFragment} AS total`).get(reservationId);
}

function fallBookedTotal(db, reservationId) {
  return db.prepare('SELECT COALESCE(SUM(amountCents), 0) AS total FROM tourist_tax_fall_entries WHERE reservationId = ?').get(reservationId);
}

function stayTaxFacts(db, reservationId) {
  return require('../ports/reservations').stayTaxFacts(db, reservationId);
}

function hasInternalTender(db, reservationId) {
  return require('../ports/payments').hasInternalTender(db, reservationId);
}

function soldeTendersOf(db, reservationId) {
  return require('../ports/payments').soldeTendersOf(db, reservationId);
}

function settlementsOf(db, reservationId) {
  return require('../ports/payments').settlementsOf(db, reservationId);
}

module.exports = {
  tableColumns, refundLinesFreeingNights, refundLinesTotal, fallBookedTotal, stayTaxFacts, hasInternalTender, soldeTendersOf, settlementsOf,
  stayRow, installmentPaidRows, fallEntriesOfDay, insertFallEntry, deleteFallEntry, setFallEntryAmount,
};
