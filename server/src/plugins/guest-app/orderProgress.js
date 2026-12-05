/**
 * Whether an order still waits on something (specs/guest-app/guest-app.md rule 38bis): the home's « Commandes en
 * cours » row shows only those. Pure: the order and the instant come in.
 */

const { parisMoment } = require('./orderLabels');

const PREPARED = new Set(['confirmed', 'paid']);

/**
 * Rule 38bis — an order is in progress while it waits for its payment, or while one of its lines is still to be
 * handed over: an article the team prepares and has not delivered yet, a breakfast with a morning still to come.
 * A bath session is not one: the bath card above the row already shows it, and nobody ever marks it delivered —
 * nor a self-service article, which nobody delivers.
 */
function isInProgress(order, now) {
  if (order.status === 'awaiting_payment') return true;
  if (!PREPARED.has(order.status)) return false;
  const today = parisMoment(now.toISOString()).date;
  return (order.lines || []).some((line) => (line.kind === 'option' && line.needsStaff === true)
    || (line.kind === 'breakfast' && (line.mornings || []).some((day) => String(day) >= today)));
}

module.exports = { isInProgress };
