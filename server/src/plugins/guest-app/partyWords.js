/**
 * The words of the travellers a guest adds (specs/guest-app/guest-app-party-and-beds.md rules 1-10), in the guest's language: the party line, the capacity sentence, the quote's lines,
 * the buttons, the notice after an addition and the staff's push. Pure: facts in, sentences out — the client prints them.
 */

const LOCALES = Object.freeze({ fr: 'fr-FR', en: 'en-GB' });
const langOf = (lang) => (lang === 'en' ? 'en' : 'fr');
const KINDS = Object.freeze(['adults', 'teens', 'children', 'babies']);

// Always two decimals: « 84,90 € » is the figure of a bill, not a price tag.
const eurosLabel = (cents, lang) => new Intl.NumberFormat(LOCALES[langOf(lang)], { style: 'currency', currency: 'EUR' }).format(cents / 100);

const WORDS = Object.freeze({
  fr: Object.freeze({
    traveller: (n) => `${n} voyageur${n > 1 ? 's' : ''}`,
    baby: (n) => `${n} bébé${n > 1 ? 's' : ''}`,
    kind: Object.freeze({
      adults: (n) => `${n} adulte${n > 1 ? 's' : ''}`,
      teens: (n) => `${n} ado${n > 1 ? 's' : ''}`,
      children: (n) => `${n} enfant${n > 1 ? 's' : ''}`,
      babies: (n) => `${n} bébé${n > 1 ? 's' : ''}`,
    }),
    capacity: (name, max, babiesToo) => `${name} accueille jusqu’à ${max} personnes${babiesToo ? ', bébés en plus' : ''}.`,
    reached: (max) => `Capacité atteinte : ${max} personnes`,
    complete: (name) => `${name} est complète`,
    included: (n) => `${n > 1 ? `${n} voyageurs compris` : '1 voyageur compris'} dans votre tarif`,
    includedAmount: 'compris',
    supplement: (n) => `Supplément ${n > 1 ? `${n} voyageurs supplémentaires` : 'voyageur supplémentaire'}, séjour entier`,
    tax: 'Taxe de séjour',
    babyFree: (n) => `${n > 1 ? `${n} bébés` : '1 bébé'} · offert`,
    free: 'offert',
    total: 'Total',
    cardButton: (total) => `Payer ${total} en ligne et ajouter`,
    noneButton: (n) => `Ajouter ${n > 1 ? `${n} voyageurs` : '1 voyageur'}`,
    nonRefundable: 'Non remboursable, comme votre séjour : payé en ligne maintenant, ce supplément ne sera pas remboursé si ces voyageurs ne viennent pas.',
    accept: 'J’ai compris, ce supplément n’est pas remboursable.',
    paid: (amount) => `${amount} payés`,
    gratis: 'sans supplément',
    done: (n, how) => `${n > 1 ? `${n} voyageurs ajoutés` : '1 voyageur ajouté'}, ${how}.`,
    bedsHint: ' Pensez aux couchages.',
    orderLine: (n) => `${n > 1 ? `${n} voyageurs supplémentaires` : '1 voyageur supplémentaire'}`,
    lineTitle: 'Voyageurs supplémentaires',
    pushPaid: (amount) => `${amount} payés`,
    pushFree: 'gratuit',
    afterClose: ' — après la clôture des couchages',
  }),
  en: Object.freeze({
    traveller: (n) => `${n} traveller${n > 1 ? 's' : ''}`,
    baby: (n) => `${n} ${n > 1 ? 'babies' : 'baby'}`,
    kind: Object.freeze({
      adults: (n) => `${n} adult${n > 1 ? 's' : ''}`,
      teens: (n) => `${n} teen${n > 1 ? 's' : ''}`,
      children: (n) => `${n} child${n > 1 ? 'ren' : ''}`,
      babies: (n) => `${n} ${n > 1 ? 'babies' : 'baby'}`,
    }),
    capacity: (name, max, babiesToo) => `${name} sleeps up to ${max} people${babiesToo ? ', babies on top' : ''}.`,
    reached: (max) => `Full capacity: ${max} people`,
    complete: (name) => `${name} is full`,
    included: (n) => `${n > 1 ? `${n} travellers` : '1 traveller'} included in your rate`,
    includedAmount: 'included',
    supplement: (n) => `${n > 1 ? `${n} extra travellers` : 'Extra traveller'} supplement, whole stay`,
    tax: 'Tourist tax',
    babyFree: (n) => `${n > 1 ? `${n} babies` : '1 baby'} · free`,
    free: 'free',
    total: 'Total',
    cardButton: (total) => `Pay ${total} online and add`,
    noneButton: (n) => `Add ${n > 1 ? `${n} travellers` : '1 traveller'}`,
    nonRefundable: 'Non-refundable, like your stay: paid online now, this supplement will not be refunded if these travellers do not come.',
    accept: 'I understand this supplement is non-refundable.',
    paid: (amount) => `${amount} paid`,
    gratis: 'no extra charge',
    done: (n, how) => `${n > 1 ? `${n} travellers added` : '1 traveller added'}, ${how}.`,
    bedsHint: ' Remember the sleeping arrangements.',
    orderLine: (n) => `${n > 1 ? `${n} extra travellers` : '1 extra traveller'}`,
    lineTitle: 'Extra travellers',
    pushPaid: (amount) => `${amount} paid`,
    pushFree: 'free',
    afterClose: ' — after the beds closed',
  }),
});

const wordsOf = (lang) => WORDS[langOf(lang)];
const guestsOf = (counts) => Number(counts.adults || 0) + Number(counts.teens || 0) + Number(counts.children || 0);
const totalOf = (counts) => KINDS.reduce((n, kind) => n + Number(counts[kind] || 0), 0);

/** The stay card's party line: « 8 voyageurs + 1 bébé ». */
function partyLabel(counts, lang = 'fr') {
  const words = wordsOf(lang);
  const guests = guestsOf(counts);
  const babies = Number(counts.babies || 0);
  return [guests > 0 ? words.traveller(guests) : null, babies > 0 ? (guests > 0 ? `+ ${words.baby(babies)}` : words.baby(babies)) : null].filter(Boolean).join(' ');
}

/** « 2 adultes, 1 enfant » — what is added, the kinds that are not zero. */
const kindsLabel = (counts, lang = 'fr') => KINDS.filter((kind) => Number(counts[kind] || 0) > 0).map((kind) => wordsOf(lang).kind[kind](Number(counts[kind]))).join(', ');

/** Rule 1, 3 — the capacity sentence and the state sentence (`reached` / `complete`), or null when the lodging states no ceiling. */
function capacityView({ name, capacity }, lang = 'fr') {
  const words = wordsOf(lang);
  const { maxGuests, maxBabies, guestsLeft, babiesLeft } = capacity;
  const fullGuests = guestsLeft === 0;
  const state = fullGuests && babiesLeft > 0 ? 'babiesOnly' : (fullGuests ? 'complete' : 'open');
  return {
    sentence: maxGuests > 0 ? words.capacity(name, maxGuests, maxBabies > 0) : null,
    state,
    reachedSentence: maxGuests > 0 ? words.reached(maxGuests) : null,
    stateSentence: maxGuests > 0 && fullGuests ? (state === 'complete' ? words.complete(name) : words.reached(maxGuests)) : null,
  };
}

/** Rule 4, 6 — the quote's lines as the server words them, then the total, the non-refundable notice and its acceptance (above 0 €) and the buttons. */
function quoteView({ quote, add }, lang = 'fr') {
  const words = wordsOf(lang);
  const lines = [];
  if (quote.includedCount > 0) lines.push({ label: words.included(quote.includedCount), amountLabel: words.includedAmount, amountCents: 0 });
  if (quote.supplementCents > 0 || quote.extraCount > 0) {
    lines.push({ label: words.supplement(quote.extraCount), amountLabel: eurosLabel(quote.supplementCents, lang), amountCents: quote.supplementCents });
  }
  if (quote.taxCents > 0) lines.push({ label: words.tax, amountLabel: eurosLabel(quote.taxCents, lang), amountCents: quote.taxCents });
  if (Number(add.babies) > 0) lines.push({ label: words.babyFree(Number(add.babies)), amountLabel: words.free, amountCents: 0 });
  const count = totalOf(add);
  const total = eurosLabel(quote.totalCents, lang);
  return {
    lines,
    totalCents: quote.totalCents,
    totalLabel: total,
    free: quote.totalCents <= 0,
    nonRefundable: quote.totalCents > 0 ? { notice: words.nonRefundable, accept: words.accept } : null,
    buttons: { card: words.cardButton(total), none: words.noneButton(count) },
    summary: kindsLabel(add, lang),
  };
}

/** Rule 10 — the notice after an addition: « 2 voyageurs ajoutés, 84,90 € payés. Pensez aux couchages. » */
function notice({ count, totalCents, bedsOpen }, lang = 'fr') {
  const words = wordsOf(lang);
  const how = totalCents <= 0 ? words.gratis : words.paid(eurosLabel(totalCents, lang));
  return `${words.done(count, how)}${bedsOpen ? words.bedsHint : ''}`;
}

/** Rule 9 — the staff's push (French, like every push): « La Granja · +2 voyageurs (84,90 € payés) ». */
function pushOf({ lodging, count, totalCents, afterClose }) {
  const words = WORDS.fr;
  const how = totalCents <= 0 ? words.pushFree : words.pushPaid(eurosLabel(totalCents, 'fr'));
  return { title: 'Voyageurs et couchages', body: `${lodging} · +${words.traveller(count)} (${how})${afterClose ? words.afterClose : ''}` };
}

/** The order line of a card payment, as the guest and the staff read it. */
const orderLineLabel = (line, lang = 'fr') => `${wordsOf(lang).orderLine(totalOf(line.add || {}))} (${kindsLabel(line.add || {}, lang)})`;

module.exports = {
  KINDS, eurosLabel, partyLabel, kindsLabel, capacityView, quoteView, notice, pushOf, orderLineLabel, wordsOf, totalOf, guestsOf,
};
