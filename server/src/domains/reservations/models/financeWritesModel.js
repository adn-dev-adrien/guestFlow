// The reservation writes of the finance models (platform penalties, tourist-tax declarations, platform statements, VAT regime
// switches). The caller keeps its transaction; each function is one statement (or a factory for one prepared statement).

function setPlatformPenaltyAmount(database, amount, reservationId) {
  database.prepare("UPDATE reservations SET platformPenaltyAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(amount, reservationId);
}

function setTouristTaxMissingAcknowledgedAt(database, at, id) {
  database.prepare('UPDATE reservations SET touristTaxMissingAcknowledgedAt = ? WHERE id = ?').run(at, id);
}

function setAddedGuestsDeclared(database, declared, id) {
  database.prepare(`UPDATE reservations SET touristTaxAddedGuestsDeclaredAt = ${declared ? "COALESCE(touristTaxAddedGuestsDeclaredAt, datetime('now'))" : 'NULL'}, updatedAt = datetime('now') WHERE id = ?`).run(id);
}

function setDeclaredRow(database, json, id) {
  database.prepare('UPDATE reservations SET touristTaxDeclaredRow = ? WHERE id = ?').run(json, id);
}

function stampDeclaredAt(database, id) {
  database.prepare("UPDATE reservations SET touristTaxDeclaredAt = COALESCE(touristTaxDeclaredAt, datetime('now')), updatedAt = datetime('now') WHERE id = ?").run(id);
}

function setDeclaredWithAddedAmount(database, amount, id) {
  database.prepare('UPDATE reservations SET touristTaxDeclaredWithAddedAmount = ? WHERE id = ?').run(amount, id);
}

function clearDeclaredAt(database, id) {
  database.prepare("UPDATE reservations SET touristTaxDeclaredAt = NULL, updatedAt = datetime('now') WHERE id = ?").run(id);
}

function clearDeclaredRow(database, id) {
  database.prepare('UPDATE reservations SET touristTaxDeclaredRow = NULL, touristTaxAddedGuestsDeclaredAt = NULL WHERE id = ?').run(id);
}

function clearDeclaredWithAddedAmount(database, id) {
  database.prepare('UPDATE reservations SET touristTaxDeclaredWithAddedAmount = NULL, touristTaxAddedGuestsDeclaredAt = NULL WHERE id = ?').run(id);
}

function setArrivalExtrasBaseline(database, baseline, id) {
  database.prepare('UPDATE reservations SET arrivalExtrasBaseline = ? WHERE id = ?').run(baseline, id);
}

function applyStatementColumns(database, assignments, params) {
  database.prepare(`UPDATE reservations SET ${assignments}, updatedAt = CURRENT_TIMESTAMP WHERE id = @id`).run(params);
}

function addHistory(database, reservationId, eventType, changedFieldsJson) {
  database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)').run(reservationId, eventType, changedFieldsJson);
}

function insertHistoryStatement(db) {
  return db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)');
}

function writeColumns(db, columns, values, id) {
  db.prepare(`UPDATE reservations SET ${columns.map((c) => `${c} = ?`).join(', ')}, updatedAt = datetime('now') WHERE id = ?`).run(...values, id);
}

function setVatPeriodOfIds(db, placeholders, periodId, ids) {
  db.prepare(`UPDATE reservations SET vatPeriodId = ? WHERE id IN (${placeholders})`).run(periodId, ...ids);
}

function putVatPeriodStatement(db) {
  return db.prepare('UPDATE reservations SET vatPeriodId = ? WHERE id = ?');
}

function moveDevisVatPeriod(db, previousId, targetId) {
  db.prepare("UPDATE reservations SET vatPeriodId = ? WHERE vatPeriodId = ? AND kind = 'devis'").run(previousId, targetId);
}

module.exports = {
  setPlatformPenaltyAmount, setTouristTaxMissingAcknowledgedAt, setAddedGuestsDeclared, setDeclaredRow, stampDeclaredAt,
  setDeclaredWithAddedAmount, clearDeclaredAt, clearDeclaredRow, clearDeclaredWithAddedAmount, setArrivalExtrasBaseline,
  applyStatementColumns, addHistory, insertHistoryStatement, writeColumns, setVatPeriodOfIds, putVatPeriodStatement, moveDevisVatPeriod,
};
