/**
 * SQL moved out of server/src/domains/devis/models/devisModel.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function updateReservationsDepositAmount(db, depositAmount, pa1, balanceAmount, pa3, stampValidUntil, id) {
  return db.prepare(`UPDATE reservations SET depositAmount = ?, depositDueDate = ?, balanceAmount = ?, balanceDueDate = ?,
          validUntil = COALESCE(validUntil, ?), updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'`).run(depositAmount, pa1, balanceAmount, pa3, stampValidUntil, id);
}

function updateReservationsPlatform(db, id) {
  return db.prepare("UPDATE reservations SET platform = 'direct', updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'").run(id);
}

function updateReservationsJoin(db, join, ...args) {
  return db.prepare(`UPDATE reservations SET ${join} WHERE id = ? AND kind = 'devis'`).run(...args);
}

function updateReservationsQuoteOfferSnapshot(db, json, id) {
  return db.prepare("UPDATE reservations SET quoteOfferSnapshot = ? WHERE id = ? AND kind = 'devis'").run(json, id);
}

function insertReservationHistory(db, devisId, eventType, json) {
  return db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)').run(devisId, eventType, json);
}

function updateReservationsDevisStatus(db, next, id) {
  return db.prepare("UPDATE reservations SET devisStatus = ?, updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'").run(next, id);
}

function updateReservationsPublicUpdatedAfterSendAt(db, id) {
  return db.prepare("UPDATE reservations SET publicUpdatedAfterSendAt = NULL WHERE id = ? AND kind = 'devis'").run(id);
}

function insertReservations(db, names, join, ...names2) {
  return db.prepare(`INSERT INTO reservations (${names}) VALUES (${join})`).run(...names2);
}

function updateReservationsJoin2(db, join, ...args) {
  return db.prepare(`UPDATE reservations SET ${join}, updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'`).run(...args);
}

function updateReservationsNotes(db, notes, numId) {
  return db.prepare("UPDATE reservations SET notes = ?, updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'").run(notes, numId);
}

function updateReservationsPublicUpdatedAfterSendAt2(db, sqliteNow, numId) {
  return db.prepare("UPDATE reservations SET publicUpdatedAfterSendAt = ? WHERE id = ? AND kind = 'devis'").run(sqliteNow, numId);
}

function updateReservationsOperatorSeenAt(db, sqliteNow, id) {
  return db.prepare("UPDATE reservations SET operatorSeenAt = ? WHERE id = ? AND kind = 'devis' AND operatorSeenAt IS NULL").run(sqliteNow, id);
}

function deleteReservationsByIdAndKind(db, numId) {
  return db.prepare("DELETE FROM reservations WHERE id = ? AND kind = 'devis'").run(numId);
}

function updateReservationsJoin3(db, join, ...args) {
  return db.prepare(`UPDATE reservations SET ${join} WHERE id = ?`).run(...args);
}

function insertReservations2(db, propertyId, clientId, startDate, endDate, adults, children, teens, babies, singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, totalPrice, touristTaxRate, touristTaxTotal, discountPercent, customPrice, finalPrice, depositAmount, depositDueDate, balanceAmount, balanceDueDate, cautionAmount, notes) {
  return db.prepare(`
        INSERT INTO reservations (
          kind, propertyId, clientId, startDate, endDate, adults, children, teens, babies,
          singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform,
          totalPrice, touristTaxRate, touristTaxTotal, discountPercent, customPrice, finalPrice,
          depositAmount, depositDueDate, depositPaid, balanceAmount, balanceDueDate, balancePaid,
          cautionAmount, notes, sourceType
        ) VALUES ('reservation', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?, 'manual')
      `).run(propertyId, clientId, startDate, endDate, adults, children, teens, babies, singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, totalPrice, touristTaxRate, touristTaxTotal, discountPercent, customPrice, finalPrice, depositAmount, depositDueDate, balanceAmount, balanceDueDate, cautionAmount, notes);
}

function updateReservationsComplementAmount(db, proven, reservationId) {
  return db.prepare('UPDATE reservations SET complementAmount = ? WHERE id = ?').run(proven, reservationId);
}

function updateReservationsDevisStatus2(db, reservationId, numId) {
  return db.prepare("UPDATE reservations SET devisStatus = 'converted', convertedReservationId = ?, updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'").run(reservationId, numId);
}

function prepareInsertReservationHistory(db) {
  return db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields, createdAt) VALUES (?, ?, ?, ?)');
}

function insertReservations3(db, devisNumber, propertyId, clientId, startDate, endDate, adults, children, teens, babies, singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, devisChannelOf, totalPrice, touristTaxRate, touristTaxTotal, discountPercent, customPrice, finalPrice, depositAmount, depositDueDate, balanceAmount, balanceDueDate, pa25, notes, validUntil, createdAt) {
  return db.prepare(`
        INSERT INTO reservations (
          kind, devisNumber, devisStatus, propertyId, clientId, startDate, endDate, adults, children, teens, babies,
          singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, totalPrice, touristTaxRate, touristTaxTotal,
          discountPercent, customPrice, finalPrice, depositAmount, depositDueDate, balanceAmount, balanceDueDate, cautionAmount, notes, validUntil, createdAt
        ) VALUES ('devis', ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(devisNumber, propertyId, clientId, startDate, endDate, adults, children, teens, babies, singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, devisChannelOf, totalPrice, touristTaxRate, touristTaxTotal, discountPercent, customPrice, finalPrice, depositAmount, depositDueDate, balanceAmount, balanceDueDate, pa25, notes, validUntil, createdAt);
}

module.exports = {
  updateReservationsDepositAmount,
  updateReservationsPlatform,
  updateReservationsJoin,
  updateReservationsQuoteOfferSnapshot,
  insertReservationHistory,
  updateReservationsDevisStatus,
  updateReservationsPublicUpdatedAfterSendAt,
  insertReservations,
  updateReservationsJoin2,
  updateReservationsNotes,
  updateReservationsPublicUpdatedAfterSendAt2,
  updateReservationsOperatorSeenAt,
  deleteReservationsByIdAndKind,
  updateReservationsJoin3,
  insertReservations2,
  updateReservationsComplementAmount,
  updateReservationsDevisStatus2,
  prepareInsertReservationHistory,
  insertReservations3,
};
