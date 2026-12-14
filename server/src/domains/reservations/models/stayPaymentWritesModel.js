/**
 * Writes of the payment, settlement and ledger columns of `reservations` (payment links, paid lines, poll runner, settlements, prepaid receipts, ledger links, forced contributions).
 * Merged from the per-caller files of lot 5 (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function prepareInsertReservationHistory(db) {
  return db.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, 'update', ?)");
}

function updateReservationsColumn(db, column, pa0, id) {
  return db.prepare(`UPDATE reservations SET ${column} = ROUND(COALESCE(${column}, 0) - ?, 2) WHERE id = ?`).run(pa0, id);
}

function addToPaidColumn(db, column, pa0, id) {
  return db.prepare(`UPDATE reservations SET ${column} = ROUND(COALESCE(${column}, 0) + ?, 2) WHERE id = ?`).run(pa0, id);
}

function insertUpdateHistoryRow(db, value, json) {
  return db.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, 'update', ?)").run(value, json);
}

function updateReservationsBookingConflictAt(db, toISOString, reservationId) {
  return db.prepare('UPDATE reservations SET bookingConflictAt = ? WHERE id = ? AND bookingConflictAt IS NULL').run(toISOString, reservationId);
}

function updateReservationsSplitOffBooksAmount(db, splitOffBooksAmount, splitWaivedAmount, splitWaivedCashAmount, splitShortfallDue, id) {
  return db.prepare(`UPDATE reservations SET splitOffBooksAmount = ?, splitWaivedAmount = ?, splitWaivedCashAmount = ?, splitShortfallDue = ? WHERE id = ?`).run(splitOffBooksAmount, splitWaivedAmount, splitWaivedCashAmount, splitShortfallDue, id);
}

function updateReservationsSplitSoldeBooksShare(db, soldeBooksShareOf, id) {
  return db.prepare('UPDATE reservations SET splitSoldeBooksShare = ? WHERE id = ?').run(soldeBooksShareOf, id);
}

function insertHistoryRow(db, value, json) {
  return db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)').run(value, 'update', json);
}

function stampPaidCash(db, kind, flag, id) {
  return db.prepare(`UPDATE reservations SET ${kind}PaidCash = ? WHERE id = ?`).run(flag, id);
}

function updateReservationsArrivalPaymentGroup(db, serialiseGroup, id) {
  return db.prepare('UPDATE reservations SET arrivalPaymentGroup = ? WHERE id = ?').run(serialiseGroup, id);
}

function updateReservationsMidStaySettledNotes(db, json, id) {
  return db.prepare('UPDATE reservations SET midStaySettledNotes = ? WHERE id = ?').run(json, id);
}

function stampPaidDate(db, kind, date, id) {
  return db.prepare(`UPDATE reservations SET ${kind}PaidDate = ? WHERE id = ?`).run(date, id);
}

// The reservation writes of the prepaid receipts (finance/models/prepaidReceipts.js).

function addUpdateHistoryOfChange(database, reservationId, change) {
  database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)')
    .run(Number(reservationId), 'update', JSON.stringify([change]));
}

function flagBookingConflict(database, at, stayId) {
  database.prepare('UPDATE reservations SET bookingConflictAt = ? WHERE id = ? AND bookingConflictAt IS NULL').run(at, Number(stayId));
}

function resetDepositOverride(database, stayId) {
  database.prepare('UPDATE reservations SET depositAmountOverride = depositAmount WHERE id = ? AND depositAmount > 0').run(Number(stayId));
}

function clearPaidBucket(database, flag, date, stayId) {
  database.prepare(`UPDATE reservations SET ${flag} = 0, ${date} = NULL, updatedAt = datetime('now') WHERE id = ?`).run(Number(stayId));
}

// The reservation writes of a payment booked after a withdrawn link changed the amounts (finance/models/ledgerLinks.js).
// The caller owns the transaction; each function is one statement.

function setFullAmounts(database, deposit, balance, id) {
  database.prepare(`UPDATE reservations SET depositAmountOverride = ?, depositAmount = ?, balanceAmount = ?,
        updatedAt = datetime('now') WHERE id = ?`)
    .run(deposit, deposit, balance, id);
}

function setDepositAmounts(database, paidAmount, balance, id) {
  database.prepare(`UPDATE reservations SET depositAmountOverride = ?, depositAmount = ?, balanceAmount = ?,
        depositDisabled = 0, updatedAt = datetime('now') WHERE id = ?`)
    .run(paidAmount, paidAmount, balance, id);
}

function setComplementAmount(database, amount, id) {
  database.prepare("UPDATE reservations SET complementAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(amount, id);
}

function setBalanceAmount(database, amount, id) {
  database.prepare("UPDATE reservations SET balanceAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(amount, id);
}

function addUpdateHistoryOfChanges(database, id, changes) {
  database.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, 'update', ?)")
    .run(id, JSON.stringify(changes));
}

function setComplementPaid(database, paid, date, cash, id) {
  database.prepare("UPDATE reservations SET complementPaid = ?, complementPaidDate = ?, complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
    .run(paid, date, cash, id);
}

function updateReservationOptionsColName(db, colName, reservationId) {
  return db.prepare(`UPDATE reservation_options SET ${colName} = NULL WHERE reservationId = ?`).run(reservationId);
}

function updateReservationCustomOptionsColName(db, colName, reservationId) {
  return db.prepare(`UPDATE reservation_custom_options SET ${colName} = NULL WHERE reservationId = ?`).run(reservationId);
}

function updateReservationResourcesColName(db, colName, reservationId) {
  return db.prepare(`UPDATE reservation_resources SET ${colName} = NULL WHERE reservationId = ?`).run(reservationId);
}

function updateReservationsReservationCol(db, reservationCol, reservationTaxCol, reservationId) {
  return db.prepare(`UPDATE reservations SET ${reservationCol} = NULL, ${reservationTaxCol} = NULL WHERE id = ?`).run(reservationId);
}

function prepareUpdateReservationCustomOptionsAcompteContribTtc(db) {
  return db.prepare('UPDATE reservation_custom_options SET acompteContribTtc = ? WHERE reservationId = ? AND id = ?');
}

function updateReservationsAccommodationAcompteContribTtc(db, accommodation, tax, id) {
  return db.prepare(`
    UPDATE reservations SET accommodationAcompteContribTtc = ?, touristTaxAcompteContribTtc = ? WHERE id = ?
  `).run(accommodation, tax, id);
}

function prepareUpdateReservationCustomOptionsSoldeContribTtc(db) {
  return db.prepare('UPDATE reservation_custom_options SET soldeContribTtc = ? WHERE reservationId = ? AND id = ?');
}

function updateReservationsAccommodationSoldeContribTtc(db, accommodation, tax, id) {
  return db.prepare(`
    UPDATE reservations SET accommodationSoldeContribTtc = ?, touristTaxSoldeContribTtc = ? WHERE id = ?
  `).run(accommodation, tax, id);
}

function writeAccommodationAcompteContrib(db, accommodation, id) {
  return db.prepare('UPDATE reservations SET accommodationAcompteContribTtc = ?, touristTaxAcompteContribTtc = 0 WHERE id = ?').run(accommodation, id);
}

function writeAccommodationSoldeContrib(db, accommodation, tax, id) {
  return db.prepare('UPDATE reservations SET accommodationSoldeContribTtc = ?, touristTaxSoldeContribTtc = ? WHERE id = ?').run(accommodation, tax, id);
}

module.exports = {
  prepareInsertReservationHistory,
  updateReservationsColumn,
  addToPaidColumn,
  insertUpdateHistoryRow,
  updateReservationsBookingConflictAt,
  updateReservationsSplitOffBooksAmount,
  updateReservationsSplitSoldeBooksShare,
  insertHistoryRow,
  stampPaidCash,
  updateReservationsArrivalPaymentGroup,
  updateReservationsMidStaySettledNotes,
  stampPaidDate,
  addUpdateHistoryOfChange,
  flagBookingConflict,
  resetDepositOverride,
  clearPaidBucket,
  setFullAmounts,
  setDepositAmounts,
  setComplementAmount,
  setBalanceAmount,
  addUpdateHistoryOfChanges,
  setComplementPaid,
  updateReservationOptionsColName,
  updateReservationCustomOptionsColName,
  updateReservationResourcesColName,
  updateReservationsReservationCol,
  prepareUpdateReservationCustomOptionsAcompteContribTtc,
  updateReservationsAccommodationAcompteContribTtc,
  prepareUpdateReservationCustomOptionsSoldeContribTtc,
  updateReservationsAccommodationSoldeContribTtc,
  writeAccommodationAcompteContrib,
  writeAccommodationSoldeContrib,
};
