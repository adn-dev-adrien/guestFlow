// The reads of finance/models/prepaidReceipts.js.

function stayRow(database, id) {
  return database.prepare('SELECT * FROM read_reservations WHERE id = ?').get(Number(id));
}

function isReconciled(database, stayId, ledgerKey) {
  return Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bank_reconciliation_lines'").get()
    && database.prepare('SELECT 1 FROM bank_reconciliation_lines WHERE reservationId = ? AND ledgerKey = ? LIMIT 1').get(Number(stayId), ledgerKey));
}

module.exports = { stayRow, isReconciled };
