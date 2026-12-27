/**
 * The fiche's pricing request bodies (specs/pricing/pricing-components.md rule 94 reading, loop t16 S16-2).
 *
 * `ReservationPage` asks the server for a quote in several places — the live preview, the quote taken at « Enregistrer » (whose
 * `resourceLines` the save stores), « Actualiser les tarifs », and the ledger's re-quote (built when sent, like the others). Each used to
 * build its own body, and a field added to one was missing from the others: the admin unlock reached the live preview only, so the
 * save stored the locked fiche's routing the preview had just lifted. One builder now, so they price the same request.
 *
 * Pure: no React, no fetching. The amounts, units and routing are all decided server-side; this only shapes the form into the wire
 * format (the line payloads below are also what the save itself posts).
 *
 *   selectedOptionsPayload(form, catalogue)  the catalogue lines the form edits (engine-derived options left out) + its later lines
 *   customOptionsPayload(customOptions, savedCustomKeys)  the free lines, trimmed; a line with no text or no amount is not sent; a line
 *                                            typed and not saved yet (`customKey` not in `savedCustomKeys`) is `newLine`
 *   selectedResourcesPayload(form)           the resource lines (with hourly sessions) + the later lines
 *   ficheQuoteBody(input, overrides)         the quote request; `input` = { form, propertyId, offeredOptionIds, lockedOptionUnits,
 *                                            lockedResourceUnits, forceCurrentPricing, refreshTouristTax, reservationId, devisId,
 *                                            newDevisQuoteMarker, unlockPast, catalogue, savedCustomKeys,
 *                                            stayComposition (a plugin's composition draft, sent as it is) }
 */
import { toWireOccurrences } from './cardOccurrences.js';

const routing = (value) => (value == null ? null : (value ? 1 : 0));

export function selectedOptionsPayload(form, catalogue) {
  return (form.selectedOptions || [])
    // Skip only engine-derived options (autoEnabled = 1), not the typed-default linen options (autoOptionType set, autoEnabled = 0).
    .filter((item) => Number((catalogue || []).find((o) => o.id === Number(item.optionId))?.autoEnabled || 0) !== 1)
    .map((item) => {
      const line = { optionId: item.optionId, quantity: item.quantity, inComplement: routing(item.inComplement) };
      // specs/reservations/multi-property-stays.md rule 15 — a line of a composed stay names the property it is sold on.
      // « Offered » is the line's own there (rule 17): never the page-wide set a one-property fiche reads.
      if (item.propertyId != null) {
        line.propertyId = Number(item.propertyId);
        if (item.offered != null) line.offered = Boolean(item.offered);
      }
      // Option-driven planning cards (specs/options/option-planning-card.md §3.4): the CHECKED occurrences ({date,time}); the server derives
      // billedUnits from them (authoritative).
      if (Array.isArray(item.cardOccurrences)) line.cardOccurrences = toWireOccurrences(item.cardOccurrences);
      // Served persons of that card option (specs/options/card-option-served-persons.md §3.2 rule 9): an intent, never a price.
      if (item.cardPersons != null) line.cardPersons = Number(item.cardPersons);
      if (item.cardNights != null) line.cardNights = Number(item.cardNights);
      if (item.countFollowsParty != null) line.countFollowsParty = Number(item.countFollowsParty) === 1 ? 1 : 0;
      // The bathrobe's stay part (specs/linen/bathrobe-stay-option.md §10): the server adds the sessions' units, once, on the quote and on the save.
      if (item.stayCount != null) line.stayCount = Number(item.stayCount);
      if (item.typedAtParty != null) line.typedAtParty = item.typedAtParty;
      if (item.typedAtNights != null) line.typedAtNights = item.typedAtNights;
      return line;
    })
    .concat(form.laterOptions || []);
}

export function customOptionsPayload(customOptions, savedCustomKeys = new Set()) {
  return (customOptions || [])
    .map((line, index) => ({
      customKey: String(line.customKey || `custom_${index + 1}`),
      customOptionId: line.customOptionId != null ? Number(line.customOptionId) : undefined,
      // A line typed on the fiche and not saved yet names no stored row: it is a new line, whatever its text (rule 94 reading, loop t16
      // S16-3 b) — never the row of a line removed in the same save under the same label. Once a save stored it (`savedCustomKeys`, the fiche
      // kept open without re-reading its ids — VS16-1) it is not new any more: no flag, the server finds its row by its text (rule 19).
      ...(line.customOptionId == null && !savedCustomKeys.has(String(line.customKey || `custom_${index + 1}`)) ? { newLine: true } : {}),
      description: String(line.description || '').trim(),
      amount: Number(line.amount || 0),
      offered: Boolean(line.offered),
      inComplement: routing(line.inComplement),
    }))
    .filter((line) => line.description && Number(line.amount || 0) > 0);
}

export function selectedResourcesPayload(form) {
  return (form.selectedResources || [])
    .map((item) => ({
      resourceId: item.resourceId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      offered: Boolean(item.offered),
      inComplement: routing(item.inComplement),
      // Hourly-scheduled sessions (specs/resources/resource-hourly-scheduling.md) — drive the server pricer.
      sessions: Array.isArray(item.sessions) ? item.sessions : [],
    }))
    .filter((item) => Number(item.quantity || 0) > 0 || (Array.isArray(item.sessions) && item.sessions.length > 0))
    .concat(form.laterResources || []);
}

export function ficheQuoteBody(input, overrides = {}) {
  const {
    form, propertyId, catalogue, offeredOptionIds, lockedOptionUnits, lockedResourceUnits, forceCurrentPricing, refreshTouristTax,
    reservationId, devisId, newDevisQuoteMarker, unlockPast, savedCustomKeys, stayComposition,
  } = input;
  return {
    propertyId: Number(propertyId),
    startDate: form.startDate,
    endDate: form.endDate,
    checkInTime: form.checkInTime,
    checkOutTime: form.checkOutTime,
    adults: form.adults,
    children: form.children,
    teens: form.teens,
    babies: Number(form.babies || 0),
    babyBeds: Number(form.babyBeds || 0),
    extraGuestSurchargeOffered: form.extraGuestSurchargeOffered,
    discountPercent: form.discountPercent,
    discountTarget: form.discountTarget,
    // specs/devis/devis-discount-line.md rule 1 — the stay discount rides every quote; the server judges it and answers `stayDiscount` / `stayDiscountError`.
    stayDiscountMode: form.stayDiscountMode,
    stayDiscountValue: form.stayDiscountValue,
    stayDiscountLabel: form.stayDiscountLabel,
    customPrice: form.customPrice,
    platformCommissionAmount: form.platformCommissionAmount, // specs/platforms/platform-commission-line.md (solde commission)
    acompteCommissionAmount: form.acompteCommissionAmount, // specs/platforms/platform-per-echeance-commission.md (acompte commission)
    platformGrossAmount: form.platformGrossAmount, // specs/platforms/platform-payment-entry.md (pins the total séjour; since 2026-11-26 the host amount of the statement)
    platformOptionsAmount: form.platformOptionsAmount, // specs/platforms/platform-host-statement-and-commission-vat.md rule 2 (the option lines follow it)
    platformTouristTaxAmount: form.platformTouristTaxAmount, // the statement's tax box: kept by the platform, or paid with the transfer (rule 5)
    depositPaid: form.depositPaid,
    balancePaid: form.balancePaid,
    complementPaid: form.complementPaid,
    depositAmount: form.depositAmount,
    depositAmountOverride: form.depositAmountOverride === '' ? null : Number(form.depositAmountOverride),
    // specs/sas/adjustable-complement-amounts.md §3.2 — the operator's complement rides every quote and every save, so the preview, the
    // fiche total and the stored amount can never disagree.
    complementAmountOverride: form.complementAmountOverride === '' ? null : Number(form.complementAmountOverride),
    // specs/payments/refund-and-complement-math-on-the-server.md rule 11 — the total typed on the complement card, converted by the quote.
    ...(form.complementTypedAmount == null ? {} : { complementTypedAmount: Number(form.complementTypedAmount) }),
    // specs/sas/offer-whole-complement.md §4.3 — the gap lines the form offers and the added people it takes off: intent only, the server prices and restores.
    complementOfferedGaps: form.complementOfferedGaps || [],
    removeAddedGuests: Boolean(form.removeAddedGuests),
    ...(form.endOfStayOfferedLines ? { endOfStayOfferedLines: form.endOfStayOfferedLines } : {}),
    balanceAmount: form.balanceAmount,
    depositDisabled: Boolean(form.depositDisabled),
    selectedOptions: selectedOptionsPayload(form, catalogue),
    customOptions: customOptionsPayload(form.customOptions, savedCustomKeys),
    selectedResources: selectedResourcesPayload(form),
    offeredOptionIds: Array.from(offeredOptionIds || []),
    lockedOptionUnits: lockedOptionUnits || {},
    lockedResourceUnits: lockedResourceUnits || {},
    forceCurrentPricing: Boolean(forceCurrentPricing),
    platform: form.platform,
    // specs/payments/quote-installments-switch.md rules 5-6 — a devis's schedule follows the draft before the save.
    quoteInstallmentsOffered: form.quoteInstallmentsOffered ?? null,
    quoteInstallmentsCount: form.quoteInstallmentsCount ?? null,
    touristTaxInComplement: form.touristTaxInComplement ? 1 : 0,
    autoOptionsInComplement: form.autoOptionsInComplement || [],
    refreshTouristTax,
    ...(reservationId ? { reservationId } : {}),
    // A saved devis locks its prices while it is still valid — the server replays its stored lines so the quote equals what the save
    // will store (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 13).
    ...(devisId ? { devisId } : {}),
    ...(newDevisQuoteMarker || {}),
    // specs/payments/reservation-payment-ledger.md rule 7 — the ledger follows the transfer typed on the fiche.
    platformPayoutAmount: form.platformPayoutAmount,
    // Rule 94 reading (loop t15 S15-1, t16 S16-2) — an admin-unlocked fiche is quoted as its save prices it: without the locked fiche's
    // routing, on every quote of the fiche.
    ...(unlockPast ? { unlockPast: true } : {}),
    // specs/reservations/domain-privatization.md §4.3 — a composed stay is priced from its composition, on every quote of the fiche.
    ...(stayComposition ? { stayComposition } : {}),
    ...overrides,
  };
}

/**
 * The stay discount fields a save carries (specs/devis/devis-discount-line.md rule 8): the form's own, or cleared when the quote says the stay is a
 * platform sale — the control is hidden there, and the server clears a discount the stay stored before it became one.
 */
export function stayDiscountFieldsOf(form, platformSale) {
  return platformSale
    ? { stayDiscountMode: 'percent', stayDiscountValue: '', stayDiscountLabel: '' }
    : { stayDiscountMode: form.stayDiscountMode, stayDiscountValue: form.stayDiscountValue, stayDiscountLabel: form.stayDiscountLabel };
}
