// The reads and the fall-entry writes behind the tourist-tax journal (utils/touristTaxFall.js, touristTaxFallBooking.js,
// touristTaxBooksHeld.js). `tourist_tax_fall_entries` is pricing's own table.

function hasColumn(db, table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}

function freedRefundRows(db, absorbed, scopeSql, reservationId) {
  return db.prepare(`SELECT COALESCE(rl.quantity, 0) AS quantity, rl.amountTtc AS amountTtc, ${absorbed} AS absorbed
        FROM reservation_refund_lines rl JOIN reservation_refunds rf ON rf.id = rl.refundId
       WHERE rf.reservationId = ? AND rl.lineKey = 'touristTax' AND ${scopeSql}`).all(Number(reservationId));
}

function refundLinesTotal(db, totalSql, id) {
  return db.prepare(`SELECT ${totalSql} AS total`).get(id).total;
}

function fallBookedTotal(db, id) {
  return db.prepare('SELECT COALESCE(SUM(amountCents), 0) AS total FROM tourist_tax_fall_entries WHERE reservationId = ?').get(id).total;
}

function stayTaxRow(db, reservationId) {
  return db.prepare('SELECT touristTaxTotal, startDate, endDate FROM reservations WHERE id = ?').get(Number(reservationId));
}

function stayRow(db, reservationId) {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(reservationId));
}

function hasInternalTender(db, reservationId) {
  return Boolean(db.prepare(`SELECT 1 FROM payment_tenders t JOIN payment_settlements s ON s.id = t.settlementId
      WHERE s.reservationId = ? AND t.internal = 1 LIMIT 1`).get(Number(reservationId)));
}

function tenderRows(db, reservationId) {
  return db.prepare(`SELECT settlementId, method, amountCents, internal, source, ref, label FROM payment_tenders
      WHERE settlementId IN (SELECT id FROM payment_settlements WHERE reservationId = ?) ORDER BY settlementId, position`).all(Number(reservationId));
}

function settlementRows(db, reservationId) {
  return db.prepare('SELECT * FROM payment_settlements WHERE reservationId = ? ORDER BY id').all(Number(reservationId));
}

function installmentPaidRows(db, reservationId) {
  return db.prepare('SELECT paid, paidSplit FROM reservation_installments WHERE reservationId = ?').all(Number(reservationId));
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

module.exports = {
  hasColumn, freedRefundRows, refundLinesTotal, fallBookedTotal, stayTaxRow, stayRow, hasInternalTender, tenderRows, settlementRows,
  installmentPaidRows, fallEntriesOfDay, insertFallEntry, deleteFallEntry, setFallEntryAmount,
};
