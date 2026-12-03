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
  // Rule 9 of the arrival hour — a composed stay opens its windows at the event's earliest default check-in, not at its lead property's.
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

    /** specs/guest-app/guest-app-come-to-estate.md rules 3-4 — the stay's arrival marks: the SAS stamp (SQLite UTC text) and the check-in box. */
    arrivalMarks(id) {
      const row = db.prepare('SELECT arrivalSasDoneAt, checkInDone FROM reservations WHERE id = ?').get(Number(id));
      return row ? { arrivalSasDoneAt: row.arrivalSasDoneAt || null, checkInDone: Number(row.checkInDone || 0) === 1 } : null;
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

    /** Rule 71 — what the arrival complement now asks (net of the orders paid by card), to tell a lowered fiche from the orders' snapshots. */
    arrivalComplementAmount(id) {
      const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(id));
      return row ? roundMoney(row.complementAmount) : 0;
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
