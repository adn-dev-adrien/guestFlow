/**
 * Rule 9 and rule 51 of specs/payments/payment-link-lifecycle.md — whether the arrival of a stay lapses an open pre-arrival link. Beside the
 * lifecycle, not in it, because the links model asks it too (`listPendingDeactivation`) and the lifecycle reads the links model.
 *
 *   lapsesAtArrival(database, link, now)   → whether rule 9 lapses this open link at the next pass
 *   mintedBeforeArrival(row)               → whether the row of `ARRIVED_SQL` was minted before the stay's first day
 */

const { PRE_ARRIVAL_TYPES } = require('../../../shared/paymentLinks');
const { localIsoDate } = require('../../../shared/localDate');
const { parseTimestampMs } = require('../../../shared/linkTimestamps');
const paymentLinkLifecycleModel = require('../models/paymentLinkLifecycleModel');

// Rule 9 — from 00:00 Paris on the arrival day, the pre-arrival links of the stay (and of the devis it
// came from) lapse; a link minted on or after that day keeps its 36 hours. SQL selects the stays that
// began; the minting day is read in Paris time here, which SQLite cannot do.
const ARRIVED_SQL = `
    SELECT l.id, l.createdAt, COALESCE(c.startDate, r.startDate) AS startDate
      FROM payment_links l
      JOIN read_reservations r ON r.id = l.reservationId
      LEFT JOIN read_reservations c ON c.id = r.convertedReservationId
     WHERE l.status = 'open'
       AND l.type IN (${PRE_ARRIVAL_TYPES.map(() => '?').join(', ')})
       AND COALESCE(c.kind, r.kind) IN ('reservation', 'devis')
       AND COALESCE(c.startDate, r.startDate) <= ?`;

function mintedBeforeArrival(row) {
  const createdMs = parseTimestampMs(row.createdAt);
  return createdMs == null || localIsoDate(new Date(createdMs)) < String(row.startDate).slice(0, 10);
}

// Rule 51 — the mint asks the same question of the one link it would reuse: a link the next pass lapses
// cannot be handed to the guest as valid.
function lapsesAtArrival(database, link, now = new Date()) {
  if (!link || link.id == null) return false;
  const row = paymentLinkLifecycleModel.findArrivedLinkById(database, ARRIVED_SQL, ...PRE_ARRIVAL_TYPES, localIsoDate(now), link.id);
  return Boolean(row && mintedBeforeArrival(row));
}

module.exports = { ARRIVED_SQL, mintedBeforeArrival, lapsesAtArrival };
