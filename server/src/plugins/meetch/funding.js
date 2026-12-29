/**
 * Rule 38 — a policy is only subscribed (or its premium raised) once the guest's money is in hand: reconciled with the
 * bank, or of a kind that never reaches it (espèces, chèques-vacances…). The reading is the core's (`moneyInHand`).
 */

const sdk = require('../sdk');

// A reading where every ledger row is reconciled: the receipts as recorded, whether the bank has confirmed them or not.
const EVERY_ROW_DONE = () => ({ get: () => ({ state: 'done' }) });

/** The guest's insurance line in cents (0 when offered), or null when the stay carries none. */
function insuranceLineCents(db, reservationId) {
  const rows = db.prepare(`
    SELECT ro.totalPrice, ro.offered FROM read_reservation_options ro
    JOIN read_options o ON o.id = ro.optionId
    WHERE ro.reservationId = ? AND o.isCancellationInsurance = 1
  `).all(Number(reservationId));
  if (!rows.length) return null;
  return rows.reduce((sum, row) => sum + (Number(row.offered) ? 0 : sdk.coreModule('money').toCents(row.totalPrice)), 0);
}

/** `statesOf` (tests) replaces the bank reading. */
function createFunding({ db, statesOf }) {
  const held = (reservation, reading) => {
    const gross = sdk.coreModule('moneyInHand').moneyInHandCents(db, reservation, reading ? { statesOf: reading } : undefined);
    if (gross <= 0) return 0;
    const register = sdk.coreModule('refundRegister').buildRegister(reservation.id);
    return gross - sdk.coreModule('money').toCents(register ? register.payload.refundTotals.withCash : 0);
  };
  const inHandCents = (reservation) => held(reservation, statesOf);
  const recordedCents = (reservation) => held(reservation, EVERY_ROW_DONE);
  // An offered line costs the guest nothing: one receipt still shows the stay is real.
  const reaches = (cents, needed) => cents >= Math.max(needed, 1);

  return {
    inHandCents,
    recordedCents,
    /** The money in hand covers the insurance line. */
    covers(reservation) {
      const line = insuranceLineCents(db, reservation.id);
      return line !== null && reaches(inHandCents(reservation), line);
    },
    /** The line is paid for, reconciled or not. */
    paid(reservation) {
      const line = insuranceLineCents(db, reservation.id);
      return line !== null && reaches(recordedCents(reservation), line);
    },
    reaches,
  };
}

module.exports = { createFunding, insuranceLineCents };
