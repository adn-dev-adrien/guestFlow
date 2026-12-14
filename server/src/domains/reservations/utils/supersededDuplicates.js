/**
 * Sets aside the stays the removed « platform disabled » display filter used to hide AND that are the
 * copy of a visible stay (specs/planning/calendar-property-parity.md rules 22-24).
 *
 * The filter (specs/platforms/platforms-and-ical-rework.md rule 10) hid, from a logement's calendar only, every
 * stay whose platform had an `ical_sources` row with `disabled = 1` for that logement. Removing it makes
 * those stays visible again — which is right for the isolated ones (real past stays) and wrong for a
 * duplicate that sits on another stay. A hidden stay is a duplicate only when a visible stay of the same
 * logement overlaps its nights: nothing else can prove it is the copy. A candidate carrying money is never
 * touched, nor is one that is longer than its keeper (even by one night): both are flagged for the operator. Pure SQL on the
 * database it is given, so it runs at boot (before any read) and in tests.
 */

const { todayIso } = require('../../../shared/localDate');
const { heldStays } = require('./stayHolds');

const REASON = 'disabled-source-duplicate';

// Exactly the old SQL: the platform matches a disabled source of the same logement, by label or key.
const HIDDEN_BY_OLD_FILTER = `
  EXISTS (
    SELECT 1 FROM ical_sources s
     WHERE s.propertyId = r.propertyId AND s.disabled = 1
       AND (lower(s.platformLabel) = lower(r.platform) OR lower(s.platformKey) = lower(r.platform))
  )`;

// specs/payments/payment-link-lifecycle.md rule 31 — one reading of « carries money », shared with the held dates.
const { carriesMoneySql } = require('./stayMoney');
const { withdrawSupersededLinks } = require('../../payments/utils/paymentLinkLifecycle');

/**
 * A hidden stay is the copy of a visible one only when its nights sit fully inside the keeper's: a stay
 * that starts earlier or ends later would free nights for sale once set aside (audit 2026-10-28, a copy
 * one night longer than its keeper used to be set aside).
 */
const sitsWithin = (stay, keeper) => stay.startDate >= keeper.startDate && stay.endDate <= keeper.endDate;

/**
 * @returns {{
 *   superseded: Array<{id:number, byReservationId:number}>,
 *   flagged: number[],      // stays left as they are but stamped `bookingConflictAt`: the conflict alert shows them
 *   keptVisible: number[],  // hidden stays that overlap nothing: they simply reappear
 *   conflicts: Array<{id:number, otherId:number, why:'paid'|'longer'|'hidden-overlap'}>,
 * }}
 */
function findCandidates(db) {
  const hidden = db.prepare(`
    SELECT r.id, r.propertyId, r.startDate, r.endDate, ${carriesMoneySql(db, 'r')} AS carriesMoney
      FROM reservations r
     WHERE r.kind = 'reservation' AND ${HIDDEN_BY_OLD_FILTER}
     ORDER BY r.id
  `).all();
  const earliestVisibleOverlap = db.prepare(`
    SELECT r.id, r.startDate, r.endDate FROM reservations r
     WHERE r.kind = 'reservation' AND r.propertyId = ? AND r.id != ? AND NOT ${HIDDEN_BY_OLD_FILTER}
       AND r.startDate < ? AND r.endDate > ?
     ORDER BY r.startDate, r.id
     LIMIT 1
  `);
  const hiddenOverlap = db.prepare(`
    SELECT r.id FROM reservations r
     WHERE r.kind = 'reservation' AND r.propertyId = ? AND r.id != ? AND ${HIDDEN_BY_OLD_FILTER}
       AND r.startDate < ? AND r.endDate > ?
     ORDER BY r.startDate, r.id
     LIMIT 1
  `);

  const result = { superseded: [], flagged: [], keptVisible: [], conflicts: [] };
  const conflict = (id, otherId, why) => result.conflicts.push({ id, otherId, why });
  for (const stay of hidden) {
    const keeper = earliestVisibleOverlap.get(stay.propertyId, stay.id, stay.endDate, stay.startDate);
    if (!keeper) {
      // Nothing visible proves it is a copy, but two hidden stays on the same nights would be a double
      // booking the moment they reappear.
      const other = hiddenOverlap.get(stay.propertyId, stay.id, stay.endDate, stay.startDate);
      if (other) conflict(stay.id, other.id, 'hidden-overlap');
      else result.keptVisible.push(stay.id);
    } else if (Number(stay.carriesMoney) === 1) conflict(stay.id, keeper.id, 'paid');
    else if (!sitsWithin(stay, keeper)) conflict(stay.id, keeper.id, 'longer');
    else result.superseded.push({ id: stay.id, byReservationId: keeper.id });
  }
  result.flagged = [...new Set(result.conflicts.flatMap((c) => [c.id, c.otherId]))].sort((a, b) => a - b);
  return result;
}

function numberOf(db, id) {
  const row = db.prepare('SELECT reservationNumber FROM reservations WHERE id = ?').get(id);
  return (row && row.reservationNumber) || `#${id}`;
}

/** The audit entry of a stay set aside (rule 24), as ready-to-print rows. */
function supersededHistory(db, byReservationId) {
  return [
    { field: 'kind', label: 'Statut', fromText: 'Réservation', toText: 'Doublon écarté' },
    { field: 'supersededByReservationId', label: 'Doublon de', fromText: null, toText: `Réservation ${numberOf(db, byReservationId)}` },
    { field: 'supersededReason', label: 'Motif', fromText: null, toText: "Copie d'un séjour visible" },
    { field: 'actor', label: 'Auteur', fromText: null, toText: 'migration' },
  ];
}

const CONFLICT_WHY = {
  paid: 'un paiement est enregistré sur la copie présumée',
  longer: 'les dates dépassent celles du séjour visible',
  'hidden-overlap': 'deux séjours masqués sur les mêmes nuits',
};

/**
 * Sets the true copies aside, each with its audit entry, and stamps the ambiguous cases with
 * `bookingConflictAt` so the existing conflict alert shows them — all in one transaction. The open payment
 * links of a copy set aside are withdrawn (specs/payments/payment-link-lifecycle.md rule 12, `superseded`), their
 * deactivation owed to the poll. Returns what the boot log prints.
 */
function setAsideDuplicates(db) {
  const found = findCandidates(db);
  const mark = db.prepare(`
    UPDATE reservations
       SET kind = 'superseded', supersededAt = datetime('now'), supersededByReservationId = ?, supersededReason = ?,
           updatedAt = datetime('now')
     WHERE id = ? AND kind = 'reservation'
  `);
  const flag = db.prepare("UPDATE reservations SET bookingConflictAt = ? WHERE id = ? AND ifnull(bookingConflictAt, '') = ''");
  const audit = db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)');
  const now = new Date().toISOString();
  db.transaction(() => {
    for (const { id, byReservationId } of found.superseded) {
      if (mark.run(byReservationId, REASON, id).changes > 0) withdrawSupersededLinks(db, id);
      audit.run(id, 'superseded', JSON.stringify(supersededHistory(db, byReservationId)));
    }
    for (const { id, otherId, why } of found.conflicts) {
      for (const [stayId, otherStayId] of [[id, otherId], [otherId, id]]) {
        if (flag.run(now, stayId).changes === 0) continue;
        audit.run(stayId, 'update', JSON.stringify([{
          field: 'bookingConflictAt', label: 'Conflit de dates', fromText: null,
          toText: `Chevauche la réservation ${numberOf(db, otherStayId)} : ${CONFLICT_WHY[why]} (migration)`,
        }]));
      }
    }
  })();
  return found;
}

const OPERATOR_REASON = 'operator-duplicate';

const frDate = (iso) => String(iso).slice(0, 10).split('-').reverse().join('/');

/**
 * « Écarter comme doublon » on the fiche (loop r1 prod-data-2): the operator sets a stay aside as the copy of the other stay that sits on
 * its nights — the case the boot pass above refuses to judge (a copy carrying money). The keeper is the ONE other stay of the same logement
 * whose nights overlap; none or several → refused with a reason. Open payment links of the copy are withdrawn, as for the boot pass, and the
 * money recorded on it stops being counted (superseded stays are outside the books and the finance pages).
 * @returns {{ ok: true, byReservationId: number } | { ok: false, status: number, error: string, code: string }}
 */
function setAsideOne(db, id, { actor = 'administrateur' } = {}) {
  const stay = db.prepare('SELECT id, kind, propertyId, startDate, endDate FROM reservations WHERE id = ?').get(Number(id));
  if (!stay) return { ok: false, status: 404, error: 'Réservation non trouvée', code: 'NOT_FOUND' };
  if (stay.kind !== 'reservation') return { ok: false, status: 409, error: 'Seule une réservation peut être écartée comme doublon.', code: 'NOT_A_RESERVATION' };
  const others = db.prepare(`
    SELECT id, startDate, endDate FROM reservations
     WHERE kind = 'reservation' AND propertyId = ? AND id != ? AND startDate < ? AND endDate > ?
     ORDER BY startDate, id
  `).all(stay.propertyId, stay.id, stay.endDate, stay.startDate);
  if (others.length === 0) return { ok: false, status: 409, error: 'Aucun autre séjour ne chevauche ces nuits : rien à écarter.', code: 'NO_KEEPER' };
  if (others.length > 1) return { ok: false, status: 409, error: 'Plusieurs séjours chevauchent ces nuits : écarter le doublon depuis le bon séjour.', code: 'AMBIGUOUS_KEEPER' };
  const keeperId = others[0].id;
  // Calendar-property-parity rule 33 — a night the keeper does not hold would go back on sale: refused when it is today or later (the same
  // reading as the boot pass's « longer » case); nights already past are only history.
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
    db.prepare(`
      UPDATE reservations
         SET kind = 'superseded', supersededAt = datetime('now'), supersededByReservationId = ?, supersededReason = ?, updatedAt = datetime('now')
       WHERE id = ? AND kind = 'reservation'
    `).run(keeperId, OPERATOR_REASON, stay.id);
    withdrawSupersededLinks(db, stay.id);
    // The keeper no longer overlaps anything: its « Conflit de dates » flag has nothing left to say.
    const stillOverlapped = db.prepare(`
      SELECT 1 FROM reservations o, reservations k
       WHERE k.id = ? AND o.kind = 'reservation' AND o.propertyId = k.propertyId AND o.id != k.id AND o.startDate < k.endDate AND o.endDate > k.startDate LIMIT 1
    `).get(keeperId);
    // A privatization's held property is a stay of that property too (domain-privatization rule 12).
    const keeperRow = db.prepare('SELECT propertyId, startDate, endDate FROM reservations WHERE id = ?').get(keeperId);
    const stillHeld = heldStays({ propertyId: keeperRow.propertyId, from: keeperRow.startDate, to: keeperRow.endDate, excludeIds: [keeperId] })
      .some((h) => h.startDate < keeperRow.endDate && h.endDate > keeperRow.startDate);
    if (!stillOverlapped && !stillHeld) db.prepare("UPDATE reservations SET bookingConflictAt = NULL WHERE id = ? AND ifnull(bookingConflictAt, '') != ''").run(keeperId);
    db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)').run(stay.id, 'superseded', JSON.stringify([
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
  const others = db.prepare(`
    SELECT id FROM reservations WHERE kind = 'reservation' AND propertyId = ? AND id != ? AND startDate < ? AND endDate > ?
  `).all(stay.propertyId, stay.id, stay.endDate, stay.startDate);
  return others.length === 1 && others[0].id === Number(keeperId);
}

/** Stamps the « Conflit de dates » flag on both stays of a pair that overlaps again after a restore. */
function flagConflictPair(db, id, otherId) {
  const now = new Date().toISOString();
  const flag = db.prepare("UPDATE reservations SET bookingConflictAt = ? WHERE id = ? AND ifnull(bookingConflictAt, '') = ''");
  const audit = db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)');
  for (const [stayId, otherStayId] of [[id, otherId], [otherId, id]]) {
    if (flag.run(now, stayId).changes === 0) continue;
    audit.run(stayId, 'update', JSON.stringify([{
      field: 'bookingConflictAt', label: 'Conflit de dates', fromText: null,
      toText: `Chevauche la réservation ${numberOf(db, otherStayId)} : copie rétablie par l’opérateur`,
    }]));
  }
}

module.exports = { REASON, OPERATOR_REASON, findCandidates, setAsideDuplicates, setAsideOne, soleOverlapIs, flagConflictPair };
