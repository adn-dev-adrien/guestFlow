/**
 * What the guest still owes the desk once the arrival SAS is done (specs/sas/arrival-sas-rework.md rules 4, 7, 8).
 * Derived from the stored markers — no column of its own: the SAS answer « En attente » leaves the markers as they are.
 *
 *   caution    pending when the SAS is done, the amount is > 0 and it is neither received nor waived (rule 4)
 *   complement pending when the SAS is done, the amount is > 0, not collected and not deferred to the check-out (rule 7)
 *   deferred   the same complement answered « En fin de séjour »: still owed, shown as a notice and payable by card (rules 42-44)
 *
 * `pendingOf` takes a stay in the `reservationsModel.getByIdWithDetails` shape; the model gives the itemised detail.
 */

const { roundMoneyOrZero: round2 } = require('../../../shared/money');

function cautionPending(reservation) {
  if (!reservation || !reservation.arrivalSasDoneAt) return null;
  if (Number(reservation.cautionReceived || 0) === 1 || Number(reservation.cautionWaived || 0) === 1) return null;
  const amount = round2(reservation.cautionAmount || 0);
  return amount > 0 ? { amount } : null;
}

function complementOwed(reservation, { detailOf } = {}) {
  if (!reservation || !reservation.arrivalSasDoneAt) return null;
  if (Number(reservation.complementPaid || 0) === 1 || Number(reservation.complementPaidCash || 0) === 1) return null;
  const amount = round2(reservation.complementAmount || 0);
  if (amount <= 0) return null;
  const detail = detailOf ? detailOf(reservation) : { detail: [] };
  const lines = (detail.detail || []).filter((l) => round2(l.amount) !== 0).map((l) => ({
    label: l.label, quantity: l.qty == null ? 1 : l.qty, amount: round2(l.amount),
    ...(l.labelEn ? { labelEn: l.labelEn } : {}), ...(l.detail ? { detail: l.detail, detailEn: l.detailEn || l.detail } : {}),
  }));
  // An amount typed by hand is not the sum of its lines: the gap is a line, so the detail adds up to what is asked.
  const gap = round2(amount - lines.reduce((sum, l) => sum + l.amount, 0));
  if (lines.length && gap !== 0) lines.push({ label: 'Ajustement', labelEn: 'Adjustment', quantity: 1, amount: gap });
  return { amount, lines };
}

const isDeferred = (reservation) => Number(reservation.complementDeferredToCheckout || 0) === 1;

function complementPending(reservation, options = {}) {
  return reservation && !isDeferred(reservation) ? complementOwed(reservation, options) : null;
}

function complementDeferred(reservation, options = {}) {
  return reservation && isDeferred(reservation) ? complementOwed(reservation, options) : null;
}

function pendingOf(reservation, options = {}) {
  return { caution: cautionPending(reservation), complement: complementPending(reservation, options), deferred: complementDeferred(reservation, options) };
}

module.exports = { pendingOf, cautionPending, complementPending, complementDeferred };
