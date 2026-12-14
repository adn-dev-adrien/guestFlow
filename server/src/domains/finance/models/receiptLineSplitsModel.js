// The frozen line splits of a receipt (`receipt_line_splits`), written by utils/receiptLineSplits.js.

const TABLE = 'receipt_line_splits';

const hasTable = (db) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(TABLE));

function storedByDay(db, stayId) {
  return new Map(db.prepare(`SELECT paidDate, linesJson FROM ${TABLE} WHERE reservationId = ?`).all(stayId).map((row) => [row.paidDate, row.linesJson]));
}

function deleteDay(db, stayId, day) {
  return db.prepare(`DELETE FROM ${TABLE} WHERE reservationId = ? AND paidDate = ?`).run(stayId, day).changes;
}

function writeStatement(db) {
  return db.prepare(`INSERT INTO ${TABLE} (reservationId, paidDate, linesJson, frozenAt) VALUES (?, ?, ?, ?)
    ON CONFLICT (reservationId, paidDate) DO UPDATE SET linesJson = excluded.linesJson, frozenAt = excluded.frozenAt`);
}

module.exports = { TABLE, hasTable, storedByDay, deleteDay, writeStatement };
