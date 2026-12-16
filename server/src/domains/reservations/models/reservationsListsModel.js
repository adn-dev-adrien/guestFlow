/**
 * Reads of the reservations domain: lists, search, due arrivals/departures, the single-row lookups the
 * controllers and plugins use, the payment-deadline candidates and the cancellation reads.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const { todayIso: localTodayIso, stayHasEnded } = require('../../../shared/localDate');
const { cautionDefaultOf } = require('../../catalogue/utils/stayComposers');
const { heldStays } = require('../../catalogue/utils/stayHolds');
const { buildHistoryRows } = require('../utils/reservationAudit');
const { computePaymentStatus } = require('../../pricing/utils/paymentStatus');
const { notDepartureCharge } = require('../utils/departureChargeLines');
const { carriesMoney, cautionBlocker, withConvertedDevis, MONEY_MESSAGE } = require('../../clients/utils/deletionGuard');
const { buildHistoryNameContext } = require('./historyNamesModel');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { roundMoneyStrict, roundMoneyStrict: r2 } = require('../../../shared/money');
const { deriveCommissionAmount, newReservationOriginLabel, resolveEffectiveCaution } = require('./reservationsModelShared');

function build(ctx) {
  const { HAS_RESERVATION_NUMBER, bookingLines, database, removedContribsOf, removedOf } = ctx;

  return {
    // ── Reads ────────────────────────────────────────────────────────────
    list({ propertyId, clientId, from, to } = {}) {
      let sql = `
        SELECT r.*, c.lastName, c.firstName, c.email, c.phone, p.name as propertyName,
          p.defaultCautionAmount as propertyDefaultCautionAmount,
          COALESCE((SELECT SUM(ro.totalPrice) FROM reservation_options ro WHERE ro.reservationId = r.id), 0)
          + COALESCE((SELECT SUM(CASE WHEN COALESCE(rco.offered, 0) = 1 THEN 0 ELSE rco.amount END) FROM reservation_custom_options rco WHERE rco.reservationId = r.id${notDepartureCharge(database, 'rco')}), 0) as optionsTotal,
          COALESCE((SELECT SUM(rr.totalPrice) FROM reservation_resources rr WHERE rr.reservationId = r.id), 0) as resourcesTotal
        FROM reservations r
        JOIN read_clients c ON r.clientId = c.id
        JOIN read_properties p ON r.propertyId = p.id
        WHERE r.kind = 'reservation'
      `;
      const params = [];
      if (propertyId) {
        // No platform filter: a stay occupying dates is never hidden, whatever the state of its
        // platform's iCal source (specs/planning/calendar-property-parity.md rule 2).
        sql += ' AND r.propertyId = ?'; params.push(propertyId);
      }
      if (clientId) { sql += ' AND r.clientId = ?'; params.push(clientId); }
      if (from) { sql += ' AND r.endDate >= ?'; params.push(from); }
      if (to) { sql += ' AND r.startDate <= ?'; params.push(to); }
      sql += ' ORDER BY r.startDate';
      // The server's calendar day, not UTC's: between midnight and 2 a.m. in Paris the UTC date is
      // still yesterday (specs/planning/upcoming-reservations-cards.md rule 7).
      const today = localTodayIso();
      return database.prepare(sql).all(...params).map((rawRow) => {
        const composedCaution = cautionDefaultOf(database, rawRow.id);
        const row = composedCaution == null ? rawRow : { ...rawRow, propertyDefaultCautionAmount: composedCaution };
        // optionsTotal/resourcesTotal are only used by the SQL aggregation; they are not part of the
        // response (preserves the former route behavior, which stripped them).
        const { optionsTotal: _o, resourcesTotal: _r, propertyDefaultCautionAmount: _c, ...reservation } = row;
        const payment = computePaymentStatus(row, today);
        return {
          ...reservation,
          // specs/payments/caution-live-from-property.md §3 — live from property until received, then frozen.
          cautionAmount: resolveEffectiveCaution(row),
          customPrice: row.customPrice == null ? '' : Number(row.customPrice),
          clientGrossAmount: row.clientGrossAmount == null ? null : Number(row.clientGrossAmount),
          commissionAmount: deriveCommissionAmount(row),
          // The server's judgement of « over » (calendar-property-parity.md rule 8): the fiche's mini planning tints by it.
          past: stayHasEnded(row, today),
          complementAmount: Number(row.complementAmount || 0),
          complementPaid: Number(row.complementPaid || 0),
          complementPaidDate: row.complementPaidDate || null,
          // specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 10 — lets the lists label a
          // deferred complement as collected at check-out (values unchanged).
          complementDeferredToCheckout: Number(row.complementDeferredToCheckout || 0),
          remainingDue: payment.remainingDue,
          paymentComplete: payment.paymentComplete,
        };
      });
    },
    // Live "jump to a reservation" search (specs/reservations/reservation-number-and-search.md §3 rule 8-9).
    // Matches reservations by number, firstName, lastName, "first last", "last first" or email
    // (case-insensitive substring). Result is shaped + capped server-side (fat backend). Blank q → [].
    // Cancelled stays are included and flagged (specs/payments/payment-schedule-and-cancellation.md §3.5
    // rule 26): search is the one path that must still find them — every list view drops them.
    // A duplicate set aside (specs/planning/calendar-property-parity.md rule 22) is found the same way.
    search({ q } = {}) {
      const term = String(q || '').trim().toLowerCase();
      if (!term) return [];
      const like = `%${term}%`;
      const rows = database.prepare(`
        SELECT r.id, r.reservationNumber, r.startDate, r.endDate, r.kind, r.cancelledAt,
               c.firstName, c.lastName, p.name AS propertyName
        FROM reservations r
        JOIN read_clients c ON r.clientId = c.id
        JOIN read_properties p ON r.propertyId = p.id
        WHERE r.kind IN ('reservation', 'cancelled', 'superseded') AND (
          LOWER(COALESCE(r.reservationNumber, '')) LIKE ?
          OR LOWER(COALESCE(c.firstName, '')) LIKE ?
          OR LOWER(COALESCE(c.lastName, '')) LIKE ?
          OR LOWER(COALESCE(c.firstName, '') || ' ' || COALESCE(c.lastName, '')) LIKE ?
          OR LOWER(COALESCE(c.lastName, '') || ' ' || COALESCE(c.firstName, '')) LIKE ?
          OR LOWER(COALESCE(c.email, '')) LIKE ?
        )
        ORDER BY r.startDate DESC, r.id DESC
        LIMIT 20
      `).all(like, like, like, like, like, like);
      return rows.map((row) => ({
        id: row.id,
        reservationNumber: row.reservationNumber || '',
        clientFullName: `${String(row.firstName || '').trim()} ${String(row.lastName || '').trim()}`.trim(),
        propertyName: row.propertyName || '',
        startDate: row.startDate || '',
        endDate: row.endDate || '',
        cancelled: row.kind === 'cancelled',
        superseded: row.kind === 'superseded',
        cancelledAt: row.cancelledAt || null,
      }));
    },
    // True when another reservation already carries this number (override-collision guard, →400 in
    // the controller). `exceptId` excludes the row being updated.
    isReservationNumberTaken(number, exceptId) {
      const value = String(number || '').trim();
      if (!value) return false;
      // Every row the unique index covers — devis and cancelled stays included — so a number held by
      // one is refused with the French 400, never by the index as a 500
      // (specs/reservations/reservation-number-and-search.md rule 16).
      let sql = 'SELECT 1 FROM reservations WHERE reservationNumber = ?';
      const params = [value];
      if (exceptId) { sql += ' AND id != ?'; params.push(Number(exceptId)); }
      return Boolean(database.prepare(sql).get(...params));
    },
    getOccupiedReservations(propertyId, from, to, excludeReservationId) {
      let sql = `
        SELECT id, startDate, endDate, checkInTime, checkOutTime
        FROM reservations
        WHERE kind = 'reservation'
          AND propertyId = ?
          AND endDate > ?
          AND startDate < ?
      `;
      const params = [propertyId, from, to];
      if (excludeReservationId) { sql += ' AND id != ?'; params.push(excludeReservationId); }
      // specs/reservations/domain-privatization.md rule 9 — what a stay of another property holds here is occupied too.
      const held = heldStays({ propertyId, from, to, excludeIds: [excludeReservationId] })
        .filter((stay) => stay.endDate > from && stay.startDate < to)
        .map(({ id, startDate, endDate, checkInTime, checkOutTime }) => ({ id, startDate, endDate, checkInTime, checkOutTime }));
      return [...database.prepare(sql).all(...params), ...held];
    },
    // Reservations whose check-in time on `todayIso` has been reached (≤ nowHHMM) and whose arrival
    // push hasn't been sent today yet. Drives the per-minute push tick (specs/guest-app/pwa-push-notifications.md
    // §3.3). Default check-in 15:00 when unset, mirroring the rest of the app.
    dueArrivals(todayIso, nowHHMM) {
      return database.prepare(`
        SELECT r.id, r.startDate, COALESCE(r.checkInTime, '15:00') AS checkInTime,
               c.firstName, c.lastName, p.name AS propertyName
        FROM reservations r
        JOIN read_clients c ON r.clientId = c.id
        JOIN read_properties p ON r.propertyId = p.id
        WHERE r.kind = 'reservation' AND r.startDate = ?
          AND COALESCE(r.checkInTime, '15:00') <= ?
          AND (r.arrivalNotifiedAt IS NULL OR r.arrivalNotifiedAt != ?)
        ORDER BY checkInTime, r.id
      `).all(todayIso, nowHHMM, todayIso);
    },
    // Symmetric to dueArrivals for check-out. Default check-out 10:00 when unset.
    dueDepartures(todayIso, nowHHMM) {
      return database.prepare(`
        SELECT r.id, r.endDate, COALESCE(r.checkOutTime, '10:00') AS checkOutTime,
               c.firstName, c.lastName, p.name AS propertyName
        FROM reservations r
        JOIN read_clients c ON r.clientId = c.id
        JOIN read_properties p ON r.propertyId = p.id
        WHERE r.kind = 'reservation' AND r.endDate = ?
          AND COALESCE(r.checkOutTime, '10:00') <= ?
          AND (r.departureNotifiedAt IS NULL OR r.departureNotifiedAt != ?)
        ORDER BY checkOutTime, r.id
      `).all(todayIso, nowHHMM, todayIso);
    },
    stampArrivalNotified(reservationId, dateIso) {
      database.prepare('UPDATE reservations SET arrivalNotifiedAt = ? WHERE id = ?').run(dateIso, Number(reservationId));
    },
    stampDepartureNotified(reservationId, dateIso) {
      database.prepare('UPDATE reservations SET departureNotifiedAt = ? WHERE id = ?').run(dateIso, Number(reservationId));
    },
    // Breakfast push guard: the last day (YYYY-MM-DD) this reservation's breakfast was notified
    // (specs/sas/sas-breakfast-bread-and-push.md rule 8).
    stampBreakfastNotified(reservationId, dateIso) {
      database.prepare('UPDATE reservations SET breakfastNotifiedDate = ? WHERE id = ?').run(dateIso, Number(reservationId));
    },
    getHistoryMeta(id) {
      return database.prepare('SELECT id, createdAt FROM reservations WHERE id = ?').get(id);
    },
    getHistory(id) {
      const rows = database.prepare(`
        SELECT id, eventType, changedFields, createdAt
        FROM reservation_history
        WHERE reservationId = ?
        ORDER BY datetime(createdAt) DESC, id DESC
      `).all(id);
      const names = buildHistoryNameContext(database);
      return rows.map((row) => {
        let changedFields = [];
        try { changedFields = JSON.parse(row.changedFields || '[]'); } catch { changedFields = []; }
        const { changes, derived } = buildHistoryRows(changedFields, names);
        return { id: row.id, eventType: row.eventType, createdAt: row.createdAt, changes, derived };
      });
    },
    getPricingSnapshot(reservationId) {
      return bookingLines.getPricingSnapshot(reservationId);
    },
    // specs/tourist-tax/tourist-tax-included-services-deduction.md rule 5 — the option ids the booking already
    // carries. An update uses them to put back an included service the payload dropped, WITHOUT ever
    // adding one the booking never had (specs/reservations/reservation-option-immutability.md rule 3).
    listCarriedOptionIds(reservationId) {
      return database.prepare('SELECT optionId FROM reservation_options WHERE reservationId = ?')
        .all(reservationId)
        .map((r) => Number(r.optionId));
    },
    getPropertyBeds(propertyId) {
      return database.prepare('SELECT singleBeds, doubleBeds FROM read_properties WHERE id = ?').get(propertyId);
    },
    getPropertyCapacity(propertyId) {
      return database.prepare('SELECT singleBeds, doubleBeds, maxGuests, maxBabies FROM read_properties WHERE id = ?').get(propertyId);
    },
    getPropertyIdOf(reservationId) {
      return database.prepare('SELECT propertyId FROM reservations WHERE id = ?').get(reservationId);
    },
    getForUpdate(reservationId) {
      // Also returns the date/time + occupancy columns so the controller can tell whether an edit
      // actually changed anything the availability / capacity guards protect — see
      // specs/reservations/edit-reservation-blocked-by-overlap.md (don't re-block a finance-only edit on a
      // pre-existing overlap/capacity issue).
      return database.prepare(`
        SELECT propertyId, sourceType, icalSyncLocked, totalPrice, finalPrice, platform,
               startDate, endDate, checkInTime, checkOutTime,
               adults, children, teens, babies, singleBeds, doubleBeds, babyBeds
          FROM reservations WHERE id = ?
      `).get(reservationId);
    },
    // The check-in / check-out times a stay takes when none is given: the property's own defaults
    // (specs/reservations/edit-reservation-blocked-by-overlap.md rule 5, specs/tech/reservations-backend-mvc.md rule 9).
    getPropertyDefaultTimes(propertyId) {
      const row = database.prepare('SELECT defaultCheckIn, defaultCheckOut FROM read_properties WHERE id = ?').get(Number(propertyId));
      return {
        checkInTime: (row && row.defaultCheckIn) || '15:00',
        checkOutTime: (row && row.defaultCheckOut) || '10:00',
      };
    },
    getForArchiveCheck(reservationId) {
      return database.prepare('SELECT id, endDate, kind FROM reservations WHERE id = ?').get(reservationId);
    },
    // Why a stay may not be deleted (utils/deletionGuard): anything that carries money, on the stay or on
    // a devis converted into it, is accounting history and the cascade would wipe it with the row.
    // The stay and the devis converted into it: the rows whose payment links a delete must deactivate.
    rowIdsToDelete(reservationId) {
      return withConvertedDevis(database, [reservationId]);
    },
    deletionBlocker(reservationId) {
      return carriesMoney(database, [reservationId]) ? MONEY_MESSAGE : cautionBlocker(database, [reservationId]);
    },
    getBasic(reservationId) {
      return database.prepare('SELECT id FROM reservations WHERE id = ?').get(reservationId);
    },
    // Σ of the contribs captured per schedule bucket when it was ticked — what that bucket actually
    // collected (specs/payments/reservation-refunds.md rule 34). `null` for a bucket that captured nothing.
    // Guarded: a minimal schema without the contrib columns captures nothing.
    capturedScheduleContribs(reservationId) {
      const none = { deposit: null, balance: null };
      let row;
      try {
        row = database.prepare(`
          SELECT accommodationAcompteContribTtc AS aa, accommodationSoldeContribTtc AS asol,
                 touristTaxAcompteContribTtc AS ta, touristTaxSoldeContribTtc AS tsol
            FROM reservations WHERE id = ?`).get(reservationId);
      } catch {
        return none;
      }
      if (!row) return none;
      const lines = [];
      for (const table of ['reservation_options', 'reservation_custom_options', 'reservation_resources']) {
        try {
          lines.push(...database.prepare(`SELECT acompteContribTtc AS a, soldeContribTtc AS s FROM ${table} WHERE reservationId = ?${table === 'reservation_custom_options' ? notDepartureCharge(database) : ''}`).all(reservationId));
        } catch {
          // A minimal schema without this table or its contrib columns.
        }
      }
      // specs/accounting/accounting-books-the-money-collected.md rule 17 — a paid line since removed still holds what it collected.
      lines.push(...removedContribsOf(reservationId));
      const sum = (values) => (values.every((v) => v == null)
        ? null
        : roundMoneyStrict(values.reduce((acc, v) => acc + Number(v || 0), 0)));
      return {
        deposit: sum([row.aa, row.ta, ...lines.map((l) => l.a)]),
        balance: sum([row.asol, row.tsol, ...lines.map((l) => l.s)]),
      };
    },
    // The same captures split by poste (specs/payments/reservation-refunds.md rule 35), so a trop-perçu can be
    // refunded on the poste it came from. `null` for a bucket that captured nothing.
    capturedScheduleContribsByPoste(reservationId) {
      const none = { deposit: null, balance: null };
      let row;
      try {
        row = database.prepare(`
          SELECT accommodationAcompteContribTtc AS aa, accommodationSoldeContribTtc AS asol,
                 touristTaxAcompteContribTtc AS ta, touristTaxSoldeContribTtc AS tsol
            FROM reservations WHERE id = ?`).get(reservationId);
      } catch {
        return none;
      }
      if (!row) return none;
      const lines = { options: [], resources: [] };
      for (const [table, poste] of [['reservation_options', 'options'], ['reservation_custom_options', 'options'], ['reservation_resources', 'resources']]) {
        try {
          lines[poste].push(...database.prepare(`SELECT acompteContribTtc AS a, soldeContribTtc AS s FROM ${table} WHERE reservationId = ?${table === 'reservation_custom_options' ? notDepartureCharge(database) : ''}`).all(reservationId));
        } catch {
          // A minimal schema without this table or its contrib columns.
        }
      }
      for (const removed of removedContribsOf(reservationId)) lines[removed.bucket === 'resources' ? 'resources' : 'options'].push(removed);
      const sumOf = (list, key) => r2(list.reduce((sum, l) => sum + Number(l[key] || 0), 0));
      const bucket = (accommodation, tax, key) => {
        const values = [accommodation, tax, ...lines.options.map((l) => l[key]), ...lines.resources.map((l) => l[key])];
        if (values.every((v) => v == null)) return null;
        return {
          accommodation: r2(Number(accommodation || 0)),
          touristTax: r2(Number(tax || 0)),
          options: sumOf(lines.options, key),
          resources: sumOf(lines.resources, key),
        };
      };
      return { deposit: bucket(row.aa, row.ta, 'a'), balance: bucket(row.asol, row.tsol, 's') };
    },
    // The just-assigned/overridden number, returned to the client after create/update so the fiche
    // field repopulates. Empty string when the column is absent (minimal schema) or unset.
    getReservationNumber(reservationId) {
      if (!HAS_RESERVATION_NUMBER) return '';
      const row = database.prepare('SELECT reservationNumber FROM reservations WHERE id = ?').get(reservationId);
      return (row && row.reservationNumber) || '';
    },
    // Dashboard card (specs/planning/dashboard-ical-new-reservations.md): every reservation created during
    // the last 24 hours, whatever its origin — a rolling window, so each one stays exactly 24 h
    // whatever the hour it arrived. Fully shaped server-side, ordered most-recent first.
    listNewReservations() {
      const rows = database.prepare(`
        SELECT r.id AS reservationId, r.startDate, r.endDate, r.createdAt,
               r.sourceType, r.sourcePlatformKey, r.platform, s.name AS sourceName,
               d.id AS siteDevisId,
               c.firstName, c.lastName, p.name AS propertyName
          FROM reservations r
          LEFT JOIN read_clients c      ON c.id = r.clientId
          LEFT JOIN read_properties p   ON p.id = r.propertyId
          LEFT JOIN ical_sources s ON s.id = r.sourceIcalSourceId
          LEFT JOIN reservations d ON d.kind = 'devis'
                                  AND d.convertedReservationId = r.id
                                  AND d.requestOrigin = 'public'
         WHERE r.kind = 'reservation'
           AND datetime(r.createdAt) > datetime('now', '-24 hours')
         ORDER BY datetime(r.createdAt) DESC, r.id DESC
      `).all();
      return rows.map((row) => {
        const clientName = `${String(row.firstName || '').trim()} ${String(row.lastName || '').trim()}`.trim();
        return {
          kind: 'stay',
          key: `reservation:${row.reservationId}`,
          to: `/reservations/${row.reservationId}`,
          reservationId: row.reservationId,
          clientName: clientName || `#${row.reservationId}`,
          propertyName: row.propertyName || '',
          platformLabel: newReservationOriginLabel(row),
          startDate: row.startDate || '',
          endDate: row.endDate || '',
          createdAt: row.createdAt || '',
        };
      });
    },
    // Dashboard « À vérifier » (specs/reservations/reservation-number-and-search.md rule 16): the stays the boot repair
    // numbered — possibly ghosts of a failed creation, still blocking their dates — until the operator
    // has looked at them. Empty on a schema without the stamp.
    listRepairedNumbers() {
      let rows;
      try {
        rows = database.prepare(`
          SELECT r.id AS reservationId, r.reservationNumber, r.startDate, r.endDate, r.numberRepairedAt,
                 c.firstName, c.lastName, p.name AS propertyName
            FROM reservations r
            LEFT JOIN read_clients c    ON c.id = r.clientId
            LEFT JOIN read_properties p ON p.id = r.propertyId
           WHERE r.kind = 'reservation' AND r.numberRepairedAt IS NOT NULL
           ORDER BY r.startDate, r.id
        `).all();
      } catch {
        return [];
      }
      return rows.map((row) => {
        const clientName = `${String(row.firstName || '').trim()} ${String(row.lastName || '').trim()}`.trim();
        return {
          reservationId: row.reservationId,
          reservationNumber: row.reservationNumber || '',
          clientName: clientName || 'Sans client',
          propertyName: row.propertyName || '',
          startDate: row.startDate || '',
          endDate: row.endDate || '',
          repairedAt: row.numberRepairedAt,
        };
      });
    },
    // The operator has checked it: off the card. False when there was nothing to acknowledge.
    acknowledgeRepairedNumber(reservationId) {
      try {
        return database.prepare('UPDATE reservations SET numberRepairedAt = NULL WHERE id = ? AND numberRepairedAt IS NOT NULL')
          .run(reservationId).changes > 0;
      } catch {
        return false;
      }
    },
    // Dashboard alert (specs/site/site-booking-notifications.md §3 rule 5): site-origin devis still
    // pending handling — requestOrigin='public', kind='devis', still draft, not yet converted, and
    // still valid (specs/site/site-booking-notifications.md rule 5a): `validUntil` is inclusive and a
    // missing one counts as expired, as in `isDevisExpired`. Disappears from the alert once the
    // operator changes its status / converts / deletes it, or once it has run out.
    listPendingPublicDevis(today = localTodayIso()) {
      const rows = database.prepare(`
        SELECT r.id, r.devisNumber, r.startDate, r.endDate, r.finalPrice, r.createdAt,
               c.firstName, c.lastName, p.name AS propertyName
          FROM reservations r
          LEFT JOIN read_clients c    ON c.id = r.clientId
          LEFT JOIN read_properties p ON p.id = r.propertyId
         WHERE r.kind = 'devis'
           AND r.requestOrigin = 'public'
           AND COALESCE(r.devisStatus, 'draft') = 'draft'
           AND r.convertedReservationId IS NULL
           AND substr(r.validUntil, 1, 10) >= ?
         ORDER BY datetime(r.createdAt) DESC, r.id DESC
      `).all(String(today).slice(0, 10));
      return rows.map((row) => {
        const clientName = `${String(row.firstName || '').trim()} ${String(row.lastName || '').trim()}`.trim();
        return {
          id: row.id,
          devisNumber: row.devisNumber || '',
          clientName: clientName || `#${row.id}`,
          propertyName: row.propertyName || '',
          startDate: row.startDate || '',
          endDate: row.endDate || '',
          finalPrice: Number(row.finalPrice || 0),
          createdAt: row.createdAt || '',
        };
      });
    },
    // Full reservation row, used by the contrib-capture path (force-item-to-complement.md)
    // to feed `calculateReservationQuote` with the latest persisted state at flip time.
    getRow(reservationId) {
      return database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
    },
    // ── Payment deadlines & cancellation (specs/payments/payment-schedule-and-cancellation.md) ──────────
    // Everything the deadline card could possibly be about: a reservation with an unpaid acompte or
    // solde — platform bookings included since specs/platforms/platform-payout-due-date.md, whose payout
    // deadline falls AFTER the stay. The state itself is decided by utils/paymentDeadlines (pure) —
    // this read only narrows the set.
    //
    // The 60-day floor is a coarse pre-filter, not the visibility rule: the real windows (30 days
    // after the departure for an own channel, 30 days after the payout deadline for a platform) are
    // applied in the pure layer, which is the only place that knows a row's channel and its driving
    // échéance (rule 21). It used to be 30 days here, which would have cut a platform row down to
    // nine days of visibility.
    listPaymentDeadlineCandidates(today) {
      return database.prepare(`
        SELECT r.id, r.reservationNumber, r.platform, r.startDate, r.endDate, r.finalPrice,
               r.depositAmount, r.depositPaid, r.depositDueDate,
               r.balanceAmount, r.balancePaid, r.balanceDueDate, r.platformCommissionAmount, r.platformPenaltyAmount,
               r.paymentAlertSnoozedUntil,
               c.firstName, c.lastName, c.email,
               p.name AS propertyName, p.cancelAfterBalanceDueDays,
               -- Has the guest ever actually been ASKED for this money? (rule 15) The pure layer needs
               -- it to tell « à demander » from « en retard », and to refuse to propose a cancellation
               -- over a solde nobody ever claimed (rule 12bis).
               -- A reminder sent by hand asks too: it is the request of an instance without online
               -- payment (specs/plugins/plugins-phase-3a-online-payment.md rule 25).
               -- The quote e-mail of a website request carries the same link (specs/emails/site-quote-email.md rule 14d): once it
               -- left with an acompte or full link minted for the stay, that request has been made. Conversion creates a new
               -- row and leaves the devis' log and links on the devis, so the stay is the reservation and its devis.
               (EXISTS (SELECT 1 FROM email_log l JOIN email_templates t ON t.id = l.templateId
                        WHERE l.reservationId = r.id AND t.stableKey IN ('deposit_request', 'deposit_reminder')
                          AND l.status = 'sent')
                OR (EXISTS (SELECT 1 FROM email_log l JOIN email_templates t ON t.id = l.templateId
                             WHERE (l.reservationId = r.id OR l.reservationId IN (SELECT d.id FROM reservations d WHERE d.convertedReservationId = r.id))
                               AND t.stableKey = 'site_quote' AND l.status = 'sent')
                    AND EXISTS (SELECT 1 FROM payment_links pl
                                 WHERE (pl.reservationId = r.id OR pl.reservationId IN (SELECT d.id FROM reservations d WHERE d.convertedReservationId = r.id))
                                   AND pl.type IN ('deposit', 'full')))) AS depositRequestSent,
               EXISTS (SELECT 1 FROM email_log l JOIN email_templates t ON t.id = l.templateId
                        WHERE l.reservationId = r.id AND t.stableKey IN ('balance_request', 'balance_reminder')
                          AND l.status = 'sent') AS balanceRequestSent
          FROM reservations r
          JOIN read_clients c ON c.id = r.clientId
          JOIN read_properties p ON p.id = r.propertyId
         WHERE r.kind = 'reservation'
           AND (
             -- Money outstanding on an échéance.
             (r.endDate >= date(@today, '-60 days')
              AND ((r.depositAmount > 0 AND r.depositPaid = 0)
                OR (r.balanceAmount > 0 AND r.balancePaid = 0)))
             -- specs/platforms/platform-payout-due-date.md §3.2bis — a platform booking carrying NO figures at
             -- all. The clause above cannot see it (every amount is 0), which is exactly why an
             -- import whose price was never entered went unnoticed for good. No date floor here: an
             -- amount missing from the books does not become acceptable by ageing (rule 29).
             OR (COALESCE(r.finalPrice, 0) = 0
                 AND COALESCE(r.depositAmount, 0) = 0
                 AND COALESCE(r.balanceAmount, 0) = 0
                 AND is_direct_channel(r.platform) = 0)
           )
         ORDER BY r.startDate, r.id
      `).all({ today });
    },
    // The booking channel alone — all the dunning guard needs to know before sending anything
    // (specs/platforms/platform-payout-due-date.md rule 20). Returns null when the reservation is gone.
    getPlatform(reservationId) {
      const row = database.prepare('SELECT platform FROM reservations WHERE id = ?').get(Number(reservationId));
      return row ? row.platform : null;
    },
    // The snapshot the cancellation needs: the reservation plus the client and property names that
    // the indemnity card freezes. Accepts an already-cancelled row so the controller can answer 409
    // rather than 404 on a double click.
    getForCancellation(reservationId) {
      return database.prepare(`
        SELECT r.*, c.firstName, c.lastName, c.email, p.name AS propertyName
          FROM reservations r
          JOIN read_clients c ON c.id = r.clientId
          JOIN read_properties p ON p.id = r.propertyId
         WHERE r.id = ? AND r.kind IN ('reservation', 'cancelled')
      `).get(Number(reservationId));
    },
    // The acompte's per-bucket contributions — the very shares accounting credited when it was
    // cashed, so the requalification avoir can mirror that entry line for line. NULL when the
    // reservation predates the contrib capture: the caller then books a single line.
    depositContribBuckets(reservationId) {
      const id = Number(reservationId);
      const row = database.prepare(`
        SELECT accommodationAcompteContribTtc AS accommodation, touristTaxAcompteContribTtc AS tax
          FROM reservations WHERE id = ?
      `).get(id);
      if (!row || row.accommodation == null) return null;
      const sumOf = (table) => Number(database.prepare(
        `SELECT COALESCE(SUM(acompteContribTtc), 0) AS total FROM ${table} WHERE reservationId = ?${table === 'reservation_custom_options' ? notDepartureCharge(database) : ''}`,
      ).get(id).total || 0);
      const removed = removedContribsOf(id);
      return {
        // Same reclass as the deposit entry: a legacy acompte that physically collected a share of
        // the tourist tax keeps it inside its accommodation bucket (accountingModel §deposit).
        accommodation: round2(Number(row.accommodation || 0) + Number(row.tax || 0)),
        options: round2(sumOf('reservation_options') + sumOf('reservation_custom_options') + removedOf(removed, 'options', 'a')),
        resources: round2(sumOf('reservation_resources') + removedOf(removed, 'resources', 'a')),
      };
    },
    // What the paid solde collected per bucket, from its contribs (the balance entry's own shares: the tax share an
    // older acompte captured rides on the solde's tax, out of its accommodation). NULL without them.
    soldeContribBuckets(reservationId) {
      const id = Number(reservationId);
      const row = database.prepare(`
        SELECT accommodationSoldeContribTtc AS accommodation, touristTaxSoldeContribTtc AS tax, touristTaxAcompteContribTtc AS acompteTax
          FROM reservations WHERE id = ?
      `).get(id);
      if (!row || row.accommodation == null) return null;
      const sumOf = (table) => Number(database.prepare(
        `SELECT COALESCE(SUM(soldeContribTtc), 0) AS total FROM ${table} WHERE reservationId = ?${table === 'reservation_custom_options' ? notDepartureCharge(database) : ''}`,
      ).get(id).total || 0);
      const removed = removedContribsOf(id);
      return {
        accommodation: Math.max(0, round2(Number(row.accommodation || 0) - Number(row.acompteTax || 0))),
        options: round2(sumOf('reservation_options') + sumOf('reservation_custom_options') + removedOf(removed, 'options', 's')),
        resources: round2(sumOf('reservation_resources') + removedOf(removed, 'resources', 's')),
        touristTax: round2(Number(row.tax || 0) + Number(row.acompteTax || 0)),
      };
    },
  };}

module.exports = { build };
