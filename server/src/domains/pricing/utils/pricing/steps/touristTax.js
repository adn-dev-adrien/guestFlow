/**
 * STEP touristTax — TOURIST TAX (specs/pricing/pricing-components.md §3 rule 52).
 *
 * The tax base, the tax itself (frozen, reversed or offered by the platform), the added guests' tax and where
 * it is collected.
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { roundMoney } = require('../../../../../shared/money');
const {
  computeTouristTaxBreakdown, resolveAddedGuestsTouristTax, sumIncludedServicesDeduction, resolveTaxBase,
} = require('../touristTax');
const {
  allocateDiscount, directAccommodationPrice, computeStayDiscount, undiscountedNightsOf, normalizeCustomPrice,
} = require('../discounts');
const { fromCents, toCents } = require('../../../../../shared/money');
const articles = require('../articles');
const { getTypeMultiplier } = articles;

const step = {
  id: 'touristTax',
  requires: [
    'adults', 'baseAccommodationPrice', 'channel', 'composedStay', 'children', 'complementPaid', 'customFinalPrice',
    'extraGuestInBrutSurcharge', 'finalOptionLines', 'freezeTouristTax', 'frozenTouristTaxBaseHt',
    'frozenTouristTaxOccupants', 'frozenTouristTaxRate', 'frozenTouristTaxTotal', 'includedGuests', 'nights',
    'normalizedDiscountPercent', 'persons', 'platform', 'platformGrossPin', 'platformPaidAdults',
    'paidSoldeTaxTtc', 'paidTaxHeld', 'soldPartyAdults', 'soldPartyOccupants', 'platformPaidOccupants', 'platformTouristTaxAmountInput', 'preArrivalOptionsResources',
    'resolvedPlatformPaidGuests', 'settings', 'storedTouristTaxAddedGuests', 'storedTouristTaxAddedGuestsAdults', 'storedTouristTaxSoldParty',
    'teens', 'touristTaxInComplement', 'vatRate',
    'accommodationBaseTotal', 'accommodationDiscountShareCents', 'discountFixedAmount', 'extraGuestSurcharge', 'lineFacts', 'nightsFixedAmount', 'resourceLines', 'stayDiscountRequest',
  ],
  provides: [
    'isTouristTaxCollectedOnArrival', 'isTouristTaxOfferedByPlatform', 'isTouristTaxRemittedByOwnerFlag',
    'resolvedPlatformPaidOccupants', 'reversedTouristTaxInBrut', 'taxAccommodationPaid', 'taxBaseAccommodation',
    'taxBaseBeforeDeduction', 'touristTaxAddedGuestsAdults', 'touristTaxAddedGuestsAmount', 'touristTaxBreakdown',
    'touristTaxBrutInconsistent', 'touristTaxGap', 'touristTaxIncludedInRateDeduction', 'touristTaxReversedByPlatform',
    'touristTaxSoldParty', 'touristTaxTotal', 'withheldTouristTaxEntered', 'withheldTouristTaxInBrut',
  ],
  apply(ctx) {
    const {
      composedStay,
      adults, baseAccommodationPrice, channel, children, complementPaid, customFinalPrice,
      extraGuestInBrutSurcharge, finalOptionLines, freezeTouristTax, frozenTouristTaxBaseHt,
      frozenTouristTaxOccupants, frozenTouristTaxRate, frozenTouristTaxTotal, includedGuests, nights,
      normalizedDiscountPercent, persons, platform, platformGrossPin, platformPaidAdults,
      paidSoldeTaxTtc, paidTaxHeld, soldPartyAdults, soldPartyOccupants, platformPaidOccupants, platformTouristTaxAmountInput, preArrivalOptionsResources,
      resolvedPlatformPaidGuests, settings, storedTouristTaxAddedGuests,
      storedTouristTaxAddedGuestsAdults, storedTouristTaxSoldParty, teens, touristTaxInComplement, vatRate,
      accommodationBaseTotal, accommodationDiscountShareCents, discountFixedAmount, extraGuestSurcharge, lineFacts, nightsFixedAmount, resourceLines, stayDiscountRequest,
    } = ctx;
    const taxSettings = settings.touristTax;

    // specs/tourist-tax/tourist-tax-included-services-deduction.md rules 1-3 — the tax base is the DRY NIGHT: the
    // accommodation charged (the manual « Prix hébergement ajusté » when there is one, otherwise the
    // tariff nights after the discount), minus the reference value of the services structurally
    // included in that rate. The platform brut still does not derive it — that back-solve stays
    // removed (rule 6), which is what keeps the tax out of the brut → finalPrice circle.
    // devis-discount-line rule 2 (2026-12-09) — the accommodation's share of the stay discount lowers a percentage-mode base like the legacy
    // « Réduction (%) » did: the tax is on what the guest really pays per night. The share is judged here on the accommodation the stay will charge
    // (the stay discount step runs after this one); a per-person tax ignores the base. A platform pin has no stay discount (rule 8).
    const accommodationAdjustedForBase = directAccommodationPrice({
      accommodationBaseTotal, normalizedDiscountPercent, nightsFixedAmount, customFinalPrice, accommodationDiscountShareCents, composedStay,
    });
    const stayDiscountOnBase = platformGrossPin == null ? computeStayDiscount({
      accommodationAdjustedPrice: accommodationAdjustedForBase,
      channel, extraGuestSurcharge, finalOptionLines, lineFacts, resourceLines, stayDiscountRequest,
    }) : { none: true };
    // The accommodation share also carries the extra-guest surcharge, which never enters this base (resolveTaxBase rule 4):
    // only the nights' part of the share comes off, proportionally, in cents. On a composed stay the surcharge of its properties is inside the nights
    // (`composedStay.undiscountedNights`), on a one-property fiche it is `extraGuestSurcharge`.
    // Under a negotiated price (composed-stay-solo-parity rule 4, amended 2026-12-09) the surcharge is still no part of the base: the price replaces the nights, and the
    // discount's nights part is taken on what the price holds beyond the surcharge.
    const composedAside = composedStay
      ? toCents(undiscountedNightsOf(composedStay, Number.isFinite(normalizeCustomPrice(customFinalPrice)) ? accommodationAdjustedForBase : accommodationBaseTotal)) : 0;
    const nightsCents = toCents(accommodationAdjustedForBase) - composedAside;
    const surchargeCents = toCents(Number(extraGuestSurcharge) || 0) + composedAside;
    const stayDiscountLodgingShareCents = stayDiscountOnBase.shares && nightsCents + surchargeCents > 0
      ? Math.round(stayDiscountOnBase.shares.accommodationCents * nightsCents / (nightsCents + surchargeCents))
      : 0;
    const stayDiscountLodgingShare = fromCents(stayDiscountLodgingShareCents);
    // D-L2-6 (pricing-components rule 16, 2026-12-10) — ONE rule for every discount: the legacy « Remise € » on the nights lowers the base like the percentage,
    // and the accommodation share of a legacy « Réduction » aimed at Tout / Articles comes off whole: it is taken on the nights alone
    // (steps/extras.js discountLines), the extra-guest surcharge is never discounted, so no proration by the surcharge.
    const taxBaseBeforeDeduction = roundMoney(Math.max(0, allocateDiscount({
      discount: { percent: normalizedDiscountPercent, amount: nightsFixedAmount, customPrice: customFinalPrice, target: 'nights' },
      accommodation: baseAccommodationPrice,
    }).accommodation - stayDiscountLodgingShare - fromCents(accommodationDiscountShareCents)));
    // Rule 3 — the deducted value is a PER-STAY FORFAIT: the person factor is the guests the rate
    // includes, never the real party. That is the whole difference with the former rule 48, whose
    // `per_person` linen deductions made the declared base shrink as the party grew. `includedGuests`
    // already resolves the locked tariff (rule 12bis), so a sold reservation keeps the factor it had.
    // Only `includedInRate` lines count (property default + offered): a one-off commercial gesture and
    // a custom option are never tagged, so neither is ever deducted (rule 2).
    const taxReferencePersons = includedGuests > 0 ? includedGuests : persons;
    const touristTaxIncludedInRateDeduction = sumIncludedServicesDeduction(
      finalOptionLines.filter((line) => line && line.includedInRate).map((line) => ({
        unitPrice: line.unitPrice,
        units: Number(line.quantity || 0) * getTypeMultiplier(line.priceType, taxReferencePersons, nights),
      })),
    );
    // Tourist-tax routing resolved from the platform's GLOBAL mode (specs/tourist-tax/per-platform-tourist-tax-three-way.md).
    // Resolved HERE (before the declared tax base AND the brut back-solve) so both the withheld tax
    // (case 2) and the reversed tax (case 1) can be treated as parts of the brut.
    //   collectsFromGuest               = the platform charges the tax to the guest.
    //   isTouristTaxRemittedByOwnerFlag = WE remit it to the commune (→ « Taxe de séjour » page + 46710000).
    //   platform          (1,1) → OFFERED (zeroed, absent from our books).
    //   platform_reversed (1,0) → CHARGED in the BALANCE; the platform reverses it to us at settlement.
    //   owner             (0,0) → CHARGED at arrival in the COMPLÉMENT.
    //   direct                  → charged in the balance (unchanged).
    const { chargedByPlatform: collectsFromGuest, remittedByOwner: isTouristTaxRemittedByOwnerFlag } = settings.touristTax.collector;
    // OFFERED (struck-through, zeroed) ONLY when the platform both collects it AND remits it itself
    // (case 2). When the platform collects but reverses it to us (case 1), it is NOT offered.
    const isTouristTaxOfferedByPlatform = collectsFromGuest && !isTouristTaxRemittedByOwnerFlag;

    // specs/platforms/platform-host-statement-and-commission-vat.md rule 5 — in the OFFERED case the box holds the tax the
    // platform kept: informational, it enters no price (the brut is the host amount, tax excluded). `Entered` is kept
    // apart from the amount: « 0 € withheld » is the platform's answer, not an empty box, and the fiche prints it
    // instead of falling back to our estimate.
    const withheldTouristTaxEntered = platformGrossPin != null && isTouristTaxOfferedByPlatform
      && platformTouristTaxAmountInput !== '' && platformTouristTaxAmountInput != null
      && Number.isFinite(Number(platformTouristTaxAmountInput)) && Number(platformTouristTaxAmountInput) >= 0;
    const withheldTouristTaxInBrut = withheldTouristTaxEntered
      ? roundMoney(Number(platformTouristTaxAmountInput))
      : 0;

    // A tax frozen at 0 was priced under another mode (rule 9): the stay does not move when its platform switches, so the box
    // reads as nothing for it. The box of a reversed tax is what the platform paid us for the tax (rule 5).
    const reversedTaxBoxEntered = platformGrossPin != null && collectsFromGuest && isTouristTaxRemittedByOwnerFlag
      && !(freezeTouristTax && roundMoney(Number(frozenTouristTaxTotal || 0)) === 0)
      && platformTouristTaxAmountInput !== '' && platformTouristTaxAmountInput != null
      && Number.isFinite(Number(platformTouristTaxAmountInput)) && Number(platformTouristTaxAmountInput) >= 0;
    // The base the tax percentage reads keeps what a reversed brut always held: the tax the platform paid, so a stay re-priced after
    // the brut became the host amount lands on the tax it had (rule 4). Invisible on a per-person tax, which ignores the base.
    const reversedTaxInBase = reversedTaxBoxEntered ? roundMoney(Number(platformTouristTaxAmountInput)) : 0;

    const { taxAccommodationPaid, taxBaseAccommodation, touristTaxBrutInconsistent } = resolveTaxBase({
      platformGrossPin, preArrivalOptionsResources, reversedTaxInBase, taxBaseBeforeDeduction,
      touristTaxIncludedInRateDeduction, extraGuestInBrutSurcharge,
    });

    const touristTaxBreakdown = computeTouristTaxBreakdown({
      touristTaxMode: taxSettings.mode,
      touristTaxPerDayPerPerson: taxSettings.perPersonNight,
      touristTaxPercentage: taxSettings.percentage,
      touristTaxDepartmentPercentage: taxSettings.departmentPercentage,
      touristTaxFixedAmount: taxSettings.fixedAmount,
      nights,
      adults: Number(adults || 0),
      // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 8 — babies are NOT occupants for the
      // divisor. They were, and since dividing by more occupants lowers the tax, every stay with a cot
      // was billed short of what the office's own form computes (checked against the Marchand
      // declaration, filed with 4 occupants where the engine counted 5). The cot still bills its
      // supplement — this is the divisor, not the sale.
      // A frozen stay keeps the divisor it was frozen with (rule 12), so a party edited after
      // collection cannot rewrite the arithmetic behind an amount already paid.
      occupants: freezeTouristTax
        && Number.isFinite(Number(frozenTouristTaxOccupants)) && Number(frozenTouristTaxOccupants) > 0
        ? Number(frozenTouristTaxOccupants)
        : Number(adults || 0) + Number(children || 0) + Number(teens || 0),
      accommodationAmountTtc: taxBaseAccommodation,
      accommodationVatRate: vatRate,
      // Rule 12 — a frozen stay is described by the base it was frozen with, never by a fresh one.
      accommodationAmountHt: freezeTouristTax && frozenTouristTaxBaseHt != null
        && Number.isFinite(Number(frozenTouristTaxBaseHt))
        ? Number(frozenTouristTaxBaseHt)
        : null,
    });
    // specs/tourist-tax/tourist-tax-freeze-past-with-refresh.md — for a PAST reservation, freeze the tax AMOUNT to
    // the reservation's stored values (passed in) instead of the recompute. Platform-mode routing below
    // still applies to this frozen amount; only the magnitude is pinned.
    if (freezeTouristTax) {
      touristTaxBreakdown.touristTaxTotal = roundMoney(Number(frozenTouristTaxTotal || 0));
      touristTaxBreakdown.touristTaxRate = Number(frozenTouristTaxRate || 0);
      // With a frozen base the breakdown above already re-derived the €/adulte/nuit FROM that base, and
      // it reproduces the frozen total (rule 14 round-trips). Keep it: it is the figure the caption and
      // the declaration have to show. Without a base — a legacy row the inversion could not rebuild —
      // fall back to the stored rate, which on a percentage property holds the PERCENTAGE, not euros;
      // the declaration derives its own €/adulte/nuit from the amount in that case.
      if (frozenTouristTaxBaseHt == null || !Number.isFinite(Number(frozenTouristTaxBaseHt))) {
        touristTaxBreakdown.touristTaxUnitAmount = Number(frozenTouristTaxRate || 0);
      }
    }
    // tourist-tax-matches-the-office-calculation rule 22 — a fall of the tax under 1 € with nobody fewer (nor a night) is not given back: the paid solde keeps what it collected.
    if (!freezeTouristTax && !composedStay && !channel.platformSale && paidTaxHeld && Number(paidTaxHeld.total) > 0) {
      const held = roundMoney(Number(paidTaxHeld.total));
      const fall = roundMoney(held - touristTaxBreakdown.touristTaxTotal);
      const occupants = Number(adults || 0) + Number(children || 0) + Number(teens || 0);
      if (fall > 0 && fall < 1 && Number(adults || 0) >= paidTaxHeld.adults && occupants >= paidTaxHeld.occupants && nights >= paidTaxHeld.nights) {
        touristTaxBreakdown.touristTaxTotal = held;
      }
    }
    // specs/reservations/domain-privatization.md rule 18 — the tax of a composed stay is the sum of its occupied properties', each with its own mode and
    // rate, computed by the composer: the one-property arithmetic above has no meaning across mixed rates. A frozen stay keeps its frozen total.
    // `composedTax` rides the context beyond `provides`: a computed composition for the quote's `composition`, never a stored sale figure (storedSaleFigures keeps what `provides` names).
    // Composed-stay-solo-parity rule 13 — the stay discount's nights part lowers each property's percentage base as it does on its own fiche: the composer re-quotes its parts.
    // Composed-stay-solo-parity rule 13 (amended 2026-12-10, privatization-e2) and D-L2-6 — the legacy « Remise € » follows too: its effect on the nights (capped at them) and the accommodation
    // share of a legacy amount aimed at Tout / Articles join the share the composer spreads over the properties' nights, so the stay's tax is the sum of its single fiches'.
    // A legacy percentage needs nothing (its Tout share is left out: each part already carries it): it reaches each property's own quote.
    // When BOTH a legacy percentage and a legacy amount are stored, the engine applies the amount and ignores the percentage (allocateDiscount); the composer's
    // parts are quoted with percent 0 in that case (domain-privatization pricing.partInput), so the amount's share is judged with percent 0 here too.
    const legacyAmount = discountFixedAmount === undefined || discountFixedAmount === null || discountFixedAmount === '' ? null : Number(discountFixedAmount);
    const hasLegacyAmount = Number.isFinite(legacyAmount) && legacyAmount > 0;
    const legacyPercent = hasLegacyAmount ? 0 : normalizedDiscountPercent;
    const legacyAmountShareCents = composedStay
      ? toCents(allocateDiscount({
        discount: { percent: legacyPercent, amount: null, customPrice: customFinalPrice, target: 'nights' }, accommodation: baseAccommodationPrice,
      }).accommodation - allocateDiscount({
        discount: { percent: legacyPercent, amount: nightsFixedAmount, customPrice: customFinalPrice, target: 'nights' }, accommodation: baseAccommodationPrice,
      }).accommodation) + (hasLegacyAmount && nightsFixedAmount == null ? accommodationDiscountShareCents : 0) : 0;
    const composedTax = composedStay && typeof composedStay.taxAfterStayDiscount === 'function'
      // Grouped-platform-listings rule 16 — under a platform's pinned brut each property's percentage tax is on its share of the accommodation the platform paid.
      ? composedStay.taxAfterStayDiscount(
        stayDiscountLodgingShareCents + legacyAmountShareCents,
        freezeTouristTax ? roundMoney(Number(frozenTouristTaxTotal || 0)) : null,
        platformGrossPin != null ? { taxBase: taxAccommodationPaid } : null,
      ) : null;
    if (composedStay && !freezeTouristTax) {
      touristTaxBreakdown.touristTaxTotal = roundMoney(Number((composedTax || composedStay.touristTax).total || 0));
      touristTaxBreakdown.touristTaxRate = 0;
      touristTaxBreakdown.touristTaxUnitAmount = 0;
      touristTaxBreakdown.touristTaxLabel = 'Taxe de séjour par logement occupé';
    }
    // specs/tourist-tax/platform-added-guests-tourist-tax.md — on a platform that collects the tax (it reverses it to us or remits it itself), it took
    // the tax of the party it sold: what the added guests owe is collected in the complement. Reads the
    // platform's mode, never its name (rule 3). A tax already forced to the complement is whole there.
    let touristTaxAddedGuestsAmount = 0;
    let touristTaxAddedGuestsAdults = 0;
    // The tax of the party the platform SOLD (null while the added-guests block does not run): the platform's own part, whatever was collected since.
    let touristTaxSoldPartyTotal = null;
    // Round 4 second pass (tourist-tax-e8) — the sold party's tax as frozen on the base it was sold on (the record kept with the stay), null while unknown.
    let touristTaxSoldParty = null;
    let frozenSoldTaxTotal = null;
    let shrunkSoldTaxTotal = null;
    let restoredSoldTaxTotal = null;
    // Round 3 pass 3 (D-L2-3) — a platform that remits the tax itself, sale WITHOUT a brut: the sold party is the one the solde was paid for (captured by the
    // payment trigger), so the guests added afterwards owe their tax in the complement, with or without a brut. The platform's own part stays that party's.
    const soldPartyNoBrut = platformGrossPin == null && isTouristTaxOfferedByPlatform
      && soldPartyAdults != null && soldPartyOccupants != null;
    const soldAdultsRef = soldPartyNoBrut ? Number(soldPartyAdults) : (platformPaidAdults != null ? Number(platformPaidAdults) : null);
    const resolvedPlatformPaidOccupants = soldPartyNoBrut
      ? Number(soldPartyOccupants)
      : (platformPaidOccupants != null && Number.isFinite(Number(platformPaidOccupants))
        ? Number(platformPaidOccupants)
        : resolvedPlatformPaidGuests);
    // A tax the platform remits has no « in the complement » switch (rule 3, loop 2 finance-devis-c1): our only tax there is the added guests', already in the complement.
    if ((soldPartyNoBrut || (platformGrossPin != null && resolvedPlatformPaidGuests != null)) && collectsFromGuest
      && (!touristTaxInComplement || isTouristTaxOfferedByPlatform)
      && soldAdultsRef != null && Number.isFinite(soldAdultsRef)) {
      const storedAdded = roundMoney(Math.max(0, Number(storedTouristTaxAddedGuests || 0)));
      // Rule 17 — a composed stay's added guests owe, property by property, what the live party owes there less the party paid on the platform.
      const { paidTotal, added } = composedStay && typeof composedStay.paidPartyTax === 'function' ? composedStay.paidPartyTax({
        paidGuests: resolvedPlatformPaidOccupants, paidAdults: soldAdultsRef, taxBase: platformGrossPin != null ? taxAccommodationPaid : null,
      }) : resolveAddedGuestsTouristTax({
        touristTaxMode: taxSettings.mode,
        touristTaxPerDayPerPerson: taxSettings.perPersonNight,
        touristTaxPercentage: taxSettings.percentage,
        touristTaxDepartmentPercentage: taxSettings.departmentPercentage,
        touristTaxFixedAmount: taxSettings.fixedAmount,
        nights,
        adults: Number(adults || 0),
        // The live party, even on a frozen stay: only the amount already reversed is pinned (rule 7bis).
        occupants: Number(adults || 0) + Number(children || 0) + Number(teens || 0),
        paidAdults: soldAdultsRef,
        paidOccupants: resolvedPlatformPaidOccupants,
        accommodationAmountTtc: taxBaseAccommodation,
        accommodationVatRate: vatRate,
        accommodationAmountHt: freezeTouristTax && frozenTouristTaxBaseHt != null
          && Number.isFinite(Number(frozenTouristTaxBaseHt))
          ? Number(frozenTouristTaxBaseHt)
          : null,
      });
      // The sold party's tax is the tax SOLD: a save that still holds the sold party stamps it on the base it is sold on; once the party moved, the figure of
      // that stamp is read, never the sold party recomputed on the live base (rule 33). A record of another sold party or another brut is not this sale's.
      const liveHoldsSoldParty = Number(adults || 0) === soldAdultsRef
        && Number(adults || 0) + Number(children || 0) + Number(teens || 0) === resolvedPlatformPaidOccupants;
      const soldKey = { adults: soldAdultsRef, occupants: resolvedPlatformPaidOccupants, brut: platformGrossPin == null ? null : roundMoney(Number(platformGrossPin)) };
      const record = (() => {
        try { return typeof storedTouristTaxSoldParty === 'string' ? JSON.parse(storedTouristTaxSoldParty) : storedTouristTaxSoldParty; } catch { return null; }
      })();
      const recordIsThisSale = record && Number.isFinite(Number(record.total)) && Number(record.adults) === soldKey.adults
        && Number(record.occupants) === soldKey.occupants && (record.brut == null ? null : roundMoney(Number(record.brut))) === soldKey.brut;
      // The age split of the sold party rides the record (offer-whole-complement rule 5: the people added after payment leave, the minors paid stay as they were).
      if (liveHoldsSoldParty) touristTaxSoldParty = { total: roundMoney(paidTotal), ...soldKey, teens: Number(teens || 0), children: Number(children || 0) };
      else if (recordIsThisSale) touristTaxSoldParty = { total: roundMoney(Number(record.total)), ...soldKey, ...(record.teens != null && record.children != null ? { teens: Number(record.teens), children: Number(record.children) } : {}) };
      frozenSoldTaxTotal = !liveHoldsSoldParty && recordIsThisSale ? roundMoney(Number(record.total)) : null;
      touristTaxSoldPartyTotal = frozenSoldTaxTotal != null ? frozenSoldTaxTotal : paidTotal;
      // After the solde was paid on a shrunk party, the payment captured the live (shrunk) tax, never what the platform reverses: whether the live party is
      // restored, still shrunk or GROWN past the sold one, the box stays the tax SOLD (rule 36, pass 5) — the guests beyond the sold party owe theirs in the complement.
      restoredSoldTaxTotal = recordIsThisSale ? roundMoney(Number(record.total)) : null;
      // A party that SHRANK in adults is the one the platform will still reverse the sold tax for; a grown one keeps reading the live party (rule 7, d3).
      shrunkSoldTaxTotal = frozenSoldTaxTotal != null && Number(adults || 0) < soldAdultsRef ? frozenSoldTaxTotal : null;
      // Rule 7 — collected money stops moving, and with it the tax of a later party.
      touristTaxAddedGuestsAmount = complementPaid ? storedAdded : added;
      // Rule 21 — who the amount is for, kept with it: a gap with nobody added (rule 5) holds 0.
      const addedAdults = Math.max(0, Number(adults || 0) - soldAdultsRef);
      if (complementPaid) {
        touristTaxAddedGuestsAdults = storedTouristTaxAddedGuestsAdults != null ? Number(storedTouristTaxAddedGuestsAdults) : addedAdults;
      } else {
        touristTaxAddedGuestsAdults = added > 0 ? addedAdults : 0;
      }
      if (freezeTouristTax) {
        // Rule 7bis — the frozen total holds the added tax of the last save: take it out before adding
        // today's, or every save would count it again.
        touristTaxBreakdown.touristTaxTotal = roundMoney(
          Math.max(0, roundMoney(Number(frozenTouristTaxTotal || 0)) - storedAdded) + touristTaxAddedGuestsAmount,
        );
      } else if (complementPaid) {
        // Rule 7 (round 3, tourist-tax-d3) — only the ADDED tax is pinned: the rest stays the live party's, as on a frozen stay (rule 7bis), so
        // a complement collected before the payout never jumps the stored tax to the sold party's and no unrelated save decides what is declared.
        touristTaxBreakdown.touristTaxTotal = roundMoney(touristTaxBreakdown.touristTaxTotal - added + storedAdded);
      }
    }
    // Round 3 tourist-tax-d2 / accounting-export-d1 — a platform sale WITHOUT a brut has no sold party to compare with, but a paid solde holds the tax it
    // collected: what the live party owes beyond it is the added guests' tax, collected in the complement (platform-added-guests-tourist-tax rule 3), so
    // the paid solde is never rewritten by a party change after the payout.
    const soldeHeldNoBrut = platformGrossPin == null && channel.platformSale && collectsFromGuest && isTouristTaxRemittedByOwnerFlag
      && !touristTaxInComplement && paidSoldeTaxTtc != null && Number(paidSoldeTaxTtc) > 0;
    if (soldeHeldNoBrut) {
      const held = roundMoney(Number(paidSoldeTaxTtc));
      const storedAdded = roundMoney(Math.max(0, Number(storedTouristTaxAddedGuests || 0)));
      // A frozen stay kept its party: what it holds beyond the solde's tax is the added tax of the last save (rule 7bis).
      const partyTotal = freezeTouristTax
        ? Math.max(0, roundMoney(Number(frozenTouristTaxTotal || 0)) - storedAdded)
        : touristTaxBreakdown.touristTaxTotal;
      const addedLive = freezeTouristTax ? storedAdded : roundMoney(Math.max(0, partyTotal - held));
      touristTaxAddedGuestsAmount = complementPaid ? storedAdded : addedLive;
      const unit = Number(touristTaxBreakdown.touristTaxUnitAmount || 0);
      const perAdult = String(taxSettings.mode || '').startsWith('percentage') || !(unit > 0) || !(nights > 0) ? null : unit * nights;
      const addedAdults = perAdult ? Math.max(0, Number(adults || 0) - Math.round(held / perAdult)) : 0;
      touristTaxAddedGuestsAdults = complementPaid
        ? (storedTouristTaxAddedGuestsAdults != null ? Number(storedTouristTaxAddedGuestsAdults) : addedAdults)
        : (touristTaxAddedGuestsAmount > 0 ? addedAdults : 0);
      if (!freezeTouristTax) {
        touristTaxBreakdown.touristTaxTotal = roundMoney(partyTotal - addedLive + touristTaxAddedGuestsAmount);
      }
    }
    let touristTaxTotal = touristTaxBreakdown.touristTaxTotal;
    if (isTouristTaxOfferedByPlatform) {
      // Platform-added-guests-tourist-tax rule 3 (amended 2026-12-09) — the platform remits the tax of the party it sold, which is none of ours: only the guests added since are
      // taxed, in the complement, like the ones of a platform that reverses it to us.
      touristTaxTotal = touristTaxAddedGuestsAmount;
    }
    // Case 1 (platform_reversed): the platform charged the guest the tax then reverses it to us, so the
    // brut ALREADY includes it. Count it as a brut line (like a pre-arrival option) and subtract it from
    // the accommodation back-solve — otherwise the tax is BOTH baked into the accommodation AND added
    // again as `totalStayPrice`, over-stating the total/balance and producing a « Paiement plateforme »
    // écart equal to the tax (specs/tourist-tax/platform-payment-tourist-tax-as-option.md).
    const touristTaxReversedByPlatform = collectsFromGuest && isTouristTaxRemittedByOwnerFlag && touristTaxTotal > 0;
    // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 9 — the added tax was never on the platform's bill.
    const reversedTouristTaxInBrut = (platformGrossPin != null && touristTaxReversedByPlatform)
      ? roundMoney(touristTaxTotal - touristTaxAddedGuestsAmount)
      : 0;
    // specs/platforms/platform-host-statement-and-commission-vat.md rules 6-7 — GuestFlow's own tax is the right one: what the
    // platform paid us for it (the box) beyond it, or short of it, goes into the accommodation so that Σ credits
    // equals the money received. Empty box → 0.
    // Round 3 tourist-tax-d2 — with the box empty and the solde PAID, the platform's payout held the tax the solde collected: that is the box, so a
    // party change after the payout moves the tax (d1 books the delta) and never the paid solde (reservation-refunds rule 38). The base the percentage
    // reads stays the one it had (`reversedTaxInBase`).
    // Round 4 tourist-tax-e4 — a frozen quote (the reopened fiche of the saved stay) reads the paid solde the same way: preview == save.
    // Round 4 second pass (tourist-tax-e8) — an unpaid solde of a party that moved since the sale expects what the platform will reverse: the tax SOLD, frozen with the
    // sale, exactly what the paid twin reads from its captured solde.
    const paidSoldeHeld = paidSoldeTaxTtc != null && Number(paidSoldeTaxTtc) > 0;
    // Round 4 third pass (tourist-tax-e8) — a party that shrank reads the tax SOLD whether the solde is paid or not: the payment captured the live tax, which the platform never reverses.
    const soldTaxHeld = shrunkSoldTaxTotal != null && shrunkSoldTaxTotal > 0 ? shrunkSoldTaxTotal
      : (paidSoldeHeld ? (restoredSoldTaxTotal != null && restoredSoldTaxTotal > 0 ? restoredSoldTaxTotal : Number(paidSoldeTaxTtc)) : null);
    const soldeHeldAsBox = !reversedTaxBoxEntered && platformGrossPin != null && collectsFromGuest && isTouristTaxRemittedByOwnerFlag
      && soldTaxHeld != null
      && (platformTouristTaxAmountInput === '' || platformTouristTaxAmountInput == null);
    const touristTaxGap = reversedTaxBoxEntered
      ? roundMoney(Number(platformTouristTaxAmountInput) - reversedTouristTaxInBrut)
      : (soldeHeldAsBox ? roundMoney(soldTaxHeld - reversedTouristTaxInBrut) : 0);

    // The tourist-tax breakdown + platform-mode routing (collectsFromGuest / remitted-by-owner / offered)
    // and the reversed-tax-as-brut handling are resolved earlier, alongside the brut back-solve
    // (specs/tourist-tax/platform-payment-tourist-tax-as-option.md). `touristTaxTotal` is final here.

    // Tax collected at check-in (→ "Complément à percevoir") ONLY when WE charge the guest directly,
    // i.e. the platform does NOT collect from the guest (case 3, `owner`). Case 1 (platform collects then
    // reverses to us) is paid by the platform with the settlement → it stays in the BALANCE, not the
    // complement. Direct keeps the historic balance behaviour.
    // Rule 45 of plugins-phase-p-productisation.md — the tax mode is the platform's own setting, so a
    // counts-as-direct channel follows it like any named channel (the accounting export and the SAS
    // recap read it the same way).
    const isTouristTaxCollectedOnArrival = (
      !collectsFromGuest
      && channel.namedChannel
      && touristTaxTotal > 0
    );

    return {
      ...ctx,
      composedTax, touristTaxSoldPartyTotal, touristTaxSoldParty, isTouristTaxCollectedOnArrival, isTouristTaxOfferedByPlatform, isTouristTaxRemittedByOwnerFlag,
      resolvedPlatformPaidOccupants, reversedTouristTaxInBrut, taxAccommodationPaid,
      taxBaseAccommodation, taxBaseBeforeDeduction, touristTaxAddedGuestsAdults,
      touristTaxAddedGuestsAmount, touristTaxBreakdown, touristTaxBrutInconsistent, touristTaxGap,
      touristTaxIncludedInRateDeduction, touristTaxReversedByPlatform, touristTaxTotal,
      withheldTouristTaxEntered, withheldTouristTaxInBrut,
    };
  },
};

module.exports = step;
