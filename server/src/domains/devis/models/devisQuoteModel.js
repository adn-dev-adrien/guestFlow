/**
 * Devis pricing — the quote computed for a devis body (price lock included), the engine input rebuilt
 * from a stored devis, the recompute, and the « Prolonger » extension preview/apply.
 * Built by `devisModel.js` on the shared model context.
 */

const db = require('../../../database');
const { composes } = require('../../catalogue/utils/stayComposers');
const { calculateReservationQuote } = require('../../pricing/utils/pricing');
const { stayDatesRefusal } = require('../../../shared/stayDates');
const { roundMoney } = require('../../pricing/utils/devisHelpers');
const { fixedDiscountEuros } = require('../../pricing/utils/pricing/discounts');
const { stayDiscountOf, hasStayDiscountFields } = require('../../pricing/utils/stayDiscountInput');
const { isDevisExpired, isDevisExtendable, computeValidUntil } = require('../../pricing/utils/devisValidity');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { getTodayIsoDate } = require('../../pricing/utils/reservationHelpers');
const { todayIso } = require('../../../shared/localDate');
const quotePostProcessors = require('../../catalogue/utils/quotePostProcessors');
const insuranceOffer = require('../../reservations/utils/insuranceOffer');
const resourceOffer = require('../../catalogue/utils/resourceOffer');
const { numberRepeatedCustomLines, isPricedCustomLine } = require('../../pricing/utils/pricing/storedLines');
const { devisChannelOf } = require('../utils/devisRowHelpers');

function buildDevisQuote(ctx) {
  const { database, bookingLines } = ctx;
  // ---- quote building (shared by create/update) ----
  // `existing` is the stored devis row when updating, null on create. A stored devis that has NOT
  // expired keeps the prices it was issued at — same lock, same engine inputs as a saved reservation
  // (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 13). An expired one — or one the operator
  // explicitly refreshed via « Actualiser les tarifs » — is re-quoted at today's tariffs (rule 14).
  function resolveLockedPricing(body, existing) {
    if (!existing || !existing.id) return {};
    if (body.refreshPricingToCurrent) return {};
    if (isDevisExpired(existing.validUntil, todayIso())) return {};
    // Changing the logement or the stay range invalidates the snapshot: those lines priced something
    // else. Mirrors `isExistingReservationPricingLocked` on the fiche.
    // A composed stay (privatization rule 17bis) is filed under its lead property, which the largest occupied one decides: only its dates are its placement.
    const samePlacement = (composes(db, existing.id) || Number(body.propertyId || existing.propertyId) === Number(existing.propertyId))
      && (body.startDate || existing.startDate) === existing.startDate
      && (body.endDate || existing.endDate) === existing.endDate;
    if (!samePlacement) return {};
    return bookingLines.getPricingSnapshot(Number(existing.id));
  }

  function computeQuote(body, existing, property) {
    // Read autoOptionType + autoEnabled so we drop ONLY engine-managed auto-options (the engine
    // re-adds those from the chosen check-in/out times). Options that merely carry an autoOptionType
    // label but are NOT auto-enabled — breakfast, bed/bathroom linen offered as normal add-ons, incl.
    // property option defaults — must be honoured when explicitly selected. Previously the blanket
    // `?.autoOptionType` filter dropped them, so site visitors lost them on the devis
    // (specs/site/site-booking-notifications.md §1). `SELECT *` stays resilient to partial/test schemas
    // that lack the autoEnabled column (→ undefined → treated as not engine-managed → kept).
    const optionMetaById = new Map(
      database.prepare('SELECT * FROM read_options').all().map((opt) => [Number(opt.id), opt])
    );
    const isEngineManagedAuto = (optionId) => {
      const meta = optionMetaById.get(Number(optionId));
      return Boolean(meta && meta.autoOptionType && Number(meta.autoEnabled || 0) === 1);
    };
    // `cardOccurrences` and `sessions` are what the fiche schedules — the checked mornings of a
    // planning-card option, the booked hours of an hourly resource. Dropping them here is what used
    // to make the engine treat those lines as « not taken » and return nothing at all, so the option
    // and its price vanished from the devis (specs/devis/devis-extras-parity-and-price-lock.md §1 root
    // cause 2). They are forwarded verbatim, exactly like the reservation controller does.
    // On a devis an unflagged line stays OUT of the Complément — whatever the platform. A quote shows
    // the guest one total, not a payment plan, so the engine's « non-direct platform ⇒ everything in
    // Complément » default (specs/sas/force-extras-complement-on-platform.md §3) is neutralised by pinning
    // 0; an explicit operator flag still wins and is carried into the reservation at conversion
    // (specs/devis/devis-extras-parity-and-price-lock.md §3 rules 17-18).
    const routing = (value) => (value != null ? value : 0);
    const selectedOptions = (body.selectedOptions || []).map((o) => ({
      optionId: Number(o.optionId), quantity: Number(o.quantity || 1),
      unitPrice: o.unitPrice != null ? Number(o.unitPrice) : undefined,
      // The property a line of a composed stay is sold on (specs/reservations/multi-property-stays.md rule 15).
      ...(o.propertyId != null && o.propertyId !== '' ? { propertyId: Number(o.propertyId) } : {}),
      // A line sold for the whole stay (specs/reservations/composed-stay-shared-options.md rule 3).
      ...(o.stayWide ? { stayWide: true } : {}),
      ...(o.cardOccurrences !== undefined ? { cardOccurrences: o.cardOccurrences } : {}),
      // Served persons of a card option (specs/options/card-option-served-persons.md §3.2 rule 10): same
      // reason as the moments — dropping it would re-bill the whole party on every recompute.
      ...(o.cardPersons !== undefined ? { cardPersons: o.cardPersons } : {}),
      ...(o.cardNights !== undefined ? { cardNights: o.cardNights } : {}),
      ...(o.countFollowsParty !== undefined ? { countFollowsParty: o.countFollowsParty } : {}),
      inComplement: routing(o.inComplement),
    })).filter((line) => !isEngineManagedAuto(line.optionId));
    // Rule 94 (loop t15 S15-3) — a repeated free label is numbered on the devis as on a stay (« Ménage (2) »), so the devis, its PDF and the
    // stay it converts into each carry lines of their own (a line's discount, payment and removal stay its own).
    const customOptions = numberRepeatedCustomLines((body.customOptions || []).map((line, index) => ({
      customKey: String(line.customKey || `custom_${index + 1}`),
      description: String(line.description || '').trim(),
      amount: Number(line.amount || 0), offered: Boolean(line.offered),
      inComplement: routing(line.inComplement),
    })).filter(isPricedCustomLine));
    const selectedResources = (body.selectedResources || []).map((r) => ({
      resourceId: Number(r.resourceId), quantity: Number(r.quantity || 1),
      unitPrice: r.unitPrice != null ? Number(r.unitPrice) : undefined, offered: Boolean(r.offered),
      ...(Array.isArray(r.sessions) ? { sessions: r.sessions } : {}),
      inComplement: routing(r.inComplement),
    }));
    const payloadResourceLines = (body.selectedResources || []).map((r) => ({
      resourceId: Number(r.resourceId), quantity: Number(r.quantity || 1),
      unitPrice: r.unitPrice != null ? Number(r.unitPrice) : undefined,
      billedUnits: r.billedUnits != null ? Number(r.billedUnits) : Number(r.quantity || 1),
      priceType: r.priceType || 'per_stay', totalPrice: Number(r.totalPrice || 0), offered: Boolean(r.offered),
    })).filter((line) => Number(line.totalPrice || 0) === 0 && Number(line.unitPrice || 0) > 0);
    // The stored snapshot wins when the devis is still valid; otherwise the payload's own
    // zero-priced resource lines keep their historic role (a caller-supplied unit price).
    const locked = resolveLockedPricing(body, existing);
    const lockedResourceLines = locked.lockedResourceLines || payloadResourceLines;

    const engineInput = {
      db: database,
      propertyId: Number(body.propertyId || existing?.propertyId),
      startDate: body.startDate || existing?.startDate,
      endDate: body.endDate || existing?.endDate,
      checkInTime: body.checkInTime || existing?.checkInTime || property.defaultCheckIn || '15:00',
      checkOutTime: body.checkOutTime || existing?.checkOutTime || property.defaultCheckOut || '10:00',
      adults: Number(body.adults ?? existing?.adults ?? 1),
      children: Number(body.children ?? existing?.children ?? 0),
      teens: Number(body.teens ?? existing?.teens ?? 0),
      babies: Number(body.babies ?? existing?.babies ?? 0),
      // specs/options/baby-bed-supplement.md — the cots drive their own derived line. `bookingId` is the
      // devis being edited (absent on creation), so a quote sent before the supplement existed keeps
      // the total the guest was shown.
      babyBeds: Number(body.babyBeds ?? existing?.babyBeds ?? 0),
      bookingId: existing?.id != null ? Number(existing.id) : undefined,
      discountPercent: Number(body.discountPercent ?? existing?.discountPercent ?? 0),
      // The fiche's target and fixed amount, carried by « Repasser en devis »: the engine otherwise prices the percent on the nights only.
      discountTarget: body.discountTarget ?? existing?.discountTarget,
      discountFixedAmount: fixedDiscountEuros(body.discountAmountCents ?? existing?.discountAmountCents),
      // Devis-discount-line rules 1, 12 — the body's own stay discount, or the stored one when the body does not speak of it.
      stayDiscount: stayDiscountOf(hasStayDiscountFields(body) ? body : existing),
      selectedOptions, customOptions, selectedResources,
      extraGuestSurchargeOffered: Boolean(body.extraGuestSurchargeOffered),
      customPrice: body.customPrice != null && body.customPrice !== '' ? Number(body.customPrice) : undefined,
      offeredOptionIds: body.offeredOptionIds, lockedResourceLines,
      // A stay a plugin composes (rule 13): the composition the body carries, or the stored one named by `bookingId`.
      stayComposition: body.stayComposition,
      lockedOptionLines: locked.lockedOptionLines,
      lockedNightlyBreakdown: locked.lockedNightlyBreakdown,
      // The tariff the devis was quoted under (tariff-recipes rule 12bis) — replayed while the quote
      // holds, dropped once it expires so the new recipe applies.
      lockedTariff: locked.lockedTariff,
      platform: body.platform || existing?.platform,
      touristTaxInComplement: body.touristTaxInComplement,
      // Public/site devis: bill planning-card options by quantity (unschedulable on the site) —
      // specs/site/public-planning-options.md. Admin devis leave this falsy (occurrence-based).
      planningCardAsQuantity: Boolean(body.planningCardAsQuantity),
      // specs/payments/payment-schedule-and-cancellation.md §3.1 — a quote's acompte is due by its validity
      // date; its solde stays stay-relative, clamped to the day the quote was issued.
      kind: 'devis',
      // A creation has no stored validity date yet — `create` computes it only after this call — so it
      // is derived here with the same rule. Without it the engine falls back to the clamped derivation
      // and a last-minute quote comes out due on its issue day while the document says it stands until
      // its validity date (specs/payments/deposit-blocks-the-dates.md rule 7).
      validUntil: body.validUntil || ctx.validUntilOf(existing, { startDate: body.startDate }),
      // A devis being CREATED has no `createdAt` yet, but it is being booked today — and the engine has
      // no clock. Passing null used to persist a schedule computed as if the booking day were unknown:
      // a solde deadline free to land in the past, and (specs/payments/deposit-blocks-the-dates.md rule 5) an
      // acompte on a stay too close to collect one, contradicting the fiche's own live recompute.
      bookingDate: existing?.createdAt || getTodayIsoDate(),
      // specs/payments/quote-full-or-installments.md rule 4 — a devis owes its single payment « never before today ».
      today: getTodayIsoDate(),
    };
    // specs/plugins/plugins-phase-3b-neat.md rule 5 — while no plugin offers the insurance, a devis keeps the
    // line it carries exactly as quoted, even past its validity, and cannot gain one.
    const gate = insuranceOffer.gateSelection({
      db: database, bookingId: existing?.id, selectedOptions: engineInput.selectedOptions, lockedOptionLines: engineInput.lockedOptionLines,
    });
    if (gate.error) return { error: gate.error.error, status: gate.error.status, code: gate.error.code };
    engineInput.selectedOptions = gate.selectedOptions;
    engineInput.lockedOptionLines = gate.lockedOptionLines;
    // « Offert » stays the stored one too (phase 3b rule 5).
    engineInput.offeredOptionIds = insuranceOffer.freezeOffered(engineInput.offeredOptionIds, gate);
    // The same for a resource sold by the hour while no plugin offers it (phase 3c rule 18).
    const resources = resourceOffer.gateResources({
      db: database, bookingId: existing?.id, selectedResources: engineInput.selectedResources, lockedResourceLines: engineInput.lockedResourceLines,
    });
    if (resources.error) return { error: resources.error.error, status: resources.error.status, code: resources.error.code };
    engineInput.selectedResources = resources.selectedResources;
    engineInput.lockedResourceLines = resources.lockedResourceLines;
    const quote = calculateReservationQuote(engineInput);
    // The insurance price a plugin sets (specs/plugins/plugins-phase-3b-neat.md rule 2): cache only — the
    // previews (public /quote, fiche calculate-price) warm it, so the devis bills what they announced.
    return quotePostProcessors.applySync({ engineInput, quote, calculate: calculateReservationQuote });
  }

  // ---- replay the quote of a PERSISTED devis (specs/devis/devis-pdf-total-parity.md §3.1) ----
  // The engine input rebuilt from the stored devis graph, in the exact shape `create`/`update` send.
  // Every field matters: dropping `offeredOptionIds` re-bills an offered option AND loses the
  // `includedInRate` deduction on the tourist-tax base — which is how the PDF used to print a total
  // 60 € above its own lines (§1). Routed through `computeQuote`, so the price lock and the
  // engine-managed auto-option filtering come for free.
  function engineInputFromPersistedDevis(full) {
    const lines = full.options || [];
    const catalogLines = lines.filter((line) => !line.isCustom);
    return {
      propertyId: full.propertyId,
      startDate: full.startDate, endDate: full.endDate,
      checkInTime: full.checkInTime, checkOutTime: full.checkOutTime,
      adults: full.adults, children: full.children, teens: full.teens, babies: full.babies,
      discountPercent: full.discountPercent,
      discountTarget: full.discountTarget,
      discountAmountCents: full.discountAmountCents,
      stayDiscountMode: full.stayDiscountMode, stayDiscountValue: full.stayDiscountValue, stayDiscountLabel: full.stayDiscountLabel,
      customPrice: full.customPrice != null && full.customPrice !== '' ? Number(full.customPrice) : undefined,
      selectedOptions: catalogLines.map((line) => ({
        optionId: Number(line.optionId), quantity: Number(line.quantity || 1),
        unitPrice: line.unitPrice != null ? Number(line.unitPrice) : undefined,
        cardOccurrences: line.cardOccurrences, cardPersons: line.cardPersons, cardNights: line.cardNights, countFollowsParty: line.countFollowsParty,
        inComplement: line.inComplement,
      })),
      customOptions: lines.filter((line) => line.isCustom).map((line) => ({
        customKey: String(line.customOptionId || line.title || ''),
        description: line.description || line.title || '',
        // `totalPrice` is zeroed on an offered line — the engine wants the real amount + the flag.
        amount: Number(line.originalTotalPrice ?? line.unitPrice ?? 0),
        offered: Boolean(line.offered), inComplement: line.inComplement,
      })),
      selectedResources: (full.resources || []).map((line) => ({
        resourceId: Number(line.resourceId), quantity: Number(line.quantity || 1),
        unitPrice: line.unitPrice != null ? Number(line.unitPrice) : undefined,
        offered: Boolean(line.offered), sessions: line.sessions, inComplement: line.inComplement,
      })),
      offeredOptionIds: catalogLines
        .filter((line) => Number(line.offered || 0) === 1)
        .map((line) => Number(line.optionId)),
      extraGuestSurchargeOffered: Boolean(full.extraGuestSurchargeOffered),
      touristTaxInComplement: full.touristTaxInComplement,
      platform: devisChannelOf(full.platform),
      // A public (site) devis bills planning-card options by quantity — replay it or the lines drift.
      planningCardAsQuantity: full.requestOrigin === 'public',
    };
  }

  // The quote a persisted devis is worth today, replayed from its own sold state. THE way to re-run
  // the engine on a stored devis: any other caller rebuilding its own input drifts from what the
  // fiche shows. Returns null when the devis (or its property) is gone or the engine refuses — the
  // caller then falls back to the stored row rather than serving a half-computed quote.
  function recomputeQuote(id) {
    const existing = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    if (!existing) return null;
    const property = database.prepare('SELECT * FROM read_properties WHERE id = ?').get(Number(existing.propertyId));
    if (!property) return null;
    try {
      const quote = computeQuote(engineInputFromPersistedDevis(ctx.enrichDevis(existing)), existing, property);
      return quote && quote.error ? null : quote;
    } catch { return null; }
  }

  // ---- re-issue an expired quote (specs/design-system/ui-review-2026-10-19-operations.md rule 20) ----
  // The save a « prolonger » performs: the stored quote, as it stands, re-priced at today's tariffs
  // with a validity window opened today. Built from the stored row so a preview and the save it
  // announces run the very same computation.
  function extensionPayload(existing) {
    const full = ctx.enrichDevis(existing);
    const today = todayIso();
    return {
      ...engineInputFromPersistedDevis(full),
      clientId: existing.clientId,
      status: existing.devisStatus,
      singleBeds: existing.singleBeds, doubleBeds: existing.doubleBeds, babyBeds: existing.babyBeds,
      cautionAmount: existing.cautionAmount,
      notes: existing.notes,
      pdfLanguage: existing.pdfLanguage,
      breakfastTime: existing.breakfastTime,
      validUntil: computeValidUntil({
        createdAtIsoDate: today, startDateIso: existing.startDate, quoteValidityDays: ctx.readQuoteValidityDays(),
      }),
    };
  }

  // The schedule lines a quote's figures read as: acompte then solde, or the single payment.
  function scheduleLines({ depositAmount, depositDueDate, balanceAmount, balanceDueDate, platform }) {
    const lines = [];
    if (Number(depositAmount) > 0) lines.push({ label: 'Acompte', amount: roundMoney(depositAmount), dueDate: depositDueDate || null });
    if (Number(balanceAmount) > 0) {
      const single = Number(depositAmount) <= 0 && isDirectChannel(devisChannelOf(platform));
      lines.push({ label: single ? 'Paiement intégral' : 'Solde', amount: roundMoney(balanceAmount), dueDate: balanceDueDate || null });
    }
    return lines;
  }

  function loadExtendable(id) {
    const existing = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    // specs/tech/reservations-backend-mvc.md rule 13 — an extension enters no date: the horizon holds none of them.
    const datesRefusal = stayDatesRefusal(existing.startDate, existing.endDate, { stored: existing });
    if (datesRefusal) return datesRefusal;
    if (!isDevisExtendable(existing, todayIso())) {
      return existing.devisStatus === 'converted'
        ? { error: 'Devis converti en réservation : sa validité ne se prolonge pas.', status: 409, code: 'DEVIS_CONVERTED' }
        : { error: 'Ce devis ne se prolonge pas : il est encore valable, ou déjà accepté.', status: 409, code: 'DEVIS_NOT_EXTENDABLE' };
    }
    return { existing };
  }

  // What « prolonger » would change, computed exactly as `extend` will, nothing written.
  function previewExtension(id) {
    const loaded = loadExtendable(id);
    if (loaded.error) return loaded;
    const { existing } = loaded;
    const property = database.prepare('SELECT * FROM read_properties WHERE id = ?').get(Number(existing.propertyId));
    if (!property) return { error: 'Logement introuvable', status: 404 };
    const payload = extensionPayload(existing);
    const quote = computeQuote(payload, existing, property);
    if (quote.error) return { error: quote.error, status: quote.status || 400, code: quote.code };
    const current = ctx.enrichDevis(existing);
    return {
      ok: true,
      data: {
        validUntil: payload.validUntil,
        current: {
          validUntil: current.validUntil,
          totalTtc: roundMoney(Number(existing.finalPrice || 0) + Number(existing.touristTaxTotal || 0)),
          schedule: scheduleLines({ ...current, platform: devisChannelOf(existing.platform) }),
        },
        next: {
          totalTtc: roundMoney(Number(quote.finalPrice || 0) + Number(quote.touristTaxTotal || 0)),
          schedule: scheduleLines({ ...quote, platform: devisChannelOf(existing.platform) }),
        },
      },
    };
  }

  function extend(id) {
    const loaded = loadExtendable(id);
    if (loaded.error) return loaded;
    return ctx.update(id, extensionPayload(loaded.existing));
  }

  /**
   * Unpaid-quote spec rules 3-4 — a quote about to be paid whose promo use was given back: the use is taken again while the code allows it; once the code is exhausted the quote
   * is re-priced without the code's discount (validity kept), so « Payer » and the conversion ask the price the stay really costs. → whether the quote was re-priced.
   */
  function settleGonePromo(id) {
    const existing = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    if (!existing || existing.convertedReservationId || !existing.stayDiscountMode) return false;
    if (require('../../pricing/utils/promoCodes').reclaim(`lodging:${Number(id)}`) !== 'gone') return false;
    const repriced = ctx.update(id, {
      ...extensionPayload(existing), validUntil: existing.validUntil, stayDiscountMode: null, stayDiscountValue: null, stayDiscountLabel: null,
    });
    if (repriced.error) return false;
    // The offer the guest was shown is the re-priced one now: a transfer at the new price must not be refused as « repriced ».
    if (existing.quoteOfferSnapshot) ctx.recordOfferSnapshot(id);
    return true;
  }

  return {
    computeQuote, recomputeQuote, previewExtension, extend, settleGonePromo,
  };
}

module.exports = { buildDevisQuote };
