/**
 * The 409 a write on a read-only stay answers (specs/payments/payment-schedule-and-cancellation.md §3.5 rule 25 and
 * specs/planning/calendar-property-parity.md rule 22).
 *
 * A cancelled stay is history: its amounts and échéances are what accounting still reads and its dates are
 * back on sale. A duplicate set aside is not a stay at all any more: nothing may be collected, sent,
 * checked in or refunded on it. A route says which of the two it refuses: a write that never makes sense on
 * either (the fiche save, a payment mark, the SAS, a payment link) refuses both; one that cancelled stays
 * legitimately receive (a refund, the cancellation email) refuses only the duplicate.
 */

const reservationReadOnlyModel = require('../models/reservationReadOnlyModel');

const MESSAGES = {
  cancelled: { error: 'Cette réservation est annulée et ne peut plus être modifiée.', code: 'RESERVATION_CANCELLED' },
  superseded: { error: 'Ce doublon est écarté : le rétablir pour le modifier.', code: 'RESERVATION_SUPERSEDED' },
};

/**
 * @param {object} database better-sqlite3 handle
 * @param {number|string} reservationId
 * @param {{ cancelled?: boolean }} [options] `cancelled: false` lets a cancelled stay through
 * @returns {{ status: 409, body: { error: string, code: string } } | null}
 */
function refusalForKind(kind, { cancelled = true } = {}) {
  const value = String(kind || '');
  if (value === 'superseded' || (cancelled && value === 'cancelled')) return { status: 409, body: MESSAGES[value] };
  return null;
}

function readOnlyRefusal(database, reservationId, options) {
  const row = reservationReadOnlyModel.findReservationsById(database, Number(reservationId));
  return refusalForKind(row && row.kind, options);
}

/** Sends the refusal when there is one; true when the route must stop. */
function refuseIfReadOnly(res, database, reservationId, options) {
  const refusal = readOnlyRefusal(database, reservationId, options);
  if (!refusal) return false;
  res.status(refusal.status).json(refusal.body);
  return true;
}

/**
 * Route middleware: refuses a write on `:id` (or the id `idOf(req)` reads) before the handler runs.
 * The refusal is checked on the stay itself, so an unknown id falls through to the handler's own 404.
 */
function guardReadOnly(database, options, idOf = (req) => req.params.id) {
  return (req, res, next) => (refuseIfReadOnly(res, database, idOf(req), options) ? undefined : next());
}

/**
 * Route middleware: a devis id on a stay write answers what GET /reservations/:id answers, 404 « Réservation
 * non trouvée » (specs/tech/reservations-backend-mvc.md rule 25). A devis is saved, paid and deleted through
 * /devis/:id; the stay pipeline would re-price it, mark it paid, or rewrite a converted quote's frozen
 * figures. An unknown id falls through to the handler's own 404.
 */
function guardNotDevis(database, idOf = (req) => req.params.id) {
  return (req, res, next) => {
    const row = reservationReadOnlyModel.findReservationsById(database, Number(idOf(req)));
    if (row && row.kind === 'devis') return res.status(404).json({ error: 'Réservation non trouvée' });
    return next();
  };
}

const CAUTION_RETURN_KEYS = new Set(['cautionReturned', 'cautionReturnedDate']);

/**
 * specs/payments/payment-schedule-and-cancellation.md rule 59 (audit R37-RES-L1) — the one write a cancelled stay takes on
 * PATCH /payment: the return of a caution it still holds (received, not returned), the body carrying that mark and its
 * date only. Anything else — another mark, a return taken back, a caution never received — stays the cancelled refusal.
 */
function cautionReturnOnCancelled(row, body) {
  if (!row || row.kind !== 'cancelled' || !body || typeof body !== 'object') return false;
  const keys = Object.keys(body);
  if (!keys.length || keys.some((key) => !CAUTION_RETURN_KEYS.has(key))) return false;
  if (body.cautionReturned !== true && body.cautionReturned !== 1) return false;
  return Number(row.cautionReceived) === 1 && Number(row.cautionReturned) !== 1;
}

module.exports = {
  refusalForKind, readOnlyRefusal, refuseIfReadOnly, guardReadOnly, guardNotDevis, cautionReturnOnCancelled,
};
