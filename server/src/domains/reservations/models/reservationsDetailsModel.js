/**
 * The detailed reservation (fiche payload) and the audit snapshot read back from the database.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const { cautionDefaultOf } = require('../../catalogue/utils/stayComposers');
const { originDisplay } = require('../../../shared/attributionChannel');
const { CUSTOM_OPTION_SIGNATURE_BASE, getOptionsSignature, getResourcesSignature } = require('../utils/reservationAudit');
const { computeBedLinenAlert } = require('../../catalogue/utils/bedLinenAdequacy');
const { LINEN } = require('../../settings/utils/pluginCatalogue');
const { computePaymentStatus } = require('../../pricing/utils/paymentStatus');
const { isPlatformCollectingTouristTax } = require('../../pricing/utils/pricing');
const { isNamedChannel } = require('../../catalogue/utils/saleChannel');
const { buildCheckoutComplement } = require('../utils/checkoutComplement');
const { notDepartureCharge } = require('../utils/departureChargeLines');
const { displayCountOf } = require('../utils/typedCounts');
const { isAdjustmentLine } = require('../utils/endOfStayAdjustment');
const { splitComplementByPoste, parseComplementAllocation } = require('../utils/complementAllocation');
const { complementGapBasisOf } = require('../utils/complementGapBasis');
const paymentLedger = require('../ports/paymentLedger');
const calendarPort = require('../ports/calendar');
const { buildOperationalCollection } = require('../utils/operationalCollection');
const { discountAmountCentsOf } = require('../../pricing/utils/pricing/discounts');
const { stayDiscountOf, stayDiscountHistoryText } = require('../../pricing/utils/stayDiscountInput');
const { ADDED_GUESTS_TAX_LABEL } = require('../../../shared/platformPaidGuests');
const { keyLines } = require('../../pricing/utils/pricing/lineKeys');
const { roundMoneyOrZero: round2, toCents } = require('../../../shared/money');
const { arrivalComplementDetailFromReservation, complementTaxIsAddition, deriveCommissionAmount, parseDetailLines, resolveEffectiveCaution } = require('./reservationsModelShared');

// The tourist tax a closed plan's installments book, in cents (specs/sas/arrival-complement-gap-lines.md rule 11): the rest's books follow it
// (rule 12). Read only for a closed plan that carries tax; null otherwise.
function planBookedTaxCentsOf(database, reservation) {
  if (Number(reservation.installmentsClosed || 0) !== 1 || !(Number(reservation.installmentsTarget || 0) > 0)) return null;
  const planTaxCents = Math.max(0, toCents(reservation.touristTaxTotal || 0) - toCents(reservation.touristTaxInComplementAmount || 0));
  if (planTaxCents <= 0) return null;
  const books = paymentLedger.create(database).planTaxBooks(reservation.id, planTaxCents);
  return books ? books.bookedTaxCents : null;
}

/**
 * specs/sas/adjustable-complement-amounts.md §3.6 — the floor of the arrival complement's adjustment (the tourist tax + the accommodation
 * auto-gap) and the ventilation the accounting will book. Read once per stay: the details payload carries it.
 * @param {object} reservation the stay's details payload, already carrying `complementGapBasis`, `touristTaxInComplementAmount`…
 * @param {{ detail: object[] }} arrivalDetail `arrivalComplementDetailFromReservation(reservation)`
 */
function complementAdjustmentOf(reservation, arrivalDetail) {
  const storedAllocation = parseComplementAllocation(reservation.complementAllocation);
  // specs/sas/arrival-complement-gap-lines.md rule 7 — an adjusted complement's postes are those of its auto amount.
  const posteAuto = storedAllocation && storedAllocation.auto != null ? storedAllocation.auto : Number(reservation.complementAmount || 0);
  const posteDetail = posteAuto === Number(reservation.complementAmount || 0)
    ? arrivalDetail.detail
    : arrivalComplementDetailFromReservation(reservation, { against: posteAuto }).detail;
  const posteBase = splitComplementByPoste(posteDetail, posteAuto);
  const accommodationShare = storedAllocation ? storedAllocation.accommodation : posteBase.accommodation;
  return {
    floor: round2(accommodationShare + posteBase.tax),
    accommodation: accommodationShare,
    tax: posteBase.tax,
    allocation: storedAllocation
      ? [
        { label: 'Hébergement', amount: storedAllocation.accommodation, locked: true },
        { label: 'Prestations', amount: storedAllocation.options },
        { label: 'Activités', amount: storedAllocation.resources },
        {
          label: complementTaxIsAddition(reservation, posteBase.tax) ? ADDED_GUESTS_TAX_LABEL : 'Taxe de séjour',
          amount: posteBase.tax,
          locked: true,
        },
      ].filter((poste) => poste.amount > 0)
      : null,
  };
}

function build(ctx) {
  const { customLineFacts, database, sessionPlacementsOf } = ctx;

  return {
    getByIdWithDetails(id) {
      const reservation = database.prepare(`
        SELECT r.*, c.lastName, c.firstName, c.email, c.phone, p.name as propertyName, p.photo as propertyPhoto,
          p.defaultCautionAmount as propertyDefaultCautionAmount,
          -- Capacity of the logement: the ceiling of the « personnes servies » stepper the arrival SAS
          -- shows on a card option (specs/options/card-option-served-persons.md §3.1 rule 3).
          p.maxGuests as propertyMaxGuests
        FROM reservations r
        JOIN read_clients c ON r.clientId = c.id
        JOIN read_properties p ON r.propertyId = p.id
        -- specs/payments/payment-schedule-and-cancellation.md §3.5 rule 26 — a cancelled stay stays
        -- reachable: its fiche opens read-only so the operator can see what was cancelled and why.
        -- A duplicate set aside (specs/planning/calendar-property-parity.md rule 22) opens read-only too.
        WHERE r.id = ? AND r.kind IN ('reservation', 'cancelled', 'superseded')
      `).get(id);
      if (!reservation) return null;
      const composedCaution = cautionDefaultOf(database, reservation.id);
      if (composedCaution != null) reservation.propertyDefaultCautionAmount = composedCaution;
      if (reservation.kind === 'superseded' && reservation.supersededByReservationId) {
        const keeper = database.prepare('SELECT reservationNumber FROM reservations WHERE id = ?').get(reservation.supersededByReservationId);
        reservation.supersededByReservationNumber = (keeper && keeper.reservationNumber) || null;
      }
      // specs/payments/caution-live-from-property.md §3: the caution amount is live from the property
      // (defaultCautionAmount) until it is received, then frozen to the collected amount.
      reservation.cautionAmount = resolveEffectiveCaution(reservation);
      // specs/site/site-traffic-analytics.md rule 19 — the ready-to-render origin of a website request.
      Object.assign(reservation, originDisplay(reservation));

      // `ro.*` already brings the new force-item-to-complement fields
      // (inComplement, acompteContribTtc, soldeContribTtc) — no need to enumerate.
      // `autoOptionType` is included so the client can tell apart manual vs auto options on load
      // (auto-options use a separate `autoOptionsInComplement` channel — spec §3.1).
      reservation.options = database.prepare(`
        SELECT ro.*, o.title, o.description, o.priceType as currentPriceType, o.price as currentUnitPrice,
          o.autoOptionType as autoOptionType, o.displayToClient as displayToClient,
          COALESCE(o.showsPlanningCard, 0) as lineIsCard, COALESCE(o.isCancellationInsurance, 0) as lineIsInsurance,
          COALESCE(
            NULLIF(ro.totalPrice, 0),
            NULLIF(round(COALESCE(ro.unitPrice, 0) * COALESCE(ro.billedUnits, ro.quantity, 0), 2), 0),
            round(COALESCE(o.price, 0) * COALESCE(ro.billedUnits, ro.quantity, 0), 2)
          ) as originalTotalPrice,
          ro.offered as offered
        FROM reservation_options ro
        JOIN read_options o ON ro.optionId = o.id
        WHERE ro.reservationId = ?
      `).all(id).map(({ lineIsCard, lineIsInsurance, ...line }) => ({
        ...line,
        // specs/options/non-card-option-served-persons.md rule 29 — what the dashboard and the SAS recap print.
        displayCount: displayCountOf(line, reservation, { isCard: Boolean(lineIsCard), isInsurance: Boolean(lineIsInsurance) }),
      }));

      // Option-driven planning cards (specs/options/option-planning-card.md §3.2): the per-reservation
      // selected occurrences are stored as a JSON string — parse them back to an array so the
      // fiche (ExtrasSection) can restore the checklist. Absent column / null → [].
      for (const opt of reservation.options) {
        if (typeof opt.cardOccurrences === 'string' && opt.cardOccurrences.trim()) {
          try { const parsed = JSON.parse(opt.cardOccurrences); opt.cardOccurrences = Array.isArray(parsed) ? parsed : []; }
          catch { opt.cardOccurrences = []; }
        } else {
          opt.cardOccurrences = [];
        }
      }

      const customOptions = database.prepare(`
        SELECT rco.id as customOptionId, rco.description as title, rco.description,
          MAX(COALESCE(rco.quantity, 1), 1) as quantity,
          ROUND(rco.amount / MAX(COALESCE(rco.quantity, 1), 1), 2) as unitPrice,
          MAX(COALESCE(rco.quantity, 1), 1) as billedUnits, 'per_stay' as priceType,
          CASE WHEN COALESCE(rco.offered, 0) = 1 THEN 0 ELSE rco.amount END as totalPrice,
          rco.amount as originalTotalPrice,
          COALESCE(rco.offered, 0) as offered,
          COALESCE(rco.inComplement, 0) as inComplement,
          COALESCE(rco.sasArrivalOrigin, 0) as sasArrivalOrigin,
          rco.sasLineKey as sasLineKey,
          rco.lineId as lineId,
          rco.acompteContribTtc as acompteContribTtc,
          rco.soldeContribTtc as soldeContribTtc,${customLineFacts()}
          1 as isCustom
        FROM reservation_custom_options rco
        WHERE rco.reservationId = ?${notDepartureCharge(database, 'rco')}
        ORDER BY rco.sortOrder, rco.id
      `).all(id);
      reservation.options = [...reservation.options, ...customOptions];

      // `rr.*` already brings the new force-item-to-complement fields — see options above.
      reservation.resources = database.prepare(`
        SELECT rr.*, rs.name, rs.note, rs.propertyId, rs.priceType,
          COALESCE(
            NULLIF(rr.totalPrice, 0),
            NULLIF(round(COALESCE(rr.unitPrice, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2), 0),
            round(COALESCE(rs.price, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2)
          ) as originalTotalPrice,
          rr.offered as offered
        FROM reservation_resources rr
        JOIN read_resources rs ON rr.resourceId = rs.id
        WHERE rr.reservationId = ?
      `).all(id).map((rr) => ({
        ...rr,
        // Hourly-scheduled sessions (specs/resources/resource-hourly-scheduling.md) parsed for the fiche editor.
        sessions: (() => { try { return rr.sessions ? JSON.parse(rr.sessions) : []; } catch { return []; } })(),
      })).map((rr) => ({ ...rr, sessionPlacements: sessionPlacementsOf(rr, id) }));

      // Rule 85 — a later sale of an article is a line of its own: the fiche edits the article's first line and carries the later ones as they are.
      for (const [table, list] of [['reservation_options', reservation.options.filter((x) => !x.isCustom)], ['reservation_resources', reservation.resources]]) {
        for (const { row, first } of keyLines(table, list)) row.laterLine = !first;
      }

      reservation.nights = database.prepare(`
        SELECT date, seasonLabel, pricingMode, price
        FROM reservation_nights
        WHERE reservationId = ?
        ORDER BY date
      `).all(id);

      reservation.customPrice = reservation.customPrice == null ? '' : Number(reservation.customPrice);
      // Manual deposit override (specs/payments/editable-deposit-amount.md): '' when auto, number when frozen —
      // mirrors customPrice so the form field repopulates correctly on load.
      reservation.depositAmountOverride = reservation.depositAmountOverride == null ? '' : Number(reservation.depositAmountOverride);
      reservation.clientGrossAmount = reservation.clientGrossAmount == null ? null : Number(reservation.clientGrossAmount);
      reservation.commissionAmount = deriveCommissionAmount(reservation);
      // specs/platforms/platform-commission-line.md — operator-entered platform commission; '' when unset so the
      // form's text field repopulates correctly on load (mirrors customPrice/depositAmountOverride).
      reservation.platformCommissionAmount = reservation.platformCommissionAmount == null ? '' : Number(reservation.platformCommissionAmount);
      // specs/platforms/platform-per-echeance-commission.md — the acompte commission; '' when unset so the form field repopulates.
      reservation.acompteCommissionAmount = reservation.acompteCommissionAmount == null ? '' : Number(reservation.acompteCommissionAmount);
      // specs/platforms/platform-payment-entry.md — brut (pins the total) + virement (reconciliation); '' when unset so
      // the form's fields repopulate correctly on load.
      reservation.platformGrossAmount = reservation.platformGrossAmount == null ? '' : Number(reservation.platformGrossAmount);
      reservation.platformPayoutAmount = reservation.platformPayoutAmount == null ? '' : Number(reservation.platformPayoutAmount);
      // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 2 — '' is not 0 here: it is what says
      // the brut was typed tourist-tax-excluded, and the fiche must be able to tell the two apart.
      reservation.platformTouristTaxAmount = reservation.platformTouristTaxAmount == null ? '' : Number(reservation.platformTouristTaxAmount);
      // specs/platforms/platform-host-statement-and-commission-vat.md rule 1 — '' is a statement not typed: no check on the lines.
      reservation.platformOptionsAmount = reservation.platformOptionsAmount == null ? '' : Number(reservation.platformOptionsAmount);
      reservation.complementAmount = Number(reservation.complementAmount || 0);
      reservation.complementPaid = Number(reservation.complementPaid || 0);
      reservation.complementPaidDate = reservation.complementPaidDate || null;
      // specs/sas/adjustable-complement-amounts.md §3.1 — '' when the bucket is on automatic, a number when
      // the operator froze it; mirrors `depositAmountOverride` so the form fields repopulate on load.
      reservation.complementAmountOverride = reservation.complementAmountOverride == null
        ? '' : Number(reservation.complementAmountOverride);
      reservation.endOfStayComplementAmountOverride = reservation.endOfStayComplementAmountOverride == null
        ? '' : Number(reservation.endOfStayComplementAmountOverride);
      // What the end-of-stay complement is worth WITHOUT the adjustment — the « Calcul auto (X €) »
      // hint. Its arrival twin comes from the live quote (`complementAmountAuto`), which the fiche
      // already refreshes on every keystroke.
      reservation.endOfStayComplementAmountAuto = round2(
        parseDetailLines(reservation.endOfStayComplementDetail)
          .filter((l) => !isAdjustmentLine(l))
          .reduce((sum, l) => sum + Number(l.amount || 0), 0),
      );
      const payment = computePaymentStatus(reservation);
      reservation.remainingDue = payment.remainingDue;
      reservation.paymentComplete = payment.paymentComplete;

      // Bed-linen adequacy flag for the planning arrival card (specs/planning/planning-arrival-alerts.md
      // §3 rule 6). Skipped for properties where bed linen is a default-offered option (the
      // operator doesn't manage linen per stay there). Absent while the `linen` plugin is not live
      // (specs/plugins/plugins-phase-2-hosts.md rule 17).
      if (require('../../settings/ports/pluginHost').registry.isLive(LINEN)) {
        const bedLinenProvidedByDefault = Boolean(database.prepare(`
          SELECT 1 FROM read_property_option_defaults d
          JOIN read_options o ON o.id = d.optionId
          WHERE d.propertyId = ? AND o.autoOptionType = 'bed_linen' AND d.offered = 1
          LIMIT 1
        `).get(reservation.propertyId));
        reservation.bedLinenAlert = computeBedLinenAlert({
          reservation,
          options: reservation.options,
          bedLinenProvidedByDefault,
        });
      }
      // specs/tourist-tax/per-platform-tourist-tax-three-way.md — the tourist-tax portion of the complement,
      // computed server-side so the SAS arrival recap can itemise a « Taxe de séjour » line. The tax
      // is in the complement ONLY when it's forced there (touristTaxInComplement = 1) or WE collect it
      // at arrival (case 3 `owner` = the platform does NOT charge the guest). Case 1 (platform collects
      // then reverses it to us) charges it in the BALANCE → NOT in the complement. Direct (balance) and
      // offered platforms (touristTaxTotal = 0) → 0.
      // Same reading as the engine (specs/plugins/plugins-phase-p-productisation.md rule 45): any named
      // channel, counted as direct or not, follows its platform's tax mode.
      const taxPlatform = String(reservation.platform || 'direct').toLowerCase();
      const weCollectAtArrival = isNamedChannel(taxPlatform)
        && Number(reservation.touristTaxTotal || 0) > 0
        && !isPlatformCollectingTouristTax(database, reservation.propertyId, taxPlatform, reservation.touristTaxModeSnapshot);
      // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 15 — a reversing platform's added guests pay
      // their share here; every surface that itemises the complement reads this one figure.
      reservation.touristTaxInComplementAmount = (
        Number(reservation.touristTaxInComplement || 0) === 1 || weCollectAtArrival
      ) ? Number(reservation.touristTaxTotal || 0) : Number(reservation.touristTaxAddedGuestsAmount || 0);
      // specs/sas/arrival-complement-gap-lines.md rule 1 — what names the complement's auto-gap line by line, for every reader of the itemisation.
      reservation.complementGapBasis = complementGapBasisOf(database, reservation);
      // Rule 11-12 — what the plan's installments booked of the tax: the books of the plan's rest follow it, the lines name the rest by the guest's arithmetic.
      reservation.installmentsBookedTaxCents = planBookedTaxCentsOf(database, reservation);
      // specs/sas/adjustable-complement-amounts.md §3.6 — everything the fiche needs to render the
      // adjustment field: the floor it may not go under (the tourist tax + the accommodation auto-gap,
      // neither of which an adjustment ever touches) and the ventilation the accounting will book,
      // ready to display. Decided here, rendered there.
      const arrivalDetail = arrivalComplementDetailFromReservation(reservation);
      reservation.complementAdjustment = complementAdjustmentOf(reservation, arrivalDetail);
      // specs/sas/defer-arrival-complement-to-checkout.md §3.2 rules 6-7 — the single « complément de fin
      // de séjour » the fiche renders when the operator deferred the arrival complement to check-out.
      // Server-built (amount + detail lines + paid state) so the client only renders it. The arrival auto amount it
      // draws is the stored one (an adjusted complement keeps the auto amount its postes were split from).
      const storedAllocation = parseComplementAllocation(reservation.complementAllocation);
      reservation.checkoutComplement = buildCheckoutComplement(reservation, arrivalDetail, {
        arrivalAuto: storedAllocation && storedAllocation.auto != null ? storedAllocation.auto : reservation.complementAmount,
        adjustment: reservation.complementAdjustment,
        override: reservation.complementAmountOverride,
      });
      // The stored end-of-stay lines, for the card when no live quote has answered yet.
      reservation.endOfStayComplementLines = parseDetailLines(reservation.endOfStayComplementDetail);
      // specs/planning/dashboard-collection-alert.md §4.3 — the day-of-operations « what's left to collect at
      // the door » block the Dashboard rows render. Deliberately NOT in the reception payload: the
      // receptionView whitelist drops it (it carries the acompte/solde states).
      reservation.operationalCollection = buildOperationalCollection(
        reservation,
        reservation.checkoutComplement,
      );
      // specs/platforms/grouped-platform-listings.md rule 23 — the grouped listing the fiche was imported from, null otherwise.
      reservation.icalListing = reservation.sourceIcalSourceId ? calendarPort.listingOfReservation(database, reservation.id) : null;
      return reservation;
    },
    getAuditSnapshotFromDb(reservationId) {
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      const options = database.prepare('SELECT optionId, quantity, totalPrice, COALESCE(inComplement, 0) as inComplement FROM reservation_options WHERE reservationId = ?').all(reservationId);
      const customOptions = database.prepare(`SELECT description, amount, offered, COALESCE(inComplement, 0) as inComplement FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)} ORDER BY sortOrder, id`).all(reservationId);
      const resources = database.prepare('SELECT resourceId, quantity, totalPrice, offered, COALESCE(inComplement, 0) as inComplement FROM reservation_resources WHERE reservationId = ?').all(reservationId);
      return {
        propertyId: Number(row.propertyId),
        clientId: Number(row.clientId),
        startDate: row.startDate || null,
        endDate: row.endDate || null,
        adults: Number(row.adults || 0),
        children: Number(row.children || 0),
        teens: Number(row.teens || 0),
        babies: Number(row.babies || 0),
        singleBeds: row.singleBeds === null ? null : Number(row.singleBeds),
        doubleBeds: row.doubleBeds === null ? null : Number(row.doubleBeds),
        babyBeds: row.babyBeds === null ? null : Number(row.babyBeds),
        checkInTime: row.checkInTime || null,
        checkOutTime: row.checkOutTime || null,
        platform: row.platform || null,
        totalPrice: Number(row.totalPrice || 0),
        touristTaxRate: Number(row.touristTaxRate || 0),
        touristTaxTotal: Number(row.touristTaxTotal || 0),
        discountPercent: Number(row.discountPercent || 0),
        discountTarget: ['extras', 'all'].includes(row.discountTarget) ? row.discountTarget : 'nights',
        discountAmountCents: discountAmountCentsOf(row.discountAmountCents),
        stayDiscount: stayDiscountHistoryText(stayDiscountOf(row)),
        customPrice: row.customPrice == null ? null : Number(row.customPrice),
        finalPrice: Number(row.finalPrice || 0),
        depositAmount: Number(row.depositAmount || 0),
        // Same reading as the payload side (disable-deposit-per-reservation rule 11): a 0 € acompte has
        // no deadline, whatever a row stored before rule 10 still holds.
        depositDueDate: round2(row.depositAmount) > 0 ? (row.depositDueDate || null) : null,
        depositAmountOverride: row.depositAmountOverride == null ? null : Number(row.depositAmountOverride),
        // The two adjusted complements the payload side carries: without them the stored value read as « none »
        // and every untouched save of an adjusted stay looked like an operator edit (refused on a past stay).
        complementAmountOverride: row.complementAmountOverride == null ? null : Number(row.complementAmountOverride),
        endOfStayComplementAmountOverride: row.endOfStayComplementAmountOverride == null ? null : Number(row.endOfStayComplementAmountOverride),
        depositPaidDate: row.depositPaidDate || null,
        balanceAmount: Number(row.balanceAmount || 0),
        balanceDueDate: row.balanceDueDate || null,
        balancePaidDate: row.balancePaidDate || null,
        complementAmount: Number(row.complementAmount || 0),
        complementPaid: Number(row.complementPaid || 0),
        complementPaidDate: row.complementPaidDate || null,
        clientGrossAmount: row.clientGrossAmount == null ? null : Number(row.clientGrossAmount),
        notes: row.notes || null,
        cautionAmount: Number(row.cautionAmount || 0),
        cautionReceived: Number(row.cautionReceived || 0),
        cautionReceivedDate: row.cautionReceivedDate || null,
        cautionReturned: Number(row.cautionReturned || 0),
        cautionReturnedDate: row.cautionReturnedDate || null,
        extraGuestSurchargeOffered: Number(row.extraGuestSurchargeOffered || 0),
        // Per-reservation deposit opt-out (specs/payments/disable-deposit-per-reservation.md).
        depositDisabled: Number(row.depositDisabled || 0),
        touristTaxInComplement: Number(row.touristTaxInComplement || 0),
        optionsSignature: getOptionsSignature([
          ...options,
          ...customOptions.map((line, idx) => ({
            optionId: CUSTOM_OPTION_SIGNATURE_BASE + idx,
            quantity: 1,
            totalPrice: Number(line.offered ? 0 : (line.amount || 0)),
            inComplement: Number(line.inComplement || 0),
          })),
        ]),
        resourcesSignature: getResourcesSignature(resources),
      };
    },
  };}

module.exports = { build };
