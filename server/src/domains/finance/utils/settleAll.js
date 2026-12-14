const { isCheckoutDone } = require('../../reservations/utils/endOfStayCheckout');

/**
 * The payment flags « Tout solder » ticks on an operational row (specs/accounting/finance-dashboard-redesign.md rule 15): every bucket
 * still due, except what specs/payments/reservation-payment-ledger.md rule 68 (D20) keeps for the check-out — the end-of-stay
 * complement, and an arrival complement deferred to it (ticking that one settles both).
 */
function settleAllFieldsOf(r, today) {
  const due = (amount, paid) => Number(amount || 0) > 0 && !Number(paid || 0);
  const checkedOut = isCheckoutDone(r, { today });
  const endOfStayDue = due(r.endOfStayComplementAmount, r.endOfStayComplementPaid) && !Number(r.endOfStayComplementPaidCash || 0);
  const fields = [];
  if (!Number(r.depositDisabled || 0) && due(r.depositAmount, r.depositPaid)) fields.push('depositPaid');
  if (due(r.balanceAmount, r.balancePaid)) fields.push('balancePaid');
  if (due(r.complementAmount, r.complementPaid)
    && (checkedOut || !(Number(r.complementDeferredToCheckout || 0) === 1 && endOfStayDue))) fields.push('complementPaid');
  if (checkedOut && due(r.endOfStayComplementAmount, r.endOfStayComplementPaid)) fields.push('endOfStayComplementPaid');
  return fields;
}

/**
 * Why « Tout solder » has nothing to tick (reading of 2026-11-06, audit R26 finding 3): before the check-out, a row whose only
 * dues are the end-of-stay complement (and an arrival complement deferred to it) answers « Après le départ. »; null otherwise.
 */
function settleAllReasonOf(r, today, fields) {
  if (fields.length > 0 || isCheckoutDone(r, { today })) return null;
  const endOfStayDue = Number(r.endOfStayComplementAmount || 0) > 0
    && !Number(r.endOfStayComplementPaid || 0) && !Number(r.endOfStayComplementPaidCash || 0);
  return endOfStayDue ? 'Après le départ.' : null;
}

function settleAllOf(r, today) {
  const fields = settleAllFieldsOf(r, today);
  const reason = settleAllReasonOf(r, today, fields);
  return { settleAllFields: fields, ...(reason ? { settleAllReason: reason } : {}) };
}

module.exports = { settleAllFieldsOf, settleAllReasonOf, settleAllOf };
