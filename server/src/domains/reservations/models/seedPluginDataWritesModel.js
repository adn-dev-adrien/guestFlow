/**
 * SQL moved out of server/scripts/seed-plugin-data.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function insertReservations(db, propertyId, clientId, startDate, addDays, platform, addDays2, addDays3, pa7) {
  return db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, platform, kind, totalPrice, finalPrice,
        depositAmount, depositDueDate, balanceAmount, balanceDueDate, reservationNumber)
      VALUES (?, ?, ?, ?, 2, ?, 'reservation', 630, 630, 189, ?, 441, ?, ?)`).run(propertyId, clientId, startDate, addDays, platform, addDays2, addDays3, pa7);
}

function insertReservations2(db, propertyId, clientId, quoteStart, addDays, addDays2) {
  return db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, platform, kind, devisStatus, validUntil, totalPrice, finalPrice, depositAmount, balanceAmount)
    VALUES (?, ?, ?, ?, 2, 'direct', 'devis', 'sent', ?, 600, 600, 180, 420)`).run(propertyId, clientId, quoteStart, addDays, addDays2);
}

function insertReservationResources(db, id, resourceId, json) {
  return db.prepare(`INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, sessions)
    VALUES (?, ?, 1, 30, 1, 'per_hour', 30, ?)`).run(id, resourceId, json);
}

module.exports = {
  insertReservations,
  insertReservations2,
  insertReservationResources,
};
