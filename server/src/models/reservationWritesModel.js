/**
 * Reservation writes that plugins ask of the core (specs/tech/architecture-boundaries.md rules 5 and 7): the reservation
 * owner's SQL on `reservations`, `reservation_history`, `reservation_nights` and `reservation_resources`, bound to the
 * handle the caller holds (its transaction included: no transaction of its own is opened here).
 * Reached by plugins through `sdk.core.reservations` (`plugins/sdk/coreServices.js`).
 */

function create(database) {
  const hasColumn = (table, column) => database.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

  return {
    /** A website request: the row is public-origin and carries the capability token of the public /pay and /status routes. */
    setPublicOrigin(reservationId, publicToken) {
      database.prepare("UPDATE reservations SET requestOrigin = 'public', publicToken = ? WHERE id = ?").run(publicToken, reservationId);
    },

    /** The attribution of a stay: `{ channel, label, attribution (JSON text), at }`. */
    setAttribution(reservationId, { channel, label, attribution, at }) {
      database.prepare('UPDATE reservations SET attributionChannel = ?, attributionLabel = ?, attribution = ?, attributionAt = ? WHERE id = ?')
        .run(channel, label, attribution, at, reservationId);
    },

    /** The stay's own bed counts (a composed stay sums them over its properties). */
    setBedCounts(reservationId, { doubleBeds, singleBeds }) {
      database.prepare('UPDATE reservations SET doubleBeds = ?, singleBeds = ? WHERE id = ?').run(doubleBeds, singleBeds, Number(reservationId));
    },

    /** One history line of a stay: `changes` is the list of `{ field, label, from, to }`. */
    addHistory(reservationId, eventType, changes) {
      database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)')
        .run(reservationId, eventType, JSON.stringify(changes || []));
    },

    /** The sessions of one resource line, by `lineId` or, on a schema without lines, by (reservationId, resourceId). */
    setSessionsOfLine({ lineId, reservationId, resourceId }, sessions) {
      if (lineId != null) database.prepare('UPDATE reservation_resources SET sessions = ? WHERE lineId = ?').run(sessions, lineId);
      else database.prepare('UPDATE reservation_resources SET sessions = ? WHERE reservationId = ? AND resourceId = ?').run(sessions, Number(reservationId), Number(resourceId));
    },

    /**
     * Rule 85 of the hourly resources: the resource's sessions are replaced as a whole — its first line takes the set, a later
     * line of it is emptied (its hours live in the set now). `sessions` is the JSON text.
     */
    replaceSessionsOfResource(reservationId, resourceId, sessions) {
      if (!hasColumn('reservation_resources', 'lineId')) {
        database.prepare('UPDATE reservation_resources SET sessions = ? WHERE reservationId = ? AND resourceId = ?').run(sessions, reservationId, resourceId);
        return;
      }
      database.prepare('UPDATE reservation_resources SET sessions = ? WHERE lineId = (SELECT MIN(lineId) FROM reservation_resources WHERE reservationId = ? AND resourceId = ?)')
        .run(sessions, reservationId, resourceId);
      database.prepare(`UPDATE reservation_resources SET sessions = '[]' WHERE reservationId = ? AND resourceId = ? AND sessions IS NOT NULL AND TRIM(sessions) NOT IN ('', '[]')
        AND lineId <> (SELECT MIN(lineId) FROM reservation_resources WHERE reservationId = ? AND resourceId = ?)`)
        .run(reservationId, resourceId, reservationId, resourceId);
    },

    /** The platform's payout and commission of a stay, set or put back (online-payment's reconciliation); the payment allocations follow the write. */
    setPlatformPayout(reservationId, payout, commission) {
      database.prepare("UPDATE reservations SET platformPayoutAmount = ?, platformCommissionAmount = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(payout, commission, reservationId);
      require('../utils/paymentAllocationsSync').syncStay(database, reservationId);
    },

    /**
     * The guest-app demo's fictitious stay (specs/guest-app/guest-app-demo-mode.md rules 9, 10): a reservation row and its nights, written
     * inside the caller's transaction, which it always rolls back. → the new reservation id.
     */
    insertDemoStay({
      propertyId, clientId, startDate, endDate, adults, platform, started, checkInTime, checkOutTime, reservationNumber, nightRate,
    }) {
      const reservationId = Number(database.prepare(`
        INSERT INTO reservations
          (propertyId, clientId, startDate, endDate, adults, children, teens, babies, platform, totalPrice,
           discountPercent, finalPrice, depositAmount, balanceAmount, depositDisabled, touristTaxTotal, kind,
           checkInDone, checkInTime, checkOutTime, singleBeds, doubleBeds, babyBeds, endOfStayComplementPaid,
           cautionAmount, balanceDueDate, balancePaid, reservationNumber)
        VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, 0, 0, 0, 0, 0, 1, 0, 'reservation', ?, ?, ?, 0, 0, 0, 0, 0, ?, 1, ?)
      `).run(propertyId, clientId, startDate, endDate, adults, platform, started ? 1 : 0, checkInTime, checkOutTime, startDate, reservationNumber).lastInsertRowid);
      const night = database.prepare("INSERT INTO reservation_nights (reservationId, date, seasonLabel, pricingMode, price) VALUES (?, ?, 'Base', 'night', ?)");
      for (let day = Date.parse(`${startDate}T00:00:00Z`); day < Date.parse(`${endDate}T00:00:00Z`); day += 86400000) {
        night.run(reservationId, new Date(day).toISOString().slice(0, 10), nightRate);
      }
      return reservationId;
    },
  };
}

module.exports = { create };
