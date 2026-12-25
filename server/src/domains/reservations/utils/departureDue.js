/**
 * What the departure line of the planning says is still to collect (specs/sas/arrival-sas-rework.md rule 46), from the stored markers:
 *
 *   pending  the arrival complement unpaid (deferred or not) + the end-of-stay lines that are not purchases of the stay
 *   note     the purchases the guest put on the note during the stay, left to pay
 *
 * `pending + note` is what the departure collects (`operationalCollection` departure `amountDue`); a hand-adjusted end-of-stay amount
 * caps the note, so nothing is negative and nothing is counted twice.
 */

const { bucketStates } = require('../../pricing/utils/reservationSettlement');
const { storedMidStayLines, extraLineKey } = require('../../pricing/utils/midStayExtras');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');

/** The mid-stay purchases left to pay, one entry per line key (`payableOf` bills them, rule 44). */
function salesOf(row) {
  if (Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1) return [];
  const byKey = new Map();
  for (const line of storedMidStayLines(row.endOfStayComplementDetail)) {
    const key = String(line.key || extraLineKey(line));
    const amount = round2(line.amount);
    if (!key || !(amount > 0)) continue;
    const prev = byKey.get(key);
    byKey.set(key, {
      key, label: (prev && prev.label) || line.label, quantity: (prev ? prev.quantity : 0) + (Number(line.qty) > 0 ? Number(line.qty) : 1), amount: round2((prev ? prev.amount : 0) + amount),
    });
  }
  return [...byKey.values()];
}

function departureDueOf(reservation) {
  const b = bucketStates(reservation);
  const arrivalDue = b.complement.applicable && !b.complement.settled ? b.complement.amount : 0;
  const endOfStayDue = b.endOfStay.applicable && !b.endOfStay.settled ? b.endOfStay.amount : 0;
  const note = Math.min(round2(salesOf(reservation).reduce((sum, l) => sum + l.amount, 0)), endOfStayDue);
  return { pending: round2(arrivalDue + endOfStayDue - note), note };
}

module.exports = { departureDueOf, salesOf };
