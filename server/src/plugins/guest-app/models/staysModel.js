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
      return withEventClock(db.prepare(`SELECT ${COLUMNS} FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId LEFT JOIN read_properties p ON p.id = r.propertyId WHERE r.id = ?`)
        .get(Number(id)) || null);
    },

    /**
     * specs/guest-app/guest-app-party-and-beds.md rules 13, 24 — what the bed assignment stands on: the stay's cots and bed counters, and whether it carries a bed linen option
     * (an option of the catalogue flagged `countsAsBedLinen`, the cot's own option apart).
     */
    bedFacts(id) {
      const row = db.prepare(`SELECT r.singleBeds, r.doubleBeds, r.babyBeds, EXISTS (
          SELECT 1 FROM read_reservation_options ro JOIN read_options o ON o.id = ro.optionId
          WHERE ro.reservationId = r.id AND o.countsAsBedLinen = 1 AND COALESCE(o.autoOptionType, '') <> 'baby_bed') AS hasLinen
        FROM read_reservations r WHERE r.id = ?`).get(Number(id));
      return row ? {
        singleBeds: Number(row.singleBeds || 0), doubleBeds: Number(row.doubleBeds || 0), babyBeds: Number(row.babyBeds || 0), hasLinen: Number(row.hasLinen) === 1,
      } : null;
    },

    /** Rule 87 — the reception amends only the arrival SAS of the day that was never committed. */
    arrivalRow(id) {
      return db.prepare('SELECT arrivalSasDoneAt FROM read_reservations WHERE id = ?').get(Number(id)) || null;
    },

    /**
     * specs/guest-app/guest-app-come-to-estate.md rules 3-5 — the stay's arrival marks: when the arrival SAS was FIRST validated (SQLite UTC text; a
     * re-opened SAS re-stamps `arrivalSasDoneAt`, its history entry keeps the first instant) and the check-in box. */
    arrivalMarks(id) {
      const row = db.prepare('SELECT startDate, arrivalSasDoneAt, checkInDone FROM read_reservations WHERE id = ?').get(Number(id));
      if (!row) return null;
      const first = row.arrivalSasDoneAt ? db.prepare(`
        SELECT MIN(createdAt) AS at FROM read_reservation_history WHERE reservationId = ? AND eventType = 'sas_arrival' AND createdAt >= ?
      `).get(Number(id), row.startDate).at : null;
      const doneAt = first && first < row.arrivalSasDoneAt ? first : row.arrivalSasDoneAt;
      return { arrivalSasDoneAt: doneAt || null, checkInDone: Number(row.checkInDone || 0) === 1 };
    },

    /**
     * Rule 76 — where the stay's arrival complement stands, from its stored markers alone (no amount enters the
     * plugin; `SELECT *` because a minimal schema may predate a marker): `collected` (paid, in cash or not), `deferred` to the departure, else `open`.
     */
    arrivalComplementState(id) {
      const row = db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(Number(id));
      if (!row) return null;
      if (Number(row.complementPaid) === 1 || Number(row.complementPaidCash) === 1) return 'collected';
      return Number(row.complementDeferredToCheckout) === 1 ? 'deferred' : 'open';
    },

    /**
     * Rule 76 (departure orders) — the stay's end-of-stay complement is collected (paid, in cash or not): what a note order collected at the
     * departure waited for is settled.
     */
    departureComplementCollected(id) {
      const row = db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(Number(id));
      return Boolean(row) && (Number(row.endOfStayComplementPaid) === 1 || Number(row.endOfStayComplementPaidCash) === 1);
    },

    /**
     * Rule 76 (departure orders) — a paid « Régler ma note » link of the stay minted after `createdAt`: any sale withdraws the open note link
     * (arrival-sas-rework rule 40), so a link paid after an order covers what that order sold, whatever line the sale landed on.
     */
    noteSettledAfter(id, createdAt) {
      return Boolean(db.prepare("SELECT 1 FROM guest_note_payments WHERE reservationId = ? AND status = 'paid' AND createdAt > ? LIMIT 1").get(Number(id), String(createdAt)));
    },

    /** Rule 71 — what the arrival complement now asks (net of the orders paid by card), to tell a lowered fiche from the orders' snapshots. */
    arrivalComplementAmount(id) {
      const row = db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(Number(id));
      return row ? roundMoney(row.complementAmount) : 0;
    },

    /**
     * specs/guest-app/guest-app-feedback-4-14.md rule 9a — the other live stays of the lodging that leave on `endDate`: the one whose
     * window still holds the house's devices at noon of that arrival day.
     */
    departingOn(propertyId, endDate, exceptId) {
      return db.prepare(`
        SELECT ${COLUMNS} FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId LEFT JOIN read_properties p ON p.id = r.propertyId
        WHERE r.propertyId = ? AND r.endDate = ? AND r.id != ? AND r.kind = 'reservation' ORDER BY r.id
      `).all(Number(propertyId), String(endDate), Number(exceptId)).map(withEventClock);
    },

    /**
     * specs/guest-app/guest-app-ev-charging.md rule 4 — the live stays begun on or before `today` and not over (`endDate` today or later) whose departure SAS is not
     * committed; the caller judges the arrival (SAS done or check-in hour passed).
     */
    inResidence(today) {
      return db.prepare(`
        SELECT ${COLUMNS}, r.arrivalSasDoneAt AS arrivalSasDoneAt FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId LEFT JOIN read_properties p ON p.id = r.propertyId
        WHERE r.kind = 'reservation' AND r.departureSasDoneAt IS NULL AND r.startDate <= ? AND r.endDate >= ? ORDER BY r.startDate, r.id
      `).all(String(today), String(today)).map(withEventClock);
    },

    /** Rule 6 — every live reservation carrying the number: two stays may share one, the name tells them apart. */
    byReservationNumber(number) {
      return db.prepare(`
        SELECT ${COLUMNS} FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId LEFT JOIN read_properties p ON p.id = r.propertyId
        WHERE r.reservationNumber = ? COLLATE NOCASE AND r.kind = 'reservation' ORDER BY r.id
      `).all(String(number)).map(withEventClock);
    },
  };
}

module.exports = createStaysModel;
