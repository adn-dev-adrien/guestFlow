/**
 * Devis conversions — devis → reservation and reservation → devis: the refusals, the line graph and
 * column carry-over, and the schedule the converted row gets. Built by `devisModel.js` on the shared
 * model context.
 */

const { composes } = require('../../catalogue/utils/stayComposers');
const { isGeneralDepositOff } = require('../../settings/utils/directPaymentPolicy');
const { stayDatesRefusal } = require('../../../shared/stayDates');
const { roundMoney } = require('../../pricing/utils/devisHelpers');
const { devisPromisesOnePayment, devisPromiseDueDate } = require('../../pricing/utils/paymentSchedule');
const { assignReservationNumberIfMissing } = require('../../reservations/utils/reservationNumber');
const { computeValidUntil } = require('../../pricing/utils/devisValidity');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { todayIso } = require('../../../shared/localDate');
const staySeams = require('../../reservations/utils/staySeams');
const { stayScheduleSettings } = require('../../catalogue/utils/stayComposers');
const { provenComplementAmount } = require('../../reservations/models/createdComplementRepair');
const reservationWrites = require('../../reservations/models/devisWritesModel');
const { sqliteNow, devisChannelOf } = require('../utils/devisRowHelpers');

function buildDevisConversion(ctx) {
  const { database, bookingLines } = ctx;
  // Copy a booking's line graph from one reservations row to another (used by both convert flows).
  // Delegated to the shared store so what was quoted is what gets booked, column for column:
  // scheduled occurrences, hourly sessions and Complément routing included
  // (specs/devis/devis-extras-parity-and-price-lock.md §3 rules 19-20).
  function copyLineGraph(fromId, toId) {
    bookingLines.copyLineGraph(fromId, toId);
  }

  // The row-level fields a conversion must carry across, when the target schema has them. They are
  // NOT part of the historic INSERT lists: a converted devis used to arrive with no breakfast time,
  // no offered extra-guest surcharge and no tariff snapshot (§3 rule 19).
  function carryOverColumns(sourceRow, targetId, extra = {}) {
    const values = {
      breakfastTime: sourceRow.breakfastTime || null,
      extraGuestSurchargeOffered: sourceRow.extraGuestSurchargeOffered ? 1 : 0,
      touristTaxInComplement: sourceRow.touristTaxInComplement ? 1 : 0,
      tariffSnapshot: sourceRow.tariffSnapshot || null,
      readsSaleLines: Number(sourceRow.readsSaleLines || 0) === 1 ? 1 : 0,
      // Devis-discount-line rule 12 — the stay discount survives acceptance (and the copy back to a devis).
      stayDiscountMode: sourceRow.stayDiscountMode || null,
      stayDiscountValue: sourceRow.stayDiscountValue == null ? null : sourceRow.stayDiscountValue,
      stayDiscountLabel: sourceRow.stayDiscountLabel || null,
      stayDiscountAmount: sourceRow.stayDiscountAmount == null ? null : sourceRow.stayDiscountAmount,
      stayDiscountShares: sourceRow.stayDiscountShares || null,
      // The fiche's « Remise % » target and fixed amount: without them the percent lands on the nights only.
      discountTarget: sourceRow.discountTarget || 'nights',
      discountAmountCents: sourceRow.discountAmountCents == null ? null : sourceRow.discountAmountCents,
      ...extra,
    };
    const names = Object.keys(values);
    if (names.length === 0) return;
    reservationWrites.updateReservationFields(database, names.map((n) => `${n} = ?`).join(', '), ...names.map((name) => values[name]), targetId);
  }

  function provenComplementOf(reservationId) {
    const sum = (table, amount) => {
      try {
        return Number(database.prepare(`SELECT COALESCE(SUM(${amount}), 0) AS t FROM read_${table}
          WHERE reservationId = ? AND COALESCE(offered, 0) = 0 AND COALESCE(inComplement, 0) = 1`).get(reservationId).t || 0);
      } catch { return 0; }
    };
    const row = database.prepare('SELECT finalPrice, touristTaxTotal, touristTaxInComplement, depositAmount, balanceAmount FROM read_reservations WHERE id = ?').get(reservationId);
    return provenComplementAmount({
      ...row,
      optionsTotal: sum('reservation_options', 'totalPrice'),
      customTotal: sum('reservation_custom_options', 'amount'),
      resourcesTotal: sum('reservation_resources', 'totalPrice'),
    }) || 0;
  }

  // The schedule a converted stay starts with. A devis owing one payment (D23, or stored with no acompte: rule 22)
  // gives it due on its validity date, never before today. A devis stored with an acompte outside D23 keeps its stored
  // columns as they were (rule 5 reading R33: the conversion keeps the devis's promise). An acompte link paid on
  // columns that still hold that acompte (not re-stored yet, specs/payments/deposit-blocks-the-dates.md rule 20) is the money
  // those columns asked for: the stay keeps them, never a 0 € acompte under a paid link.
  function convertedSchedule(devisRow, leadProperty, { paidLinkType = null } = {}) {
    const property = stayScheduleSettings(database, devisRow, leadProperty);
    const stored = {
      depositAmount: devisRow.depositAmount, depositDueDate: devisRow.depositDueDate,
      balanceAmount: devisRow.balanceAmount, balanceDueDate: devisRow.balanceDueDate,
    };
    if (paidLinkType === 'deposit' && Number(devisRow.depositAmount) > 0) return stored;
    const single = isDirectChannel(devisChannelOf(devisRow.platform)) && (isGeneralDepositOff(database) || devisPromisesOnePayment({
      startDate: devisRow.startDate, validUntil: devisRow.validUntil, balanceDaysBefore: property.balanceDaysBefore,
      depositAmount: devisRow.balanceAmount == null ? null : devisRow.depositAmount,
    }));
    if (!single) return stored;
    const read = ctx.resolvePaymentSchedule(devisRow, property);
    return {
      depositAmount: 0,
      depositDueDate: null,
      balanceAmount: read.balanceAmount,
      balanceDueDate: read.balanceAmount > 0 ? devisPromiseDueDate({ validUntil: devisRow.validUntil, bookingDate: todayIso() }) : null,
    };
  }

  // `options.allowConflict` is for the paid-link path only: the money is already in, so the stay is
  // created anyway and the caller flags the clash (specs/devis/devis-accept-to-reservation.md rules 9 and 10).
  // `options.paidLinkType` names the link whose payment converts (convertedSchedule).
  function convertOnce(id, options) {
    const numId = Number(id);
    // Unpaid-quote spec rule 3 — a quote whose promo use was given back and whose code is exhausted since converts at the price without the discount (the gap is due on the fiche).
    ctx.settleGonePromo(numId);
    let devisRow = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(numId);
    if (!devisRow) return { error: 'Devis non trouvé', status: 404 };
    if (devisRow.convertedReservationId) return { error: 'Ce devis a déjà été converti en réservation', status: 400 };
    // specs/tech/reservations-backend-mvc.md rule 13 — the stay takes the devis's dates as stored, past the horizon or not.
    const datesRefusal = stayDatesRefusal(devisRow.startDate, devisRow.endDate, { stored: devisRow });
    if (datesRefusal) return datesRefusal;
    // Multi-property-stays rule 4 — a composed devis stored on a named channel is refused on a manual conversion; the payment-link readers never see it,
    // and the paid-link path (`allowConflict`) converts it: the money is in.
    const channelRefusal = options.allowConflict ? null : staySeams.conversionChannelRefusal(devisRow);
    if (channelRefusal) return channelRefusal;
    // Rule 23 — a devis stored before the rule on another channel converts as the direct sale its link charged (migration at boot; here for a row stored since).
    if (ctx.normalizeChannelOf(numId)) devisRow = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(numId);
    const property = database.prepare('SELECT * FROM read_properties WHERE id = ?').get(devisRow.propertyId);
    if (!property) return { error: 'Logement introuvable', status: 404 };

    if (!options.allowConflict) {
      // Rule 10 — a plugin that composes the stay may refuse its conversion (taken properties, outside bookings) before the lead property is judged.
      const pluginRefusal = staySeams.conversionRefusal(devisRow);
      if (pluginRefusal) return pluginRefusal;
      const { getNightBlocksFromTimes } = require('../../reservations/utils/occupancy');
      const reservations = require('../../reservations/models/reservationsModel').create(database);
      const unavailable = reservations.validateAvailability(
        devisRow.propertyId, devisRow.startDate, devisRow.endDate, devisRow.checkInTime, devisRow.checkOutTime,
        null, getNightBlocksFromTimes(devisRow.checkInTime, devisRow.checkOutTime), { allowPastDates: true },
      );
      if (unavailable) return { error: unavailable.error, status: 409, code: 'DATES_UNAVAILABLE' };
      // Rule 2 of edit-reservation-blocked-by-overlap — the beds the property does not have are refused on a conversion as on a creation.
      // Composed-stay-solo-parity rules 6-7 — never against the lead property of a composed devis (its beds are judged property by property), and « Forcer l'enregistrement » lifts it.
      const bedsJudged = !options.forceCapacity && !composes(database, devisRow.id);
      for (const [column, label] of bedsJudged ? [['singleBeds', 'simples'], ['doubleBeds', 'doubles']] : []) {
        const wanted = devisRow[column];
        if (wanted != null && wanted !== '' && Number(wanted) > Number(property[column] || 0)) {
          return {
            error: `Le nombre de lits ${label} (${wanted}) dépasse la capacité du logement (${property[column] || 0}).`,
            status: 400, code: 'BEDS_OVER_CAPACITY',
          };
        }
      }
      // Rule 10 — a devis holds no stock: this is the only place left to judge it.
      const noStock = reservations.heldStockRefusal(devisRow);
      if (noStock) return { error: noStock, status: 409, code: 'STOCK_UNAVAILABLE' };
    }

    // D23 (specs/payments/deposit-blocks-the-dates.md rule 19) — the stay owes what the devis asked for: its schedule as the
    // devis reads it, the single payment of a devis whose solde fell on or before its validity date included,
    // due on that date (never before today: an expired quote converted late). The engine keeps it on the
    // reservation's later saves (scheduleQuoteInputs → devisPromise).
    const schedule = convertedSchedule(devisRow, property, { paidLinkType: options.paidLinkType || null });

    const tx = database.transaction(() => {
      const info = reservationWrites.insertReservationFromDevis(database, devisRow.propertyId, devisRow.clientId, devisRow.startDate, devisRow.endDate, devisRow.adults, devisRow.children, devisRow.teens, devisRow.babies, devisRow.singleBeds, devisRow.doubleBeds, devisRow.babyBeds, devisRow.checkInTime, devisRow.checkOutTime, devisRow.platform, devisRow.totalPrice, devisRow.touristTaxRate, devisRow.touristTaxTotal, devisRow.discountPercent, devisRow.customPrice, devisRow.finalPrice, schedule.depositAmount, schedule.depositDueDate, schedule.balanceAmount, schedule.balanceDueDate, devisRow.cautionAmount, devisRow.notes);
      const reservationId = info.lastInsertRowid;
      copyLineGraph(numId, reservationId);
      staySeams.carryOnConversion(numId, reservationId);
      // The guest already told us how they read and when they want breakfast — the reservation must
      // not ask again (§3 rule 19). `pdfLanguage` becomes the reservation's `emailLanguage`: the
      // operator picked EN for the quote, the automatic emails follow.
      //
      // `requestOrigin` travels too (specs/site/site-english-version.md rule 13). Until it did, a
      // reservation born of a website request looked internal the moment it became real: the origin
      // badge lived only on the devis, so the site's share of the bookings disappeared exactly when
      // the booking stopped being hypothetical. `pdfLanguage` follows for the same reason — the
      // quote PDF and the emails read from two different columns.
      carryOverColumns(devisRow, reservationId, {
        emailLanguage: String(devisRow.pdfLanguage || 'fr').toLowerCase() === 'en' ? 'en' : 'fr',
        pdfLanguage: String(devisRow.pdfLanguage || 'fr').toLowerCase() === 'en' ? 'en' : 'fr',
        requestOrigin: devisRow.requestOrigin || null,
        // The source travels with the origin (specs/site/site-traffic-analytics.md rule 17), for the same
        // reason: dropped here, the site's share would vanish the moment a booking became real.
        attributionChannel: devisRow.attributionChannel || null,
        attributionLabel: devisRow.attributionLabel || null,
        attribution: devisRow.attribution || null,
        attributionAt: devisRow.attributionAt || null,
      });
      // specs/sas/force-item-to-complement.md rule 19 — the arrival complement travels with the lines it is
      // made of (written after the routing columns above). A devis stored before it kept that amount
      // is given the one its own totals prove.
      const stored = roundMoney(devisRow.complementAmount || 0);
      const proven = stored > 0 ? stored : provenComplementOf(reservationId);
      if (proven > 0) reservationWrites.updateReservationsComplementAmount(database, proven, reservationId);
      // Newly-real reservation → give it a number (specs/reservations/reservation-number-and-search.md §3 rule 5).
      assignReservationNumberIfMissing(database, reservationId);

      reservationWrites.markDevisConverted(database, reservationId, numId);

      const insertHistory = reservationWrites.prepareInsertReservationHistory(database);
      for (const entry of database.prepare('SELECT id, eventType, changedFields, createdAt FROM read_reservation_history WHERE reservationId = ? ORDER BY createdAt ASC').all(numId)) {
        insertHistory.run(reservationId, entry.eventType, entry.changedFields, entry.createdAt);
      }
      require('../../reservations/utils/staleLinksOfStay').retireStaleLinksOfStay(database, reservationId);
      // specs/payments/payment-link-lifecycle.md rule 32 (Adrien's case b) — the first of two devis paid holds the nights
      // (its paid link is money, rule 37) and withdraws the other's link; a « Convertir » without money takes nothing.
      require('../../reservations/utils/datesTaken').withdrawForStay(database, reservationId);
      return reservationId;
    });
    const reservationId = tx();
    // specs/site/promo-codes.md rule 9 — the quote became a stay: the promo code's held use becomes a confirmed one, now naming the reservation.
    const stayNumber = (database.prepare('SELECT reservationNumber FROM read_reservations WHERE id = ?').get(reservationId) || {}).reservationNumber;
    require('../../pricing/utils/promoCodes').confirm(`lodging:${numId}`, { label: `Réservation ${stayNumber || reservationId}`, path: `/reservations/${reservationId}` });
    return { ok: true, data: { success: true, reservationId } };
  }

  // A conversion that fails gives back the re-pricing it began with (`settleGonePromo`): the quote stays as the guest was shown it.
  function convertToReservation(id, options = {}) {
    const refusal = { current: null };
    try {
      return database.transaction(() => {
        const result = convertOnce(id, options);
        if (result.error) { refusal.current = result; throw new Error('conversion refused'); }
        return result;
      })();
    } catch (err) {
      if (refusal.current) return refusal.current;
      throw err;
    }
  }

  // specs/payments/payment-link-lifecycle.md rules 46 and 55, readings of 2026-11-01 (audit R11-2, review of #915) — the devis
  // copies the stay's nights, so it is judged like any devis creation. A source that holds them refuses its own copy
  // with its own reason and is never listed: the operator is on that fiche. `locksStay` marks the refusals the stay
  // itself causes (its nights closed, or held by itself), which the fiche shows before the action is tried.
  function convertRefusalOf(reservation) {
    const sessionsRefusal = () => ({ locksStay: true, refusal: { ...ctx.NO_SESSIONS_ON_DEVIS, error: 'Des séances de bain sont placées sur la fiche : retirez-les avant de la transformer en devis.' } });
    const range = { propertyId: reservation.propertyId, startDate: reservation.startDate, endDate: reservation.endDate };
    const stayIds = ctx.propertyIdsOfStay({}, reservation, range);
    const closed = ctx.everyProperty(stayIds, ctx.closedDatesRefusal, range);
    if (closed) return { locksStay: true, refusal: { ...closed, error: 'Logement fermé sur ces dates : devis non créé.' } };
    const { heldOverlaps, stayRefs } = require('../../reservations/utils/datesTaken');
    const holders = [...new Map(stayIds.flatMap((propertyId) => heldOverlaps(database, { ...range, propertyId })).map((row) => [Number(row.id), row])).values()]
      .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)) || a.id - b.id);
    const others = holders.filter((row) => Number(row.id) !== Number(reservation.id));
    const own = others.length < holders.length;
    // The stay's own lock (platform / already paid) is the reason that stays after the sessions are gone: it is named first (loop r3 prod-data-r3-4).
    if (!own && ctx.hasPlacedSessions(reservation.id)) return sessionsRefusal();
    if (holders.length === 0) return null;
    const ownReason = isDirectChannel(reservation.platform) ? 'Séjour déjà payé : devis non créé.' : 'Séjour de plateforme : devis non créé.';
    return {
      locksStay: own,
      refusal: {
        error: own ? ownReason : 'Dates déjà réservées : devis non créé.', status: 409, code: 'DATES_HELD',
        stays: stayRefs(database, others, String(range.startDate).slice(0, 4)),
      },
    };
  }

  function convertToDevisLockedReason(reservationId) {
    const reservation = database.prepare("SELECT id, propertyId, startDate, endDate, platform FROM read_reservations WHERE id = ? AND kind = 'reservation'").get(Number(reservationId));
    if (!reservation) return null;
    const refused = convertRefusalOf(reservation);
    return refused && refused.locksStay ? refused.refusal.error : null;
  }

  function convertFromReservation(reservationId) {
    const numId = Number(reservationId);
    const reservation = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'reservation'").get(numId);
    if (!reservation) return { error: 'Réservation introuvable', status: 404 };

    const refused = convertRefusalOf(reservation);
    if (refused) return refused.refusal;

    const devisNumber = database.generateDevisNumber();

    // §3.1 + §3.2 — populate createdAt + validUntil on the new devis row (rules 2 + 8).
    const createdAt = sqliteNow();
    const createdAtDate = todayIso();
    const quoteValidityDays = ctx.readQuoteValidityDays();
    const validUntil = computeValidUntil({ createdAtIsoDate: createdAtDate, startDateIso: reservation.startDate, quoteValidityDays }) || null;
    // The quote's own schedule, as findById will read it: its acompte due on its validity date, or no acompte
    // at all when its solde falls on or before that date (D23, specs/payments/deposit-blocks-the-dates.md rule 19).
    const property = database.prepare('SELECT id, depositPercent, balanceDaysBefore FROM read_properties WHERE id = ?').get(reservation.propertyId);
    const schedule = ctx.resolvePaymentSchedule(
      { ...reservation, validUntil, createdAt },
      { ...property, depositEnabled: ctx.readDepositEnabled(reservation.propertyId) },
    );

    const tx = database.transaction(() => {
      const info = reservationWrites.insertDevisCopy(database, devisNumber, reservation.propertyId, reservation.clientId, reservation.startDate, reservation.endDate, reservation.adults, reservation.children, reservation.teens, reservation.babies, reservation.singleBeds, reservation.doubleBeds, reservation.babyBeds, reservation.checkInTime, reservation.checkOutTime, devisChannelOf(reservation.platform), reservation.totalPrice, reservation.touristTaxRate, reservation.touristTaxTotal, reservation.discountPercent, reservation.customPrice, reservation.finalPrice, schedule.depositAmount, schedule.depositDueDate, schedule.balanceAmount, schedule.balanceDueDate, reservation.cautionAmount || 0, reservation.notes, validUntil, createdAt);
      const devisId = info.lastInsertRowid;
      copyLineGraph(numId, devisId);
      staySeams.carryOnConversion(numId, devisId);
      // Symmetric to the devis → réservation direction: the quote inherits what the fiche holds,
      // including the tariff the stay is priced under.
      carryOverColumns(reservation, devisId, {
        pdfLanguage: String(reservation.emailLanguage || 'fr').toLowerCase() === 'en' ? 'en' : 'fr',
      });
      return devisId;
    });
    const devisId = tx();
    return { ok: true, status: 201, data: ctx.findById(devisId) };
  }

  return { convertToReservation, convertToDevisLockedReason, convertFromReservation };
}

module.exports = { buildDevisConversion };
