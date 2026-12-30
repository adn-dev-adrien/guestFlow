/**
 * The iCal stays nobody filled an hour after the calendar brought them (specs/platforms/mail-intake-on-ical-arrival.md
 * rule 7): not cancelled, not over, never saved by the operator, no platform amount, and not acknowledged (rule 10).
 */

function listUnfilledIcalStays(db, today) {
  return db.prepare(`
    SELECT r.id AS reservationId, r.platform, p.name AS propertyName, r.startDate, r.endDate,
           datetime(r.createdAt) <= datetime('now', '-1 day') AS canAcknowledge
      FROM reservations r JOIN read_properties p ON p.id = r.propertyId
     WHERE r.kind = 'reservation' AND r.sourceType = 'ical' AND r.cancelledAt IS NULL AND r.supersededAt IS NULL
       AND r.endDate >= ? AND datetime(r.createdAt) <= datetime('now', '-1 hour')
       AND COALESCE(r.icalSyncLocked, 0) = 0 AND (r.platformGrossAmount IS NULL OR r.platformGrossAmount = '')
       AND r.id NOT IN (SELECT reservationId FROM unfilled_stay_acknowledgements)
     ORDER BY r.startDate, r.id
  `).all(today).map((row) => ({ ...row, canAcknowledge: Boolean(row.canAcknowledge) }));
}

const isAcknowledged = (db, reservationId) => Boolean(db.prepare('SELECT 1 FROM unfilled_stay_acknowledgements WHERE reservationId = ?').get(reservationId));

function acknowledgeUnfilledStay(db, reservationId) {
  db.prepare("INSERT OR IGNORE INTO unfilled_stay_acknowledgements (reservationId, acknowledgedAt) VALUES (?, datetime('now'))").run(reservationId);
}

module.exports = { listUnfilledIcalStays, isAcknowledged, acknowledgeUnfilledStay };
