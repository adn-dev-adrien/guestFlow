/**
 * Offering the people added after payment (specs/sas/offer-whole-complement.md rules 5-9): they leave the reservation, so their
 * tourist tax is neither billed nor declared. Pure: no DB, no clock.
 *
 *   soldPartyOf(row)      → { adults, occupants } the party the solde was paid for, or null when the stay does not record it
 *   restoredPartyOf(row)  → the party to write back ({ adults, teens, children, removedAdults, removedOthers }), or null when nobody was added
 */

const int = (value) => Math.max(0, Math.round(Number(value) || 0));

// Direct stays priced from the fiche record no sold party (only platform stays do, by trigger): their added guests are not offerable (shortcut: upgrade when the solde payment stamps the party for every channel).
function soldPartyOf(row) {
  const r = row || {};
  const adults = r.touristTaxSoldAdults ?? r.platformPaidAdults;
  const occupants = r.touristTaxSoldOccupants ?? r.platformPaidOccupants ?? r.platformPaidGuests;
  if (adults == null || occupants == null || !Number.isFinite(Number(adults)) || !Number.isFinite(Number(occupants))) return null;
  return { adults: Math.max(1, int(adults)), occupants: Math.max(1, int(occupants)) };
}

/** The sold party carries no age split beyond the adults: the minors it kept are the occupants less the adults, children leave first, then teens. */
function restoredPartyOf(row) {
  const sold = soldPartyOf(row);
  if (!sold) return null;
  const adults = Math.max(1, int(row.adults || 1));
  const teens = int(row.teens);
  const children = int(row.children);
  if (adults <= sold.adults && adults + teens + children <= sold.occupants) return null;
  const nextAdults = Math.min(adults, sold.adults);
  const minorsKept = Math.max(0, sold.occupants - nextAdults);
  const nextTeens = Math.min(teens, minorsKept);
  const nextChildren = Math.min(children, minorsKept - nextTeens);
  return {
    adults: nextAdults,
    teens: nextTeens,
    children: nextChildren,
    removedAdults: adults - nextAdults,
    removedOthers: teens - nextTeens + children - nextChildren,
  };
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

module.exports = { soldPartyOf, restoredPartyOf, removalText };
