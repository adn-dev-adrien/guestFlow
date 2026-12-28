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

/**
 * §3.5 rule 15 — the people the complement names when the stay records no sold party: the added adults = the tax gap ÷ (rate × nights), a whole
 * number ≥ 1; the added occupants = the extra-guest count of the accommodation gap, never fewer than the adults. Null when no whole number of adults explains the tax.
 */
function gapPartyOf(row) {
  const basis = row && row.complementGapBasis;
  if (!basis || !(basis.nights > 0) || !basis.tax || !(basis.tax.rateCents > 0)) return null;
  const adults = Math.max(0, basis.tax.currentCents - basis.tax.contribCents) / (basis.tax.rateCents * basis.nights);
  if (!Number.isInteger(adults) || adults < 1) return null;
  const guest = basis.extraGuest;
  const count = guest && guest.unitCents > 0 ? basis.parts.accommodationCents / (guest.unitCents * basis.nights) : 0;
  return { adults, occupants: Math.max(adults, Number.isInteger(count) && count >= 1 && count <= guest.count ? count : 0) };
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

/**
 * Rule 17 — per extra key, the units the removed people raised: the gap units of each line (cents ÷ unit price), at most one per removed person.
 * Fed to the frozen-extras judge so « Tout offrir » may lower exactly those units on a started stay.
 */
function releasedExtraUnitsOf(row) {
  const restored = restoredPartyOf(row);
  const items = restored && row.complementGapBasis ? row.complementGapBasis.parts.items : [];
  const people = restored ? restored.removedAdults + restored.removedOthers : 0;
  const units = {};
  for (const item of items) {
    const unit = Math.round(Number(item.unitPrice || 0) * 100);
    const whole = unit > 0 ? item.cents / unit : 0;
    if (Number.isInteger(whole) && whole >= 1) units[item.key] = Math.min(whole, people);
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
