/**
 * Stays set aside as the duplicate of another stay (specs/planning/calendar-property-parity.md rules 22-24): the operator's
 * « Écarter comme doublon » (`setAsideOne`), its undo (`soleOverlapIs`, `flagConflictPair`). The boot pass that set aside the copies the
 * removed « platform disabled » display filter used to hide is pruned (specs/tech/migrations-baseline.md); the stays it set aside keep
 * their `supersededReason` and read as before.
 */

const paymentsPort = require('../ports/payments');
const { todayIso } = require('../../../shared/localDate');
const { heldStays } = require('../../catalogue/utils/stayHolds');
const supersededDuplicatesModel = require('../models/supersededDuplicatesModel');
const withdrawSupersededLinks = (...args) => paymentsPort.paymentLinkLifecycle.withdrawSupersededLinks(...args);

const OPERATOR_REASON = 'operator-duplicate';

const frDate = (iso) => String(iso).slice(0, 10).split('-').reverse().join('/');

function numberOf(db, id) {
  const row = supersededDuplicatesModel.findReservationsReservationNumberById(db, id);
  return (row && row.reservationNumber) || `#${id}`;
}

/**
 * « Écarter comme doublon » on the fiche (loop r1 prod-data-2): the operator sets a stay aside as the copy of the other stay that sits on
 * its nights — including a copy carrying money. The keeper is the ONE other stay of the same logement
 * whose nights overlap; none or several → refused with a reason. Open payment links of the copy are withdrawn, and the
 * money recorded on it stops being counted (superseded stays are outside the books and the finance pages).
 * @returns {{ ok: true, byReservationId: number } | { ok: false, status: number, error: string, code: string }}
 */
function setAsideOne(db, id, { actor = 'administrateur' } = {}) {
  const stay = supersededDuplicatesModel.findStayPlacementById(db, Number(id));
  if (!stay) return { ok: false, status: 404, error: 'Réservation non trouvée', code: 'NOT_FOUND' };
  if (stay.kind !== 'reservation') return { ok: false, status: 409, error: 'Seule une réservation peut être écartée comme doublon.', code: 'NOT_A_RESERVATION' };
  const others = supersededDuplicatesModel.listReservationsIdStartDateEndDateByKindAndPropertyId(db, stay.propertyId, stay.id, stay.endDate, stay.startDate);
  if (others.length === 0) return { ok: false, status: 409, error: 'Aucun autre séjour ne chevauche ces nuits : rien à écarter.', code: 'NO_KEEPER' };
  if (others.length > 1) return { ok: false, status: 409, error: 'Plusieurs séjours chevauchent ces nuits : écarter le doublon depuis le bon séjour.', code: 'AMBIGUOUS_KEEPER' };
  const keeperId = others[0].id;
  // Calendar-property-parity rule 33 — a night the keeper does not hold would go back on sale: refused when it is today or later (a copy longer than its keeper); nights already past are only history.
  const keeper = others[0];
  const today = todayIso();
  const reachesToday = (lastDay) => lastDay > today;
  const freesBefore = stay.startDate < keeper.startDate && reachesToday(stay.endDate) && reachesToday(keeper.startDate);
  const freesAfter = stay.endDate > keeper.endDate && reachesToday(stay.endDate);
  if (freesBefore || freesAfter) {
    return {
      ok: false, status: 409, code: 'COPY_LONGER_THAN_KEEPER',
      error: `Ce séjour occupe des nuits que l’autre n’a pas (du ${frDate(stay.startDate)} au ${frDate(stay.endDate)}, contre du ${frDate(keeper.startDate)} au ${frDate(keeper.endDate)}) : corriger ses dates ou écarter l’autre séjour.`,
    };
  }
  db.transaction(() => {
    supersededDuplicatesModel.updateReservationsKind(db, keeperId, OPERATOR_REASON, stay.id);
    withdrawSupersededLinks(db, stay.id);
    // The keeper no longer overlaps anything: its « Conflit de dates » flag has nothing left to say.
    const stillOverlapped = supersededDuplicatesModel.findReservationsByIdAndKind(db, keeperId);
    // A privatization's held property is a stay of that property too (domain-privatization rule 12).
    const keeperRow = supersededDuplicatesModel.findReservationsPropertyIdStartDateEndDateById(db, keeperId);
    const stillHeld = heldStays({ propertyId: keeperRow.propertyId, from: keeperRow.startDate, to: keeperRow.endDate, excludeIds: [keeperId] })
      .some((h) => h.startDate < keeperRow.endDate && h.endDate > keeperRow.startDate);
    if (!stillOverlapped && !stillHeld) supersededDuplicatesModel.updateReservationsBookingConflictAt(db, keeperId);
    supersededDuplicatesModel.insertReservationHistory(db, stay.id, JSON.stringify([
      { field: 'kind', label: 'Statut', fromText: 'Réservation', toText: 'Doublon écarté' },
      { field: 'supersededByReservationId', label: 'Doublon de', fromText: null, toText: `Réservation ${numberOf(db, keeperId)}` },
      { field: 'supersededReason', label: 'Motif', fromText: null, toText: 'Écarté par l’opérateur' },
      { field: 'actor', label: 'Auteur', fromText: null, toText: actor },
    ]));
  })();
  return { ok: true, byReservationId: keeperId };
}

/** True when the ONE other stay overlapping `stay`'s nights is `keeperId` (the check that lets an operator set-aside be undone). */
function soleOverlapIs(db, stay, keeperId) {
  const others = supersededDuplicatesModel.listReservationsIdByKindAndPropertyId(db, stay.propertyId, stay.id, stay.endDate, stay.startDate);
  return others.length === 1 && others[0].id === Number(keeperId);
}

/** Stamps the « Conflit de dates » flag on both stays of a pair that overlaps again after a restore. */
function flagConflictPair(db, id, otherId) {
  const now = new Date().toISOString();
  const flag = supersededDuplicatesModel.prepareUpdateReservationsBookingConflictAt(db);
  const audit = supersededDuplicatesModel.prepareInsertReservationHistory(db);
  for (const [stayId, otherStayId] of [[id, otherId], [otherId, id]]) {
    if (flag.run(now, stayId).changes === 0) continue;
    audit.run(stayId, 'update', JSON.stringify([{
      field: 'bookingConflictAt', label: 'Conflit de dates', fromText: null,
      toText: `Chevauche la réservation ${numberOf(db, otherStayId)} : copie rétablie par l’opérateur`,
    }]));
  }
}

module.exports = { OPERATOR_REASON, setAsideOne, soleOverlapIs, flagConflictPair };
