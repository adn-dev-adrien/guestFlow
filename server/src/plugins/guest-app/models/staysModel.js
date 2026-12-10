/**
 * The reservation fields a guest session may read (specs/guest-app/guest-app.md rule 8). The SELECT is the
 * minimisation: no e-mail, phone, address or amount ever enters the plugin's session path. A row of any
 * `kind` is returned: `currentStay.js` decides what is live.
 */

const COLUMNS = `
  r.id, r.kind, r.propertyId, r.platform, r.reservationNumber, r.startDate, r.endDate, r.checkInTime, r.checkOutTime,
  r.adults, r.teens, r.children, r.babies,
  c.firstName AS clientFirstName, c.lastName AS clientLastName, c.emailLanguage AS clientLanguage,
  p.defaultCheckIn AS defaultCheckIn
`;

const sdk = require('../../sdk');

const { roundMoney } = sdk.coreModule('money');

function createStaysModel(db) {
  // Rule 9 of the arrival hour — a composed stay opens its windows at the event's latest default check-in, not at its lead property's.
  const withEventClock = (row) => {
    if (!row) return row;
    const composed = sdk.coreModule('arrivalTimeChange').defaultCheckInOf(row.id, db);
    return composed ? { ...row, defaultCheckIn: composed } : row;
  };

  return {
    byId(id) {
      return withEventClock(db.prepare(`SELECT ${COLUMNS} FROM reservations r LEFT JOIN clients c ON c.id = r.clientId LEFT JOIN properties p ON p.id = r.propertyId WHERE r.id = ?`)
        .get(Number(id)) || null);
    },

    /** Rule 87 — the reception amends only the arrival SAS of the day that was never committed. */
    arrivalRow(id) {
      return db.prepare('SELECT arrivalSasDoneAt FROM reservations WHERE id = ?').get(Number(id)) || null;
    },

    /**
     * specs/guest-app/guest-app-come-to-estate.md rules 3-5 — the stay's arrival marks: when the arrival SAS was FIRST validated (SQLite UTC text; a
     * re-opened SAS re-stamps `arrivalSasDoneAt`, its history entry keeps the first instant) and the check-in box. */
    arrivalMarks(id) {
      const row = db.prepare('SELECT startDate, arrivalSasDoneAt, checkInDone FROM reservations WHERE id = ?').get(Number(id));
      if (!row) return null;
      const first = row.arrivalSasDoneAt ? db.prepare(`
        SELECT MIN(createdAt) AS at FROM reservation_history WHERE reservationId = ? AND eventType = 'sas_arrival' AND createdAt >= ?
      `).get(Number(id), row.startDate).at : null;
      const doneAt = first && first < row.arrivalSasDoneAt ? first : row.arrivalSasDoneAt;
      return { arrivalSasDoneAt: doneAt || null, checkInDone: Number(row.checkInDone || 0) === 1 };
    },

    /**
     * Rule 76 — where the stay's arrival complement stands, from its stored markers alone (no amount enters the
     * plugin; `SELECT *` because a minimal schema may predate a marker): `collected` (paid, in cash or not), `deferred` to the departure, else `open`.
     */
    arrivalComplementState(id) {
      const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(id));
      if (!row) return null;
      if (Number(row.complementPaid) === 1 || Number(row.complementPaidCash) === 1) return 'collected';
      return Number(row.complementDeferredToCheckout) === 1 ? 'deferred' : 'open';
    },

    /**
     * Rule 76 (departure orders) — the stay's end-of-stay complement is collected (paid, in cash or not): what a note order collected at the
     * departure waited for is settled.
     */
    departureComplementCollected(id) {
      const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(id));
      return Boolean(row) && (Number(row.endOfStayComplementPaid) === 1 || Number(row.endOfStayComplementPaidCash) === 1);
    },

    /** Rule 76 (departure orders) — the sale lines an order wrote, as `kind:lineId` refs of the sale detail (the `orderRef` its sale stamped). */
    orderSaleRefs(id, orderId) {
      const like = `order:${Number(orderId)}:%`;
      return [['option', 'reservation_options'], ['resource', 'reservation_resources'], ['custom', 'reservation_custom_options']].flatMap(([kind, table]) => {
        try {
          return db.prepare(`SELECT lineId FROM ${table} WHERE reservationId = ? AND orderRef LIKE ?`).all(Number(id), like).map((r) => `${kind}:${r.lineId}`);
        } catch { return []; }
      });
    },

    /** Rule 71 — what the arrival complement now asks (net of the orders paid by card), to tell a lowered fiche from the orders' snapshots. */
    arrivalComplementAmount(id) {
      const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(id));
      return row ? roundMoney(row.complementAmount) : 0;
    },

    /**
     * specs/guest-app/guest-app-feedback-4-14.md rule 9a — the other live stays of the lodging that leave on `endDate`: the one whose
     * window still holds the house's devices at noon of that arrival day.
     */
    departingOn(propertyId, endDate, exceptId) {
      return db.prepare(`
        SELECT ${COLUMNS} FROM reservations r LEFT JOIN clients c ON c.id = r.clientId LEFT JOIN properties p ON p.id = r.propertyId
        WHERE r.propertyId = ? AND r.endDate = ? AND r.id != ? AND r.kind = 'reservation' ORDER BY r.id
      `).all(Number(propertyId), String(endDate), Number(exceptId)).map(withEventClock);
    },

    /** Rule 6 — every live reservation carrying the number: two stays may share one, the name tells them apart. */
    byReservationNumber(number) {
      return db.prepare(`
        SELECT ${COLUMNS} FROM reservations r LEFT JOIN clients c ON c.id = r.clientId LEFT JOIN properties p ON p.id = r.propertyId
        WHERE r.reservationNumber = ? COLLATE NOCASE AND r.kind = 'reservation' ORDER BY r.id
      `).all(String(number)).map(withEventClock);
    },
  };
}

module.exports = createStaysModel;
