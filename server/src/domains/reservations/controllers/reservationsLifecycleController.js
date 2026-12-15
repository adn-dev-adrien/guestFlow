/**
 * Removal, restoration of a superseded stay and set-aside as duplicate.
 * Part of the reservations controller (specs/tech/architecture-boundaries.md rule 9): moved verbatim from the former
 * single file; `reservationsController.js` re-exports the endpoints.
 */
const paymentsPort = require('../ports/payments');
const { todayIso: localTodayIso } = require('../../../shared/localDate');
const db = require('../../../database');
const { stayDatesRefusal, stayDatesRefusalBody } = require('../../../shared/stayDates');
const { withdrawForStay } = require('../utils/datesTaken');
const { setAsideOne, soleOverlapIs, flagConflictPair, OPERATOR_REASON } = require('../utils/supersededDuplicates');
const { emit: emitPluginEvent } = require('../../settings/ports/pluginHost');
const reservationsModel = require('../models/reservationsModel');
const staySeams = require('../utils/staySeams');
const reservationsControllerModel = require('../models/reservationsControllerModel');
const deactivateOpenLinksBeforeDelete = (...args) => paymentsPort.paymentLinkDeactivation.deactivateOpenLinksBeforeDelete(...args);
const paymentLinksStore = paymentsPort.paymentLinksModel;
const model = reservationsModel;
const { pastUnlockRequested, refuseSessionConflict } = require('./reservationsSupport');

const NOT_DELETABLE = {
  devis: 'Un devis se supprime depuis la page Devis.',
  cancelled: 'Cette réservation est annulée : elle reste dans l’historique et la comptabilité.',
  superseded: 'Ce doublon écarté reste dans l’historique : le rétablir ou le laisser.',
};
async function remove(req, res) {
  const existing = model.getForArchiveCheck(Number(req.params.id));
  if (!existing) return res.status(404).json({ error: 'Réservation non trouvée' });
  const today = localTodayIso();
  // Same per-reservation unlock as `update` (rule 17a): an admin who unlocked the fiche may delete a
  // stay that has ended.
  if (existing.endDate < today && !pastUnlockRequested(req)) {
    return res.status(403).json({ error: 'Cette réservation est archivée (terminée) et ne peut plus être modifiée.' });
  }
  if (existing.kind !== 'reservation') {
    return res.status(409).json({ error: NOT_DELETABLE[existing.kind] || NOT_DELETABLE.cancelled, code: 'RESERVATION_NOT_DELETABLE' });
  }
  const blocker = model.deletionBlocker(existing.id);
  if (blocker) return res.status(409).json({ error: blocker, code: 'RESERVATION_CARRIES_MONEY' });
  try {
    await deactivateOpenLinksBeforeDelete(model.rowIdsToDelete(existing.id), { paymentLinksModel: paymentLinksStore });
  } catch (err) {
    return res.status((err && err.httpStatus) || 500).json({ error: (err && err.message) || 'Suppression impossible.', code: (err && err.error) || 'DELETE_FAILED' });
  }
  const outcome = model.removeGuarded(existing.id);
  if (outcome.kind) return res.status(409).json({ error: NOT_DELETABLE[outcome.kind] || NOT_DELETABLE.cancelled, code: 'RESERVATION_NOT_DELETABLE' });
  if (outcome.blocker) return res.status(409).json({ error: outcome.blocker, code: 'RESERVATION_CARRIES_MONEY' });
  if (outcome.gone) return res.status(404).json({ error: 'Réservation non trouvée' });
  res.json({ ok: true });
  emitPluginEvent('reservation.deleted', { reservationId: Number(req.params.id) });
}
// POST /api/reservations/:id/restore — « Rétablir » on a duplicate set aside (specs/planning/calendar-property-parity.md
// rules 22, 24, 31). The dates and the stock must still be free: another stay may have been booked on them since.
function restoreSuperseded(req, res) {
  const id = Number(req.params.id);
  const row = reservationsControllerModel.findStayPlacementById(db, id);
  if (!row) return res.status(404).json({ error: 'Réservation non trouvée' });
  if (row.kind !== 'superseded') return res.status(400).json({ error: "Cette réservation n'est pas un doublon écarté." });
  // Rule 13 — a restore enters no date: its stored ones are never held to the horizon.
  const datesRefusal = stayDatesRefusal(row.startDate, row.endDate, { stored: row });
  if (datesRefusal) return res.status(400).json(stayDatesRefusalBody(datesRefusal));
  // Calendar-property-parity rule 32: a copy the operator set aside comes back even though its keeper still sits on its nights — the pair is
  // then a date conflict again (both flagged), so a wrong pick is undone from the fiche. Any other stay on those nights still refuses.
  const backToItsKeeper = row.supersededReason === OPERATOR_REASON && soleOverlapIs(db, row, row.supersededByReservationId);
  const taken = model.validateAvailability(
    row.propertyId, row.startDate, row.endDate, row.checkInTime, row.checkOutTime, id,
    { blocksPreviousNight: row.blocksPreviousNight, blocksNextNight: row.blocksNextNight },
    { allowPastDates: true, alsoExcludeId: backToItsKeeper ? row.supersededByReservationId : null },
  );
  if (taken) return res.status(409).json({ error: 'Ces dates sont déjà prises.' });
  // Domain-privatization rule 29 — a composed stay comes back holding every property of its composition, not only the lead one.
  const privatizationTaken = staySeams.storedConflictOf(row, { alsoExcludeId: backToItsKeeper ? row.supersededByReservationId : null });
  if (privatizationTaken) return res.status(409).json({ error: privatizationTaken.error, code: privatizationTaken.code, details: privatizationTaken.details });
  // Rule 31 — set aside it held no stock, so coming back takes some.
  const noStock = model.heldStockRefusal(row);
  if (noStock) return res.status(409).json({ error: noStock, code: 'STOCK_UNAVAILABLE' });
  // Rule 31 — the copy's placed bath sessions held no slot either: a slot another stay or booking took since refuses the comeback.
  const storedLines = reservationsControllerModel.listReservationResourcesByReservationIdAndSessions(db, id)
    .map((l) => ({ resourceId: l.resourceId, sessions: (() => { try { return JSON.parse(l.sessions); } catch { return []; } })() }));
  if (!refuseSessionConflict(res, storedLines, id, { judgeStored: true, alsoExcludeId: backToItsKeeper ? row.supersededByReservationId : null })) return;
  db.transaction(() => {
    model.restoreSuperseded(id);
    withdrawForStay(db, id);
    if (backToItsKeeper) flagConflictPair(db, id, row.supersededByReservationId);
    model.addHistoryEntry(id, 'unsuperseded', [
      { field: 'kind', label: 'Statut', fromText: 'Doublon écarté', toText: 'Réservation' },
      { field: 'actor', label: 'Auteur', fromText: null, toText: (req.user && (req.user.email || req.user.name)) || 'administrateur' },
    ]);
  })();
  res.json(model.getByIdWithDetails(id));
  emitPluginEvent('reservation.updated', { reservationId: id });
}
// POST /api/reservations/:id/set-aside — « Écarter comme doublon » (loop r1 prod-data-2): the stay becomes the copy of the one other stay on its nights.
function setAsideAsDuplicate(req, res) {
  const outcome = setAsideOne(db, Number(req.params.id), { actor: (req.user && (req.user.email || req.user.name)) || 'administrateur' });
  if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error, code: outcome.code });
  res.json(model.getByIdWithDetails(Number(req.params.id)));
  emitPluginEvent('reservation.cancelled', { reservationId: Number(req.params.id) });
}

module.exports = { remove, restoreSuperseded, setAsideAsDuplicate };
