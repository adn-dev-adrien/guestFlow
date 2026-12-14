// Writes of the catalogue's extra sales and option cards on the reservation tables (rule 5: the owner holds the statement).

function setCardOccurrences(database, row, reservationId, optionId, json) {
  database.prepare(`UPDATE reservation_options SET cardOccurrences = ? WHERE ${row.lineId != null ? 'lineId = ?' : 'reservationId = ? AND optionId = ?'}`)
    .run(json, ...(row.lineId != null ? [row.lineId] : [Number(reservationId), Number(optionId)]));
}

function setMidStaySettledNotes(db, reservationId, json) {
  db.prepare("UPDATE reservations SET midStaySettledNotes = ?, updatedAt = datetime('now') WHERE id = ?").run(json, Number(reservationId));
}

function setArrivalExtrasBaseline(db, reservationId, json) {
  db.prepare("UPDATE reservations SET arrivalExtrasBaseline = ?, updatedAt = datetime('now') WHERE id = ?").run(json, Number(reservationId));
}

function setCustomOptionQuantity(db, reservationId, lineId, quantity) {
  db.prepare('UPDATE reservation_custom_options SET quantity = ? WHERE reservationId = ? AND lineId = ?').run(quantity, Number(reservationId), lineId);
}

function setCustomOptionFulfilmentRef(db, reservationId, lineId, ref) {
  db.prepare('UPDATE reservation_custom_options SET fulfilmentRef = ? WHERE reservationId = ? AND lineId = ?').run(ref, Number(reservationId), lineId);
}

module.exports = { setCardOccurrences, setMidStaySettledNotes, setArrivalExtrasBaseline, setCustomOptionQuantity, setCustomOptionFulfilmentRef };
