/**
 * Offering the people added after payment (specs/sas/offer-whole-complement.md rules 5-9): they leave the reservation, so their
 * tourist tax is neither billed nor declared. Pure: no DB, no clock.
 *
 *   soldPartyOf(row)      → { adults, occupants } the party the solde was paid for, or null when the stay does not record it
 *   gapPartyOf(row)       → { adults, occupants } the people the complement's gap lines name (rule 15), when the row carries `complementGapBasis`
 *   restoredPartyOf(row)  → the party to write back ({ adults, teens, children, removedAdults, removedOthers }), or null when nobody was added
 */


const int = (value) => Math.max(0, Math.round(Number(value) || 0));

// Only platform stays record a sold party (by trigger): a direct stay's added people are read from the complement's gap lines (`gapPartyOf`).
function soldPartyOf(row) {
  const r = row || {};
  const adults = r.touristTaxSoldAdults ?? r.platformPaidAdults;
  const occupants = r.touristTaxSoldOccupants ?? r.platformPaidOccupants ?? r.platformPaidGuests;
  if (adults == null || occupants == null || !Number.isFinite(Number(adults)) || !Number.isFinite(Number(occupants))) return null;
  return { adults: Math.max(1, int(adults)), occupants: Math.max(1, int(occupants)) };
}

// The tax mode the stay was priced under (its stored tourist-tax figures); null when the stay stores none.
function taxModeOf(row) {
  let stored = row.storedTouristTax;
  try { if (typeof stored === 'string') stored = JSON.parse(stored); } catch { stored = null; }
  const breakdown = stored && stored.figures && stored.figures.touristTaxBreakdown;
  return breakdown ? breakdown.touristTaxMode : null;
}

/**
 * §3.5 rule 15 — the people the complement names when the stay records no sold party. Every money gap must be explained by them, or nobody is named:
 * - the tax is per person per night, its gap is A × rate × nights (A whole, ≥ 1) and what was paid is exactly the tax of the other adults
 *   (added nights leave a remainder, and a rate other than the one frozen at payment names nobody);
 * - the accommodation gap is nothing, or exactly O « Voyageur supplémentaire » × unit × nights (O ≥ A) — added nights are no extra guest.
 */
function gapPartyOf(row) {
  const basis = row && row.complementGapBasis;
  if (!basis || !(basis.nights > 0) || !basis.tax || !(basis.tax.rateCents > 0)) return null;
  if (taxModeOf(row) !== 'per_day_per_person') return null;
  // A rate that moved since the tax was frozen at payment explains the gap by itself (3 × 1,00 € = 2 × 1,50 €): nobody is named.
  if (row.touristTaxFrozenUnitAmount != null && Math.round(Number(row.touristTaxFrozenUnitAmount) * 100) !== basis.tax.rateCents) return null;
  const perAdult = basis.tax.rateCents * basis.nights;
  const adults = (basis.tax.currentCents - basis.tax.contribCents) / perAdult;
  if (!Number.isInteger(adults) || adults < 1) return null;
  const liveAdults = Math.max(1, int(row.adults || 1));
  if (adults >= liveAdults || basis.tax.contribCents !== (liveAdults - adults) * perAdult) return null;
  const accommodationCents = Number(basis.parts && basis.parts.accommodationCents) || 0;
  if (accommodationCents === 0) return { adults, occupants: adults };
  const guest = basis.extraGuest;
  if (!guest || !(guest.unitCents > 0)) return null;
  const count = accommodationCents / (guest.unitCents * basis.nights);
  if (!Number.isInteger(count) || count < adults || count > guest.count) return null;
  return { adults, occupants: count };
}

/** Rule 15 — the live party less the gap's people: adults first, then children, then teens. */
function gapRestoredParty(row) {
  const gap = gapPartyOf(row);
  if (!gap) return null;
  const adults = Math.max(1, int(row.adults || 1));
  const removedAdults = Math.min(gap.adults, adults - 1);
  if (removedAdults < 1) return null;
  const children = int(row.children);
  const teens = int(row.teens);
  const others = Math.min(gap.occupants - gap.adults, children + teens);
  const removedChildren = Math.min(others, children);
  return {
    adults: adults - removedAdults, teens: teens - (others - removedChildren), children: children - removedChildren, removedAdults, removedOthers: others,
  };
}

/** The age split the sold party's record carries (`touristTaxSoldParty` JSON), when it matches the occupants sold. */
function soldSplitOf(row, sold) {
  let record = row.touristTaxSoldParty;
  try { if (typeof record === 'string') record = JSON.parse(record); } catch { record = null; }
  if (!record || record.teens == null || record.children == null) return null;
  const teens = int(record.teens);
  const children = int(record.children);
  return sold.adults + teens + children === sold.occupants ? { teens, children } : null;
}

/** The minors kept: the recorded age split when there is one, else the occupants less the adults, children leaving first, then teens. */
function restoredPartyOf(row) {
  const sold = soldPartyOf(row);
  if (!sold) return gapRestoredParty(row);
  const adults = Math.max(1, int(row.adults || 1));
  const teens = int(row.teens);
  const children = int(row.children);
  if (adults <= sold.adults && adults + teens + children <= sold.occupants) return null;
  const nextAdults = Math.min(adults, sold.adults);
  const split = soldSplitOf(row, sold);
  const minorsKept = Math.max(0, sold.occupants - nextAdults);
  const nextTeens = split ? Math.min(teens, split.teens) : Math.min(teens, minorsKept);
  const nextChildren = split ? Math.min(children, split.children) : Math.min(children, minorsKept - nextTeens);
  return {
    adults: nextAdults,
    teens: nextTeens,
    children: nextChildren,
    removedAdults: adults - nextAdults,
    removedOthers: teens - nextTeens + children - nextChildren,
  };
}

// Rule 17 — the per-person price types, and how many units one person raises on each.
const UNITS_PER_PERSON = { per_person: () => 1, per_person_per_night: (nights) => nights };

/**
 * Rule 17 — per extra key, the units the removed people raised on a per-person line: its gap units (cents ÷ unit price), at most what the
 * removed people account for (one per person, or one per person and night). `row.options` / `row.resources` give the price types
 * (`getByIdWithDetails` shape); a line of any other price type releases nothing. Fed to the frozen-extras judge so « Tout offrir » may lower
 * exactly those units on a started stay.
 */
function releasedExtraUnitsOf(row) {
  const restored = row && Number(row.complementPaid || 0) !== 1 ? restoredPartyOf(row) : null;
  if (!restored || !row.complementGapBasis) return {};
  const people = restored.removedAdults + restored.removedOthers;
  const nights = Number(row.complementGapBasis.nights) || 0;
  const priceTypes = new Map([
    ...(row.options || []).filter((o) => o.optionId != null).map((o) => [`opt:${o.optionId}`, o.priceType]),
    ...(row.resources || []).map((r) => [`res:${r.resourceId}`, r.priceType]),
  ]);
  const units = {};
  for (const item of row.complementGapBasis.parts.items || []) {
    const perPerson = UNITS_PER_PERSON[priceTypes.get(item.key)];
    const unit = Math.round(Number(item.unitPrice || 0) * 100);
    const whole = unit > 0 ? item.cents / unit : 0;
    if (perPerson && Number.isInteger(whole) && whole >= 1) units[item.key] = Math.min(whole, people * perPerson(nights));
  }
  return units;
}

/** « 1 adulte retiré de la réservation », « 1 adulte et 1 enfant retirés … » */
function removalText(restored, { future = false } = {}) {
  const parts = [];
  if (restored.removedAdults > 0) parts.push(`${restored.removedAdults} adulte${restored.removedAdults > 1 ? 's' : ''}`);
  if (restored.removedOthers > 0) parts.push(`${restored.removedOthers} enfant${restored.removedOthers > 1 ? 's' : ''}`);
  const who = parts.join(' et ');
  const plural = restored.removedAdults + restored.removedOthers > 1;
  return `${who} ${future ? (plural ? 'seront retirés' : 'sera retiré') : (plural ? 'retirés' : 'retiré')} de la réservation`;
}

/** The body of a save with the added people taken off (an unpaid complement only): nothing to restore → the body as it is. */
function withAddedGuestsRemoved(body, stored) {
  if (Number(stored.complementPaid || 0) === 1) return body;
  const restored = restoredPartyOf(stored);
  // The platform line's own « offered » flag goes with them: re-adding a person later bills again (rule 9).
  return restored ? { ...body, adults: restored.adults, teens: restored.teens, children: restored.children, extraGuestSurchargeOffered: false } : body;
}

// specs/sas/offer-whole-complement.md rule 5 — once people were added after payment, the accommodation gap leaves with them whatever its label
// (« Voyageur supplémentaire » when the tariff names it, « Hébergement · écart » otherwise), and so does the tax gap.
const isAddedGuestsGap = (line) => line.kind === 'gapTax' || line.kind === 'gapAccommodation';

/** The live quote's gap lines, the added people's marked (as the stored reader marks them) against the party the form holds. */
function flagAddedGuestLines(lines, stored, body) {
  if (!Array.isArray(lines) || !stored || Number(stored.complementPaid || 0) === 1) return lines;
  const live = { ...stored, adults: body.adults ?? stored.adults, teens: body.teens ?? stored.teens, children: body.children ?? stored.children };
  if (!restoredPartyOf(live)) return lines;
  return lines.map((line) => (isAddedGuestsGap(line) ? { ...line, addedGuests: true } : line));
}

/** What the fiche tells under the added people's line: `{ adults, others, text }`, or null when the stay holds nobody added. */
function addedGuestsRemovalOf(stored) {
  const restored = stored && Number(stored.complementPaid || 0) !== 1 ? restoredPartyOf(stored) : null;
  return restored ? { adults: restored.removedAdults, others: restored.removedOthers, text: removalText(restored, { future: true }) } : null;
}

// The offer key the SAS dialog holds for the added people, as one gesture (client/src/plugins/sas/offerGroup.js).
const GUESTS_KEY = 'guests:removed';

/** Rule 8 — a platform « Voyageurs ajoutés » line offered before this version (key `extraGuests:0`) reads as the removal of the people, when they can leave. */
const removalKeysOf = (keys, row) => (row && Number(row.complementPaid || 0) !== 1 && restoredPartyOf(row) ? keys.map((key) => (key === 'extraGuests:0' ? GUESTS_KEY : key)) : keys);

module.exports = { GUESTS_KEY, removalKeysOf, soldPartyOf, gapPartyOf, releasedExtraUnitsOf, restoredPartyOf, removalText, withAddedGuestsRemoved, flagAddedGuestLines, isAddedGuestsGap, addedGuestsRemovalOf };
