// Reads and queue writes of the site quote mail (emails/utils/siteQuoteMail.js).

function devisRow(db, devisId) {
  return db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(Number(devisId));
}

function clientRow(db, clientId) {
  return db.prepare('SELECT * FROM read_clients WHERE id = ?').get(clientId);
}

function sentToAddressLastDay(db, stableKey, address) {
  return Number(db.prepare(`
    SELECT COUNT(*) AS n FROM email_log l JOIN email_templates t ON t.id = l.templateId
     WHERE t.stableKey = ? AND l.status = 'sent' AND l.channel IN ('smtp', 'simulated') AND lower(trim(l.recipientEmail)) = ? AND l.sentAt >= datetime('now', '-1 day')
  `).get(stableKey, address).n);
}

function pruneGoneDevis(db, templateId, today) {
  return db.prepare(`
    DELETE FROM email_manual_queue WHERE templateId = ? AND reservationId IN (
      SELECT id FROM read_reservations WHERE kind = 'devis'
         AND (convertedReservationId IS NOT NULL OR validUntil IS NULL OR date(validUntil) < date(?)
              OR COALESCE(devisStatus, 'draft') IN ('sent', 'accepted')))
  `).run(templateId, today).changes;
}

function removeFromQueueStatement(db) {
  return db.prepare('DELETE FROM email_manual_queue WHERE templateId = ? AND reservationId = ?');
}

function queuedDevis(db, templateId) {
  return db.prepare("SELECT r.* FROM email_manual_queue q JOIN read_reservations r ON r.id = q.reservationId WHERE q.templateId = ? AND r.kind = 'devis'").all(templateId);
}

module.exports = { devisRow, clientRow, sentToAddressLastDay, pruneGoneDevis, removeFromQueueStatement, queuedDevis };
