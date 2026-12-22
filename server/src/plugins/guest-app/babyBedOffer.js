/**
 * The « lit bébé » home card (specs/guest-app/guest-app-baby-bed-offer.md rules 2-7). Pure: the core's facts of the stay (`reservations.babyBedFacts`) and the language come in;
 * the server decides whether the card shows and writes every word and every total.
 */

const LOCALES = Object.freeze({ fr: 'fr-FR', en: 'en-GB' });
// Always two decimals: « 5,00 € » is the figure of a bill, not a price tag.
const amountLabel = (amount, lang) => new Intl.NumberFormat(LOCALES[lang] || LOCALES.fr, { style: 'currency', currency: 'EUR' }).format(amount);

const WORDS = Object.freeze({
  fr: Object.freeze({
    eyebrow: 'Pour bébé',
    text: 'Un lit bébé peut être installé pour votre arrivée.',
    perCot: (price) => `${price} le lit pour le séjour`,
    free: 'Offert',
    book: (total) => `Réserver · ${total}`,
    bookFree: 'Réserver · offert',
    done: (count, total) => `${count > 1 ? `${count} lits bébé réservés` : 'Lit bébé réservé'} · ${total}`,
    added: (amount) => `${amount} ajoutés à votre note`,
    offered: 'offert',
    gone: 'Plus aucun lit bébé n’est disponible pour vos dates.',
    left: (left) => `Il ne reste que ${left} lit${left > 1 ? 's' : ''} bébé pour vos dates.`,
  }),
  en: Object.freeze({
    eyebrow: 'For the baby',
    text: 'A baby cot can be set up for your arrival.',
    perCot: (price) => `${price} per cot for the stay`,
    free: 'Free',
    book: (total) => `Book · ${total}`,
    bookFree: 'Book · free',
    done: (count, total) => `${count > 1 ? `${count} baby cots booked` : 'Baby cot booked'} · ${total}`,
    added: (amount) => `${amount} added to your bill`,
    offered: 'free',
    gone: 'No baby cot is available for your dates any more.',
    left: (left) => `Only ${left} baby cot${left > 1 ? 's are' : ' is'} left for your dates.`,
  }),
});

const wordsOf = (lang) => WORDS[lang] || WORDS.fr;
const eurosOf = (cents) => cents / 100;

/** Rule 2 — the cots to offer at most (the free ones for the nights), or 0 when the card does not show. */
function ceilingOf(facts) {
  if (!facts || facts.started || !facts.sellsCots) return 0;
  if (!(facts.babies > facts.babyBeds)) return 0;
  return Math.max(0, facts.cotsFree);
}

/** Rules 2-4 — `/me`'s `babyBedOffer`, or null. */
function offerOf(facts, lang = 'fr') {
  const max = ceilingOf(facts);
  if (!max) return null;
  const words = wordsOf(lang);
  const free = facts.unitCents <= 0;
  return {
    eyebrow: words.eyebrow,
    text: words.text,
    max,
    unitPrice: eurosOf(facts.unitCents),
    unitPriceLabel: free ? words.free : words.perCot(amountLabel(eurosOf(facts.unitCents), lang)),
    free,
    totals: Array.from({ length: max }, (_, i) => ({
      count: i + 1,
      label: free ? words.bookFree : words.book(amountLabel(eurosOf(facts.unitCents * (i + 1)), lang)),
    })),
  };
}

/** Rule 6 — the confirmation, the amount said once. */
function confirmationOf(count, unitCents, lang = 'fr') {
  const words = wordsOf(lang);
  return words.done(count, unitCents > 0 ? words.added(amountLabel(eurosOf(unitCents * count), lang)) : words.offered);
}

/** Rule 7 — the refusal sentence of a stock that moved: `left` cots remain. */
const stockRefusalOf = (left, lang = 'fr') => (left > 0 ? wordsOf(lang).left(left) : wordsOf(lang).gone);

module.exports = { offerOf, confirmationOf, stockRefusalOf, ceilingOf };
