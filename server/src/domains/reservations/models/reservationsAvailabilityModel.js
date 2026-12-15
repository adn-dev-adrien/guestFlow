/**
 * Availability, baby-bed and resource stock checks.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const { todayIso: localTodayIso } = require('../../../shared/localDate');
const { formatDateNumeric } = require('../../../shared/dateFr');
const { timeToHour, addIsoDays, getNightBlocksFromTimes, EARLY_CHECKIN_BLOCK_HOUR, LATE_CHECKOUT_BLOCK_HOUR } = require('../utils/occupancy');
const { heldStays } = require('../../catalogue/utils/stayHolds');
const { peakCotsHeld, peakResourceHeld, cotsRefusal, resourceRefusal } = require('../../catalogue/utils/stockPeak');
const { dayPassed } = require('../../pricing/utils/pricing/stayClock');
const establishmentClosuresModel = require('../../calendar/models/establishmentClosuresModel');

function build(ctx) {
  const { database, model } = ctx;

  return {
    // ── Availability / capacity ──────────────────────────────────────────
    // Authoritative availability check (verbatim from the former route). Returns an error object or null.
    //
    // `options.allowPastDates` (default false) lifts ONLY the "startDate < today" guard. The
    // overlap/conflict/capacity/closure rules below are untouched — they remain correctness
    // checks even when the admin has flipped the past-reservation unlock in Paramètres.
    // See specs/reservations/admin-unlock-past-reservations.md §3.5 + §3.6.
    validateAvailability(propertyId, startDate, endDate, checkInTime, checkOutTime, excludeId, nightBlocks = getNightBlocksFromTimes(checkInTime, checkOutTime), options = {}) {
      // `options.alsoExcludeId`: a stay set aside as a duplicate comes back beside its keeper (calendar-property-parity rule 32); every other stay is still judged.
      const excluded = [excludeId, options.alsoExcludeId].filter(Boolean);
      const property = database.prepare('SELECT cleaningHours FROM properties WHERE id = ?').get(propertyId);
      const cleaning = property ? (property.cleaningHours ?? 3) : 3;

      const today = localTodayIso();
      if (dayPassed(startDate, today) && !options.allowPastDates) {
        return { error: 'Impossible de réserver dans le passé.' };
      }

      const newBLocksPrev = Number(nightBlocks.blocksPreviousNight || 0) === 1;
      const newBlocksNext = Number(nightBlocks.blocksNextNight || 0) === 1;
      const newEffStart = newBLocksPrev ? addIsoDays(startDate, -1) : startDate;
      const newEffEnd = newBlocksNext ? addIsoDays(endDate, 1) : endDate;

      // Bind EARLY_CHECKIN_BLOCK_HOUR and LATE_CHECKOUT_BLOCK_HOUR as parameters rather than
      // interpolating them. Even though they're trusted integer constants today, the previous
      // ${...} form triggered SQL-injection static-analysis warnings every time the file got
      // grep'd, and any future refactor that turned them into user-controlled values would
      // have produced a silent injection. Cleaned up in the 2026-06-01 security audit (M5).
      let overlapSql = `
        SELECT id
        FROM reservations
        WHERE kind = 'reservation'
          AND propertyId = ?
          AND (CASE WHEN CAST(SUBSTR(COALESCE(checkInTime,  '15:00'), 1, 2) AS INTEGER) * 60
                         + CAST(SUBSTR(COALESCE(checkInTime,  '15:00'), 4, 2) AS INTEGER) <= ?
                    THEN date(startDate, '-1 day') ELSE startDate END) < ?
          AND (CASE WHEN CAST(SUBSTR(COALESCE(checkOutTime, '10:00'), 1, 2) AS INTEGER) >= ?
                    THEN date(endDate,   '+1 day') ELSE endDate   END) > ?
      `;
      const overlapParams = [propertyId, EARLY_CHECKIN_BLOCK_HOUR * 60, newEffEnd, LATE_CHECKOUT_BLOCK_HOUR, newEffStart];
      if (excluded.length) { overlapSql += ` AND id NOT IN (${excluded.map(() => '?').join(',')})`; overlapParams.push(...excluded); }
      const strictOverlaps = database.prepare(overlapSql).all(...overlapParams);
      if (strictOverlaps.length > 0) {
        return { error: 'Ce logement est déjà réservé pour ces dates.' };
      }

      // specs/reservations/domain-privatization.md rule 9 — the stays other properties hold here (a privatization) are judged as the property's own.
      const held = heldStays({ propertyId, from: addIsoDays(startDate, -2), to: addIsoDays(endDate, 2), excludeIds: excluded });
      const heldName = (stay) => `${stay.label.charAt(0).toLowerCase()}${stay.label.slice(1)}`;
      const heldRange = (stay) => {
        const blocks = getNightBlocksFromTimes(stay.checkInTime, stay.checkOutTime);
        return {
          start: blocks.blocksPreviousNight ? addIsoDays(stay.startDate, -1) : stay.startDate,
          end: blocks.blocksNextNight ? addIsoDays(stay.endDate, 1) : stay.endDate,
        };
      };
      const heldOverlap = held.find((stay) => heldRange(stay).start < newEffEnd && heldRange(stay).end > newEffStart);
      if (heldOverlap) {
        return { error: `Ce logement est pris par la ${heldName(heldOverlap)} sur ces dates.`, code: 'DATES_UNAVAILABLE' };
      }

      let prevSql = "SELECT checkOutTime FROM reservations WHERE kind = 'reservation' AND propertyId = ? AND endDate = ?";
      const prevParams = [propertyId, startDate];
      if (excluded.length) { prevSql += ` AND id NOT IN (${excluded.map(() => '?').join(',')})`; prevParams.push(...excluded); }
      const prevRes = database.prepare(prevSql).get(...prevParams);
      if (prevRes) {
        const prevCheckOut = timeToHour(prevRes.checkOutTime || '10:00');
        const newCheckIn = timeToHour(checkInTime || '15:00');
        if (newCheckIn < prevCheckOut + cleaning) {
          const availH = String(Math.floor(prevCheckOut + cleaning)).padStart(2, '0');
          const availM = (prevCheckOut + cleaning) % 1 >= 0.5 ? '30' : '00';
          return {
            error: `Arrivée impossible à ${checkInTime || '15:00'}. Le logement n'est disponible qu'à partir de ${availH}:${availM} (départ ${prevRes.checkOutTime || '10:00'} + ${cleaning}h ménage).`,
          };
        }
      }

      const heldPrev = held.find((stay) => stay.occupied && stay.endDate === startDate);
      if (heldPrev) {
        const prevCheckOut = timeToHour(heldPrev.checkOutTime || '10:00');
        const newCheckIn = timeToHour(checkInTime || '15:00');
        if (newCheckIn < prevCheckOut + cleaning) {
          return {
            error: `Arrivée impossible à ${checkInTime || '15:00'} : la ${heldName(heldPrev)} quitte le logement à ${heldPrev.checkOutTime || '10:00'} (+ ${cleaning}h ménage).`,
            code: 'DATES_UNAVAILABLE',
          };
        }
      }

      let nextSql = "SELECT checkInTime FROM reservations WHERE kind = 'reservation' AND propertyId = ? AND startDate = ?";
      const nextParams = [propertyId, endDate];
      if (excluded.length) { nextSql += ` AND id NOT IN (${excluded.map(() => '?').join(',')})`; nextParams.push(...excluded); }
      const nextRes = database.prepare(nextSql).get(...nextParams);
      if (nextRes) {
        const newCheckOut = timeToHour(checkOutTime || '10:00');
        const nextCheckIn = timeToHour(nextRes.checkInTime || '15:00');
        if (newCheckOut + cleaning > nextCheckIn) {
          const maxCheckOut = nextCheckIn - cleaning;
          const maxH = String(Math.floor(maxCheckOut)).padStart(2, '0');
          const maxM = maxCheckOut % 1 >= 0.5 ? '30' : '00';
          return {
            error: `Départ à ${checkOutTime || '10:00'} + ${cleaning}h de ménage empêche l'arrivée du client suivant à ${nextRes.checkInTime || '15:00'}. L'heure de départ maximale est ${maxH}:${maxM}.`,
          };
        }
      }

      const heldNext = held.find((stay) => stay.occupied && stay.startDate === endDate);
      if (heldNext) {
        const newCheckOut = timeToHour(checkOutTime || '10:00');
        const nextCheckIn = timeToHour(heldNext.checkInTime || '15:00');
        if (newCheckOut + cleaning > nextCheckIn) {
          return {
            error: `Départ à ${checkOutTime || '10:00'} + ${cleaning}h de ménage empêche l'arrivée de la ${heldName(heldNext)} à ${heldNext.checkInTime || '15:00'}.`,
            code: 'DATES_UNAVAILABLE',
          };
        }
      }

      const coveringClosure = establishmentClosuresModel.findCoveringClosure(propertyId, newEffStart, newEffEnd);
      if (coveringClosure) {
        return {
          error: `Fermeture en place sur cette période : « ${coveringClosure.label} » du ${formatDateNumeric(coveringClosure.startDate)} au ${formatDateNumeric(coveringClosure.endDate)}.`,
          code: 'CLOSURE_COVERS_DATE',
        };
      }

      return null;
    },
    // Baby-bed availability (verbatim). excludeId optional (PUT).
    getBabyBedAvailability(propertyId, startDate, endDate, excludeId) {
      const allBabyBeds = database.prepare(`
        SELECT * FROM resources
        WHERE lower(name) = lower('Lit bébé') OR lower(name) = lower('Lit bebe')
      `).all();
      // An array: a stay a plugin composes over several properties (domain-privatization rule 30) — the global stock plus the scoped stock of any of them.
      const propertyIdNums = Array.isArray(propertyId) ? propertyId.map(Number) : null;
      const propertyIdNum = propertyId != null && !propertyIdNums ? Number(propertyId) : null;
      // Applicability from the resource_properties pivot (no rows = global). Robust if the table is absent.
      let scopeStmt = null;
      try { scopeStmt = database.prepare('SELECT propertyId FROM resource_properties WHERE resourceId = ?'); } catch { scopeStmt = null; }
      const scopedIdsFor = (id) => {
        if (!scopeStmt) return [];
        try { return scopeStmt.all(id).map((row) => Number(row.propertyId)); } catch { return []; }
      };
      const babyResources = allBabyBeds
        .map((r) => ({ ...r, scopedIds: scopedIdsFor(r.id) }))
        .filter((r) => r.scopedIds.length === 0
          || (propertyIdNums ? r.scopedIds.some((id) => propertyIdNums.includes(id)) : propertyIdNum != null && r.scopedIds.includes(propertyIdNum)));
      const babyTotal = babyResources.reduce((sum, r) => sum + Number(r.quantity || 0), 0);
      const babyHasGlobal = babyResources.some((r) => r.scopedIds.length === 0);
      const babyReserved = peakCotsHeld(database, { startDate, endDate, propertyId: babyHasGlobal ? null : propertyId, excludeId });
      return Math.max(0, Number(babyTotal) - babyReserved);
    },
    getResourceById(resourceId) {
      return database.prepare('SELECT * FROM resources WHERE id = ?').get(resourceId);
    },
    getResourceReservedQuantity(resourceId, startDate, endDate, excludeId) {
      return peakResourceHeld(database, { resourceId, startDate, endDate, excludeId });
    },
    // specs/devis/devis-accept-to-reservation.md rule 10, specs/planning/calendar-property-parity.md rule 31 — the stock a stored row
    // would take by becoming a stay: its cots and its lines that hold stock (hourly ones do not, rule 4 of
    // specs/plugins/plugins-phase-3c-hourly-resources.md). Returns the refusal, or null.
    // `excludeSelf`: the stay `id` already holds its stock on dates it may overlap (a platform moving it), so it never counts against itself.
    heldStockRefusal({ id, propertyId, startDate, endDate, babyBeds, excludeSelf = false }) {
      const excludeId = excludeSelf ? id : null;
      // Domain-privatization rule 30 — a composed stay draws on the stock of every property it occupies, not the lead's alone.
      const composed = id ? require('../utils/staySeams').stockPropertyIdsOf({ id }) : null;
      const cotsLeft = model.getBabyBedAvailability(composed || propertyId, startDate, endDate, excludeId);
      if (Number(babyBeds || 0) > cotsLeft) return cotsRefusal(cotsLeft);
      const lines = database.prepare(`
        SELECT rr.resourceId, rr.quantity, res.name, res.quantity AS stock
        FROM reservation_resources rr JOIN resources res ON res.id = rr.resourceId
        WHERE rr.reservationId = ? AND res.priceType != 'per_hour'
      `).all(id);
      for (const line of lines) {
        const left = Number(line.stock) - model.getResourceReservedQuantity(line.resourceId, startDate, endDate, excludeId);
        if (Number(line.quantity || 0) > left) return resourceRefusal(line.name, left);
      }
      return null;
    },
  };}

module.exports = { build };
