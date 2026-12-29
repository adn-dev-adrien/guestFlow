/**
 * Rule 38 — a policy is only subscribed (or its premium raised) once the guest's money is in hand: reconciled with the
 * bank, or of a kind that never reaches it (espèces, chèques-vacances…). The reading is the core's (`moneyInHand`).
 */

const sdk = require('../sdk');

const ROUNDING_CENTS = 5;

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

/** What the plan's paid receipts captured on the line, in cents; null when none was captured (added since, or a plan by installments). */
function capturedCents(db, row) {
  const { toCents } = sdk.coreModule('money');
  const lines = db.prepare(`
    SELECT ro.acompteContribTtc AS acompte, ro.soldeContribTtc AS solde FROM read_reservation_options ro
    JOIN read_options o ON o.id = ro.optionId
    WHERE ro.reservationId = ? AND o.isCancellationInsurance = 1
  `).all(Number(row.id));
  const captured = lines.flatMap((l) => [Number(row.depositPaid) === 1 ? l.acompte : null, Number(row.balancePaid) === 1 ? l.solde : null]).filter((c) => c !== null);
  return captured.length ? captured.reduce((sum, c) => sum + toCents(c), 0) : null;
}

/** What the guest was given back on the insurance line itself, in cents. */
function givenBackCents(db, register) {
  if (!register) return 0;
  const { toCents } = sdk.coreModule('money');
  const keys = new Set(db.prepare('SELECT id FROM read_options WHERE isCancellationInsurance = 1').all().map((o) => `opt:${o.id}`));
  return (register.payload.refunds || []).flatMap((refund) => refund.lines || [])
    .filter((line) => keys.has(line.lineKey)).reduce((sum, line) => sum + toCents(line.amountTtc), 0);
}

const unpaidArrivalMoney = (row) => (Number(row.complementAmount) > 0 && Number(row.complementPaid) !== 1 && Number(row.complementPaidCash) !== 1)
  || (Number(row.endOfStayComplementAmount) > 0 && Number(row.endOfStayComplementPaid) !== 1 && Number(row.endOfStayComplementPaidCash) !== 1);

/** `statesOf` and `registerOf` (tests) replace the bank reading and the refund register. */
function createFunding({ db, statesOf, registerOf = (id) => sdk.coreModule('refundRegister').buildRegister(id) }) {
  const held = (reservation, reading) => {
    const gross = sdk.coreModule('moneyInHand').moneyInHandCents(db, reservation, reading ? { statesOf: reading } : undefined);
    if (gross <= 0) return 0;
    const register = registerOf(reservation.id);
    return gross - sdk.coreModule('money').toCents(register ? register.payload.refundTotals.withCash : 0);
  };
  const inHandCents = (reservation) => held(reservation, statesOf);
  const recordedCents = (reservation) => held(reservation, EVERY_ROW_DONE);
  // An offered line costs the guest nothing: one receipt still shows the stay is real.
  const reaches = (cents, needed) => cents >= Math.max(needed, 1);

  // The stay's money can cover the line while the line itself is unpaid (added once everything was paid) or was given back:
  // the premium would then be the operator's. While the plan runs, the line is part of what the next payment asks.
  const lineSettled = (reservation, line) => {
    if (line === 0) return true;
    const given = givenBackCents(db, registerOf(reservation.id));
    if (given >= line) return false;
    const { total, unpaid } = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(paid = 0), 0) AS unpaid FROM read_reservation_installments WHERE reservationId = ?').get(reservation.id);
    if (Number(reservation.balancePaid) !== 1 && !(total > 0 && unpaid === 0)) return true;
    const captured = capturedCents(db, reservation);
    if (captured !== null && captured - given >= line) return true;
    // The line, or a part of it, was asked at arrival: every receipt must then be in hand.
    return given === 0 && !unpaidArrivalMoney(reservation) && inHandCents(reservation) >= recordedCents(reservation);
  };

  return {
    inHandCents,
    recordedCents,
    /** The money in hand covers the insurance line. */
    covers(reservation) {
      const line = insuranceLineCents(db, reservation.id);
      return line !== null && reaches(inHandCents(reservation), line) && lineSettled(reservation, line);
    },
    /** The line is paid for, reconciled or not. */
    paid(reservation) {
      const line = insuranceLineCents(db, reservation.id);
      return line !== null && reaches(recordedCents(reservation), line);
    },
    reaches,
    /** An increase goes only when the guest's line pays for it (a few cents of rounding apart); an offered line is the operator's gift. */
    lineCarries(reservation, premiumCents) {
      const line = insuranceLineCents(db, reservation.id);
      return line === 0 || (line !== null && line + ROUNDING_CENTS >= premiumCents);
    },
  };
}

module.exports = { createFunding, insuranceLineCents };
