/**
 * SQL moved out of server/src/domains/reservations/utils/extraSale.js (specs/tech/architecture-boundaries.md rule 6): one function per statement,
 * same text, the database as first argument.
 */

const LINE_LABEL_SQL = {
  reservation_options: 'SELECT o.title AS label FROM reservation_options ro JOIN options o ON o.id = ro.optionId WHERE ro.lineId = ?',
  reservation_resources: 'SELECT r.name AS label FROM reservation_resources rr JOIN resources r ON r.id = rr.resourceId WHERE rr.lineId = ?',
  reservation_custom_options: 'SELECT description AS label FROM reservation_custom_options WHERE lineId = ?',
};

function findStayWindow(db, reservationId) {
  return db.prepare('SELECT propertyId, startDate, endDate, checkInTime, checkOutTime FROM reservations WHERE id = ?').get(reservationId);
}

function findResourceById(db, id) {
  return db.prepare('SELECT * FROM resources WHERE id = ?').get(id);
}

function findStayPropertyId(db, id) {
  return db.prepare('SELECT propertyId FROM reservations WHERE id = ?').get(id);
}

function findComplementAmountOverride(db, id) {
  return db.prepare('SELECT complementAmountOverride FROM reservations WHERE id = ?').get(id);
}

function findArrivalCollectionFlags(db, id) {
  return db.prepare('SELECT complementPaid, complementPaidCash, checkInDone, arrivalSasDoneAt FROM reservations WHERE id = ?').get(id);
}

function listSoldLinesOfArticle(db, table, column, reservationId, articleId) {
  return db.prepare(`SELECT quantity, unitPrice FROM ${table} WHERE reservationId = ? AND ${column} = ? ORDER BY lineId`).all(reservationId, articleId);
}

function findMidStaySettledNotes(db, id) {
  return db.prepare('SELECT midStaySettledNotes FROM reservations WHERE id = ?').get(id);
}

function updateMidStaySettledNotes(db, notesJson, id) {
  return db.prepare("UPDATE reservations SET midStaySettledNotes = ?, updatedAt = datetime('now') WHERE id = ?").run(notesJson, id);
}

function findOptionTitleOfLine(db, lineId) {
  return db.prepare(`SELECT o.title AS label FROM reservation_options ro JOIN options o ON o.id = ro.optionId WHERE ro.lineId = ?`).get(lineId);
}

function findEndOfStayCollectionFlags(db, id) {
  return db.prepare('SELECT endOfStayComplementPaid, endOfStayComplementPaidCash FROM reservations WHERE id = ?').get(id);
}

function clearCheckInDone(db, id) {
  return db.prepare("UPDATE reservations SET checkInDone = 0, updatedAt = datetime('now') WHERE id = ?").run(id);
}

function listDepartureLineIds(db, table, reservationId) {
  return db.prepare(`SELECT lineId FROM ${table} WHERE reservationId = ? AND collectAt = 'departure'`).all(reservationId);
}

function moveLineToArrival(db, table, lineId) {
  return db.prepare(`UPDATE ${table} SET collectAt = 'arrival', inComplement = 1 WHERE lineId = ?`).run(lineId);
}

function findLineLabel(db, table, lineId) {
  return db.prepare(LINE_LABEL_SQL[table]).get(lineId);
}

function clearArrivalExtrasBaseline(db, id) {
  return db.prepare("UPDATE reservations SET arrivalExtrasBaseline = NULL, updatedAt = datetime('now') WHERE id = ?").run(id);
}

module.exports = {
  LINE_LABEL_TABLES: Object.keys(LINE_LABEL_SQL),
  findStayWindow,
  findResourceById,
  findStayPropertyId,
  findComplementAmountOverride,
  findArrivalCollectionFlags,
  listSoldLinesOfArticle,
  findMidStaySettledNotes,
  updateMidStaySettledNotes,
  findOptionTitleOfLine,
  findEndOfStayCollectionFlags,
  clearCheckInDone,
  listDepartureLineIds,
  moveLineToArrival,
  findLineLabel,
  clearArrivalExtrasBaseline,
};
