// Small reads the finance utils and controllers run on neighbouring tables.

function stayRow(database, id) {
  return database.prepare('SELECT * FROM read_reservations WHERE id = ?').get(Number(id));
}

function pluginSettingRows(db, pluginId) {
  return db.prepare('SELECT key, value FROM plugin_settings WHERE plugin_id = ?').all(pluginId);
}

function refundTablesReady(db) {
  return db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('refund_obligations', 'reservation_refunds')").get().n === 2;
}

function cashReturned(db, column, reservationId) {
  return Number(db.prepare(`SELECT COALESCE(SUM(${column}), 0) AS cents FROM refund_obligations o
    JOIN reservation_refunds r ON o.settledBy = 'refund:' || r.id
    WHERE o.reservationId = ? AND o.origin = 'lineLowered' AND o.status = 'settled' AND r.method = 'internal'`).get(reservationId).cents);
}

function articleLineRows(database, table, field, reservationId) {
  return database.prepare(`SELECT lineId, ${field}, orderRef FROM read_${table} WHERE reservationId = ?`).all(reservationId);
}

function customLineRows(database, reservationId, like) {
  return database.prepare("SELECT description, 1 AS isCustom FROM read_reservation_custom_options WHERE reservationId = ? AND orderRef LIKE 'order:%' AND orderRef LIKE ?").all(reservationId, like);
}

module.exports = {
  stayRow, pluginSettingRows, refundTablesReady, cashReturned, articleLineRows, customLineRows,
};
