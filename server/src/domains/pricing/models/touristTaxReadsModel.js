// The reads and the fall-entry writes behind the tourist-tax journal (utils/touristTaxFall.js, touristTaxFallBooking.js,
// touristTaxBooksHeld.js). `tourist_tax_fall_entries` is pricing's own table.

function stayRow(db, reservationId) {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(reservationId));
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
  stayRow, installmentPaidRows, fallEntriesOfDay, insertFallEntry, deleteFallEntry, setFallEntryAmount,
};
