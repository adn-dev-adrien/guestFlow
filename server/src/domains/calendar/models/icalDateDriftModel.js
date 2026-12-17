/**
 * icalDateDriftModel — pending date-drift approvals for iCal-locked reservations
 * (specs/platforms/ical-sync-override-locked-dates.md §4.1, §5).
 *
 * Two write paths:
 *   - `recordPending` — called from the sync engine when a locked reservation's source dates
 *     diverge from its persisted dates. UPSERT semantics per reservationId so the alert is not
 *     duplicated when the source shuffles again before the user reacts.
 *   - `approve(id)` — atomically rewrites the reservation's date fields (narrow override per
 *     spec §3 rules 6+7), flips the drift row to `outcome='approved'`, and inserts a
 *     reservation_history audit entry. Returns a `{ ok }` / `{ error, status }` shape so the
 *     controller maps to the right HTTP status.
 *   - `reject(id)` — flips the row to `outcome='rejected'` without touching the reservation.
 *   - `applyIfFree(...)` — the sync applies a date change by itself when the new nights are free, through
 *     the same transaction body as `approve` (specs/platforms/ical-date-change-auto-approval.md rules 1-4).
 *
 * « Montants à mettre à jour » (same spec, rules 6, 11, 12): an applied change on a platform stay leaves
 * `amountsUpdatedAt` NULL until the amounts are updated — `listAmountsToUpdate`, `markAmountsUpdated`.
 *
 * One read path:
 *   - `listPending()` — returns rows joined with reservation + client + property for the
 *     Dashboard alert. Uses LEFT JOIN so a deleted reservation still surfaces (the user can
 *     ignore the row).
 *
 * Factory pattern (`buildModel(database)`) for unit-test isolation.
 */

const { classifyBookingEvent } = require('../utils/icalBookingEcho');
const { effectiveRange, timeColumnsOf } = require('../../reservations/utils/occupancy');
const { heldStays, EVER } = require('../../catalogue/utils/stayHolds');
const { addDaysToIsoDate } = require('../../pricing/utils/devisHelpers');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { stayDatesRefusal, stayItemDatesRefusal } = require('../../../shared/stayDates');
const { platformDisplay } = require('../../catalogue/utils/platformDisplay');
const { getTodayIsoDate } = require('../../pricing/utils/reservationHelpers');
const { dayReached } = require('../../pricing/utils/pricing/stayClock');
const icalSyncWrites = require('../../reservations/models/icalSyncWritesModel');

const APPLIED_OUTCOMES = "('approved', 'auto_approved')";

// Rule 12 — the amounts of a platform stay were updated: its open entries close (also called by the reservation save). A minimal database without
// the drift table has nothing to close.
function closeAmountsEntry(database, reservationId) {
  try {
    return database.prepare(`
      UPDATE ical_date_drift_alerts SET amountsUpdatedAt = datetime('now')
       WHERE reservationId = ? AND amountsUpdatedAt IS NULL AND outcome IN ${APPLIED_OUTCOMES}
    `).run(Number(reservationId)).changes;
  } catch (err) {
    if (/no such (table|column)/.test(String(err && err.message))) return 0;
    throw err;
  }
}

function buildModel(database) {
  const reservationColumns = new Set(database.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name));
  const has = (name) => reservationColumns.has(name);
  // A database predating `amountsUpdatedAt` (the minimal schemas of unit suites) still applies and rejects drifts.
  const hasAmountsColumn = database.prepare('PRAGMA table_info(ical_date_drift_alerts)').all().some((c) => c.name === 'amountsUpdatedAt');
  const selectPending = database.prepare(`
    SELECT id, reservationId, newStartDate, newEndDate
      FROM ical_date_drift_alerts
     WHERE reservationId = ? AND acknowledgedAt IS NULL
     LIMIT 1
  `);
  const insertDrift = database.prepare(`
    INSERT INTO ical_date_drift_alerts
      (reservationId, previousStartDate, previousEndDate, newStartDate, newEndDate, detectedAt)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
  `);
  const refreshDrift = database.prepare(`
    UPDATE ical_date_drift_alerts
       SET newStartDate = ?, newEndDate = ?, detectedAt = datetime('now')
     WHERE id = ?
  `);

  /**
   * UPSERT a pending drift row for one reservation. previousStart/End are stored once (on the
   * first INSERT) — they reflect the dates the reservation currently has. newStart/End are
   * always overwritten with the latest source proposal.
   */
  function recordPending({ reservationId, previousStartDate, previousEndDate, newStartDate, newEndDate }) {
    const existing = selectPending.get(reservationId);
    if (existing) {
      // Same proposal as before → don't bump detectedAt (keep the original alert age).
      if (existing.newStartDate === newStartDate && existing.newEndDate === newEndDate) {
        return { id: existing.id, updated: false };
      }
      refreshDrift.run(newStartDate, newEndDate, existing.id);
      return { id: existing.id, updated: true };
    }
    const result = insertDrift.run(reservationId, previousStartDate, previousEndDate, newStartDate, newEndDate);
    return { id: Number(result.lastInsertRowid), inserted: true };
  }

  // The feed is back on the stay's stored dates: the pending proposal is void, approving it would move the stay onto nights the platform no longer holds.
  const resolvePendingStmt = database.prepare(`
    UPDATE ical_date_drift_alerts SET acknowledgedAt = datetime('now'), outcome = 'resolved'
     WHERE reservationId = ? AND acknowledgedAt IS NULL
  `);
  function resolvePending(reservationId) {
    return resolvePendingStmt.run(Number(reservationId)).changes;
  }

  const listPendingStmt = database.prepare(`
    SELECT d.id,
           d.reservationId,
           d.previousStartDate,
           d.previousEndDate,
           d.newStartDate,
           d.newEndDate,
           d.detectedAt,
           r.id IS NOT NULL AS reservationExists,
           r.propertyId,
           ${has('platform') ? 'r.platform' : 'NULL AS platform'},
           c.firstName,
           c.lastName,
           p.name AS propertyName
      FROM ical_date_drift_alerts d
      LEFT JOIN read_reservations r ON r.id = d.reservationId
      LEFT JOIN read_clients c ON c.id = r.clientId
      LEFT JOIN read_properties p ON p.id = r.propertyId
     WHERE d.acknowledgedAt IS NULL
     ORDER BY datetime(d.detectedAt) DESC, d.id DESC
  `);

  // specs/payments/payment-link-lifecycle.md rule 39 — approving the drift would put the platform stay on nights another
  // stay holds: the approval dialog says so first, with the stays, and the operator decides.
  function heldDatesWarning(row) {
    if (!Number(row.reservationExists)) return null;
    const { heldOverlaps, stayRefs } = require('../../reservations/utils/datesTaken');
    const holders = heldOverlaps(database, {
      propertyId: row.propertyId, startDate: row.newStartDate, endDate: row.newEndDate, excludeIds: [row.reservationId],
    });
    if (holders.length === 0) return null;
    const platform = String(row.platform || '').trim() || 'iCal';
    return {
      title: `Surbooking : ${platform} sur des dates réservées`,
      message: 'Ces dates sont réservées par un autre séjour. Approuver crée un surbooking : annuler ensuite l’une des deux réservations.',
      stays: stayRefs(database, holders, String(row.newStartDate).slice(0, 4)),
    };
  }

  function listPending() {
    return listPendingStmt.all().map((row) => {
      const firstName = String(row.firstName || '').trim();
      const lastName = String(row.lastName || '').trim();
      const clientName = `${firstName} ${lastName}`.trim();
      return {
        id: row.id,
        reservationId: row.reservationId,
        clientName: clientName || `#${row.reservationId}`,
        propertyName: row.propertyName || '',
        previousStartDate: row.previousStartDate,
        previousEndDate: row.previousEndDate,
        newStartDate: row.newStartDate,
        newEndDate: row.newEndDate,
        detectedAt: row.detectedAt,
        reservationExists: Number(row.reservationExists) === 1,
        heldDates: heldDatesWarning(row),
      };
    });
  }

  const getDriftById = database.prepare(`
    SELECT id, reservationId, newStartDate, newEndDate, acknowledgedAt
      FROM ical_date_drift_alerts
     WHERE id = ?
  `);
  const getReservationCore = database.prepare(`
    SELECT ${['id', 'startDate', 'endDate', 'kind', 'propertyId', 'platform', 'bookingConflictAt', 'cancelledAt', 'babyBeds']
    .filter((c) => c === 'id' || c === 'startDate' || c === 'endDate' || c === 'propertyId' || has(c)).join(', ')}
      FROM read_reservations
     WHERE id = ?
  `);

  // What the approved dates would sit on: the property's other stays and its closures, as the sync
  // judges a moved stay (specs/platforms/ical-import-hardening.md rule 3).
  function overlapsTakenNights(reservation, startDate, endDate) {
    const stay = { startDate, endDate };
    const others = has('kind')
      ? database.prepare(`SELECT ${['startDate', 'endDate', ...timeColumnsOf(database)].join(', ')} FROM read_reservations WHERE propertyId = ? AND kind = 'reservation' AND id != ?`)
        .all(reservation.propertyId, reservation.id).map((r) => effectiveRange(r))
      : [];
    // A privatization's non-lead properties are held for its nights: they are stays of the property too (domain-privatization rule 12).
    others.push(...heldStays({ propertyId: reservation.propertyId, ...EVER, excludeIds: [reservation.id] }).map((h) => effectiveRange(h)));
    let closures = [];
    try {
      closures = database.prepare('SELECT startDate, endDate FROM establishment_closures WHERE propertyId IS NULL OR propertyId = ?').all(reservation.propertyId);
    } catch { closures = []; }
    return classifyBookingEvent(stay, others) !== 'free' || classifyBookingEvent(stay, closures) !== 'free';
  }

  // Rule 1 (stock): the stay's own cots and stock lines, judged on the new nights with the stay itself left out of the peak.
  let stockModel = null;
  function stockRefusal(reservation, startDate, endDate) {
    let holdsStock = Number(reservation.babyBeds || 0) > 0;
    if (!holdsStock) {
      try { holdsStock = Boolean(database.prepare('SELECT 1 FROM read_reservation_resources WHERE reservationId = ? LIMIT 1').get(reservation.id)); } catch { holdsStock = false; }
    }
    if (!holdsStock) return null;
    stockModel = stockModel || require('../../reservations/models/reservationsModel').create(database);
    return stockModel.heldStockRefusal({
      id: reservation.id, propertyId: reservation.propertyId, startDate, endDate, babyBeds: reservation.babyBeds, excludeSelf: true,
    });
  }

  // Rule 1 (dated lines): a bath session or an option occurrence on a day the new dates drop (departure morning included) would be left behind.
  function holdsDatedLineOutside(reservationId, startDate, endDate) {
    const read = (sql) => { try { return database.prepare(sql).all(reservationId); } catch { return []; } };
    const options = read("SELECT optionId, cardOccurrences FROM read_reservation_options WHERE reservationId = ? AND cardOccurrences IS NOT NULL AND TRIM(cardOccurrences) != ''");
    const resources = read("SELECT resourceId, sessions FROM read_reservation_resources WHERE reservationId = ? AND sessions IS NOT NULL AND TRIM(sessions) != ''");
    return Boolean(stayItemDatesRefusal({ options, resources, startDate, endDate }));
  }

  // A platform stay's balance date is the platform's payout deadline: it follows the departure.
  function payoutDeadlineFor(reservation, endDate) {
    if (!has('balanceDueDate') || !reservation.platform || isDirectChannel(reservation.platform)) return undefined;
    try {
      const days = require('./platformsModel').create(database).getPayoutDueDays(reservation.platform);
      return addDaysToIsoDate(endDate, days);
    } catch { return undefined; }
  }
  // Narrow date override — see spec §3 rules 6+7. Touches ONLY the date fields and
  // metadata; the price, capacity, bed, options/resources/payment fields are untouched.
  const narrowDateUpdate = icalSyncWrites.narrowDateUpdate(database);
  // `amountsUpdatedAt` stays NULL (« Montants à mettre à jour » is open) unless the stay has no platform amounts to update.
  const ackApplied = database.prepare(`
    UPDATE ical_date_drift_alerts
       SET acknowledgedAt = datetime('now'), outcome = ?${hasAmountsColumn ? ", amountsUpdatedAt = CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END" : ''}
     WHERE id = ? AND acknowledgedAt IS NULL
  `);
  const ackRejected = database.prepare(`
    UPDATE ical_date_drift_alerts
       SET acknowledgedAt = datetime('now'), outcome = 'rejected'
     WHERE id = ? AND acknowledgedAt IS NULL
  `);
  const insertHistoryStmt = icalSyncWrites.insertUpdateHistory(database);

  function buildDateHistoryPayload(prevStart, prevEnd, newStart, newEnd, origin) {
    const changes = [];
    if (prevStart !== newStart) {
      changes.push({ field: 'startDate', label: 'Date d\'arrivée', from: prevStart, to: newStart });
    }
    if (prevEnd !== newEnd) {
      changes.push({ field: 'endDate', label: 'Date de départ', from: prevEnd, to: newEnd });
    }
    changes.push({ field: 'icalDateDriftApproved', label: 'Origine', from: null, to: origin });
    return JSON.stringify(changes);
  }

  const providers = () => require('../../catalogue/utils/platformLinks');

  // The body of an approval, shared by « Approuver » and the sync's own application of a free change (rule 2): only
  // the dates move, the drift row closes with `outcome`, and a platform stay opens « Montants à mettre à jour » (rule 6).
  function applyDrift(drift, reservation, outcome) {
    // specs/tech/reservations-backend-mvc.md rules 11, 13 — the proposal stays pending: Reject still clears it.
    const datesRefusal = stayDatesRefusal(drift.newStartDate, drift.newEndDate, { stored: reservation });
    if (datesRefusal) return datesRefusal;
    narrowDateUpdate.run(drift.newStartDate, drift.newEndDate, drift.reservationId);
    const deadline = payoutDeadlineFor(reservation, drift.newEndDate);
    if (deadline) icalSyncWrites.setBalanceDueDate(database, deadline, drift.reservationId);
    const conflict = overlapsTakenNights(reservation, drift.newStartDate, drift.newEndDate);
    if (has('bookingConflictAt')) {
      if (conflict) icalSyncWrites.flagBookingConflict(database, new Date().toISOString(), drift.reservationId);
      else if (reservation.bookingConflictAt) icalSyncWrites.clearBookingConflict(database, drift.reservationId);
    }
    // specs/payments/payment-link-lifecycle.md rule 32 — the platform stay moved onto nights: unpaid requests there lose their links.
    require('../../reservations/utils/datesTaken').withdrawForStay(database, drift.reservationId);
    const auto = outcome === 'auto_approved';
    insertHistoryStmt.run(drift.reservationId, buildDateHistoryPayload(
      reservation.startDate, reservation.endDate, drift.newStartDate, drift.newEndDate,
      auto ? `Dates modifiées par ${platformDisplay(reservation.platform) || 'la plateforme'}, appliquées automatiquement` : 'Dates iCal approuvées',
    ));
    const platformStay = Boolean(reservation.platform) && !isDirectChannel(reservation.platform);
    const nothingToUpdate = !platformStay || providers().updatesAmountsItself(reservation.platform);
    if (hasAmountsColumn) ackApplied.run(outcome, nothingToUpdate ? 1 : 0, drift.id);
    else ackApplied.run(outcome, drift.id);
    // reservationId feeds the controller's Google Calendar push hook (additive, spec rule 20).
    return {
      ok: true,
      reservationId: drift.reservationId,
      previousStart: reservation.startDate,
      previousEnd: reservation.endDate,
      ...(conflict && has('bookingConflictAt') && !reservation.bookingConflictAt ? { conflict: true } : {}),
    };
  }

  const approveTx = database.transaction((id) => {
    const drift = getDriftById.get(id);
    if (!drift) return { error: 'INTROUVABLE', status: 404 };
    if (drift.acknowledgedAt) return { error: 'DEJA_TRAITE', status: 409 };
    const reservation = getReservationCore.get(drift.reservationId);
    if (!reservation) {
      // Reservation deleted while the drift was pending: we cannot apply the override, but the
      // row is left pending so the user can still Reject it from the alert.
      return { error: 'RESERVATION_SUPPRIMEE', status: 410 };
    }
    if (has('kind') && reservation.kind !== 'reservation') {
      return { error: 'RESERVATION_NON_ACTIVE', status: 409 };
    }
    return applyDrift(drift, reservation, 'approved');
  });

  function approve(id) {
    return approveTx(id);
  }

  const rewriteDrift = database.prepare(`
    UPDATE ical_date_drift_alerts
       SET previousStartDate = ?, previousEndDate = ?, newStartDate = ?, newEndDate = ?
     WHERE id = ?
  `);

  // Rule 1 — the platform moved a stay that has not started onto nights nobody holds: the platform is the authority on
  // its own guest's dates, so the change is applied now instead of waiting for a click. Anything else answers
  // `{ applied: false }` and the caller records the pending drift as before. Rule 4 — an earlier pending row of the
  // stay is closed by this application, with the dates actually applied.
  const applyIfFreeTx = database.transaction(({ reservationId, newStart, newEnd, today }) => {
    const reservation = getReservationCore.get(reservationId);
    if (!reservation) return { applied: false };
    if (has('kind') && reservation.kind !== 'reservation') return { applied: false };
    if (has('cancelledAt') && reservation.cancelledAt) return { applied: false };
    if (dayReached(reservation.startDate, today) || dayReached(newStart, today)) return { applied: false };
    if (stayDatesRefusal(newStart, newEnd, { stored: reservation, today })) return { applied: false };
    if (overlapsTakenNights(reservation, newStart, newEnd)) return { applied: false };
    if (stockRefusal(reservation, newStart, newEnd) || holdsDatedLineOutside(reservationId, newStart, newEnd)) return { applied: false };
    const pending = selectPending.get(reservationId);
    let driftId;
    if (pending) {
      driftId = pending.id;
      rewriteDrift.run(reservation.startDate, reservation.endDate, newStart, newEnd, driftId);
    } else {
      driftId = Number(insertDrift.run(reservationId, reservation.startDate, reservation.endDate, newStart, newEnd).lastInsertRowid);
    }
    const result = applyDrift({ id: driftId, reservationId, newStartDate: newStart, newEndDate: newEnd }, reservation, 'auto_approved');
    if (!result.ok) throw Object.assign(new Error('auto-apply refused'), { refusal: true });
    return { applied: true, ...result };
  });

  function applyIfFree({ reservationId, newStart, newEnd, today = getTodayIsoDate() }) {
    try {
      return applyIfFreeTx({ reservationId, newStart, newEnd, today });
    } catch (err) {
      if (err && err.refusal) return { applied: false };
      throw err;
    }
  }

  function reject(id) {
    const drift = getDriftById.get(id);
    if (!drift) return { error: 'INTROUVABLE', status: 404 };
    if (drift.acknowledgedAt) return { error: 'DEJA_TRAITE', status: 409 };
    ackRejected.run(id);
    return { ok: true };
  }

  const listAmountsSql = `
    SELECT d.id AS driftId, r.id AS id, d.reservationId, d.previousStartDate, d.previousEndDate, d.newStartDate, d.newEndDate,
           d.acknowledgedAt, d.outcome,
           r.propertyId, r.platform, r.startDate, r.endDate, ${has('reservationNumber') ? 'r.reservationNumber' : 'NULL AS reservationNumber'},
           c.firstName, c.lastName, p.name AS propertyName
      FROM ical_date_drift_alerts d
      JOIN read_reservations r ON r.id = d.reservationId
      LEFT JOIN read_clients c ON c.id = r.clientId
      LEFT JOIN read_properties p ON p.id = r.propertyId
     WHERE d.amountsUpdatedAt IS NULL AND d.outcome IN ${APPLIED_OUTCOMES}
       AND r.kind = 'reservation' ${has('cancelledAt') ? 'AND r.cancelledAt IS NULL' : ''}
       AND r.endDate >= ?
     ORDER BY r.startDate, d.id
  `;

  // Rule 11 — one row per stay: the dates it had before the first open change, the ones it has now.
  function listAmountsToUpdate({ today = getTodayIsoDate() } = {}) {
    const byStay = new Map();
    database.prepare(listAmountsSql).all(today).forEach((row) => {
      const first = byStay.get(row.reservationId);
      byStay.set(row.reservationId, first ? { ...row, previousStartDate: first.previousStartDate, previousEndDate: first.previousEndDate } : row);
    });
    return [...byStay.values()].sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)) || a.reservationId - b.reservationId).map((row) => {
      const clientName = `${String(row.firstName || '').trim()} ${String(row.lastName || '').trim()}`.trim();
      return {
        reservationId: row.reservationId,
        clientName: clientName || `#${row.reservationId}`,
        propertyName: row.propertyName || '',
        platform: row.platform || '',
        previousStartDate: row.previousStartDate,
        previousEndDate: row.previousEndDate,
        startDate: row.startDate,
        endDate: row.endDate,
        changedAt: row.acknowledgedAt,
        auto: row.outcome === 'auto_approved',
        platformUrl: providers().linkFor(row),
        platformLabel: platformDisplay(row.platform) || '',
      };
    });
  }

  return {
    recordPending, resolvePending, listPending, approve, reject, applyIfFree, listAmountsToUpdate,
    markAmountsUpdated: (reservationId) => closeAmountsEntry(database, reservationId),
  };
}

const db = require('../../../database');
const defaultModel = buildModel(db);
defaultModel.buildModel = buildModel;
defaultModel.closeAmountsEntry = closeAmountsEntry;

module.exports = defaultModel;
