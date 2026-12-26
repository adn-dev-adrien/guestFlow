/**
 * « Offrir » on the lines of a SAS recap, with the people added after payment as ONE gesture
 * (specs/sas/offer-whole-complement.md rules 3, 5): their lines (`addedGuests: true`) share the key `guests:removed`.
 * Intent only: the server decides what is offerable, what an offer costs and which party is restored.
 */

export const GUESTS_KEY = 'guests:removed';

const isGap = (key) => String(key || '').startsWith('gap:');

/** The key the dialog's offered set holds for a recap line. */
export const offerKeyOf = (line) => (line.addedGuests ? GUESTS_KEY : line.key);

export const canOffer = (line) => Boolean(line.offerable && line.key && !line.offerLocked);

/** The keys « Tout offrir » sets: every offerable line, the added people once. */
export function allOfferKeys(lines) {
  return [...new Set((lines || []).filter(canOffer).map(offerKeyOf))];
}

export const allOffered = (lines, isOffered) => {
  const keys = allOfferKeys(lines);
  return keys.length > 0 && keys.every((key) => isOffered(key));
};

/** What the drafts send: the gap lines offered by key (the added people's own keys never go), and whether the people leave. */
export function offeredGapsDraft(offered) {
  return {
    offeredGapKeys: [...offered].filter(isGap),
    removeAddedGuests: offered.has(GUESTS_KEY),
  };
}
