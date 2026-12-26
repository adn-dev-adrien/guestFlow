/**
 * Offering the people added after payment (specs/sas/offer-whole-complement.md rules 5-9): they leave the reservation, so their
 * tourist tax is neither billed nor declared. Pure: no DB, no clock.
 *
 *   soldPartyOf(row)      → { adults, occupants } the party the solde was paid for, or null when the stay does not record it
 *   restoredPartyOf(row)  → the party to write back ({ adults, teens, children, removedAdults, removedOthers }), or null when nobody was added
 */

const { EXTRA_GUEST_GAP_LABEL } = require('../../catalogue/utils/complementGapLines');

const int = (value) => Math.max(0, Math.round(Number(value) || 0));

// Direct stays priced from the fiche record no sold party (only platform stays do, by trigger): their added guests are not offerable (shortcut: upgrade when the solde payment stamps the party for every channel).
function soldPartyOf(row) {
  const r = row || {};
  const adults = r.touristTaxSoldAdults ?? r.platformPaidAdults;
  const occupants = r.touristTaxSoldOccupants ?? r.platformPaidOccupants ?? r.platformPaidGuests;
  if (adults == null || occupants == null || !Number.isFinite(Number(adults)) || !Number.isFinite(Number(occupants))) return null;
  return { adults: Math.max(1, int(adults)), occupants: Math.max(1, int(occupants)) };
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
  if (!sold) return null;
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
  return restored ? { ...body, adults: restored.adults, teens: restored.teens, children: restored.children } : body;
}

/** The live quote's gap lines, the added people's marked (as the stored reader marks them) against the party the form holds. */
function flagAddedGuestLines(lines, stored, body) {
  if (!Array.isArray(lines) || !stored || Number(stored.complementPaid || 0) === 1) return lines;
  const live = { ...stored, adults: body.adults ?? stored.adults, teens: body.teens ?? stored.teens, children: body.children ?? stored.children };
  if (!restoredPartyOf(live)) return lines;
  return lines.map((line) => (line.kind === 'gapTax' || line.label === EXTRA_GUEST_GAP_LABEL ? { ...line, addedGuests: true } : line));
}

/** What the fiche tells under the added people's line: `{ adults, others, text }`, or null when the stay holds nobody added. */
function addedGuestsRemovalOf(stored) {
  const restored = stored && Number(stored.complementPaid || 0) !== 1 ? restoredPartyOf(stored) : null;
  return restored ? { adults: restored.removedAdults, others: restored.removedOthers, text: removalText(restored, { future: true }) } : null;
}

module.exports = { soldPartyOf, restoredPartyOf, removalText, withAddedGuestsRemoved, flagAddedGuestLines, addedGuestsRemovalOf };
