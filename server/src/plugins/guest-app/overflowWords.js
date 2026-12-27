/**
 * The words of the overflow lodging option of « Voyageurs » (specs/guest-app/guest-app-party-and-beds.md section D, rules 33, 35, 38), in the guest's language: the card's sentence,
 * the combined quote's lines (each naming its lodging) and the staff's push. Pure: facts in, sentences out.
 */
const { eurosLabel, quoteView, wordsOf, totalOf, guestsOf } = require('./partyWords');

const langOf = (lang) => (lang === 'en' ? 'en' : 'fr');

const WORDS = Object.freeze({
  fr: Object.freeze({
    notFree: (name) => `${name} n’est pas libre à vos dates.`,
    upTo: (n) => `jusqu’à ${n} personne${n > 1 ? 's' : ''}`,
    beds: Object.freeze({ double: (n) => `${n} lit${n > 1 ? 's' : ''} double${n > 1 ? 's' : ''}`, single: (n) => `${n} lit${n > 1 ? 's' : ''} simple${n > 1 ? 's' : ''}`, bunk: (n) => `${n} lit${n > 1 ? 's' : ''} superposé${n > 1 ? 's' : ''}` }),
    mainLine: (label, lodging) => `${label} · ${lodging}`,
    stay: (name, persons, nights, perNight) => `${name} pour ${persons} personne${persons > 1 ? 's' : ''} · ${nights} nuit${nights > 1 ? 's' : ''}${perNight == null ? '' : ` × ${perNight}`}`,
    option: (name, title) => `${name} · ${title}`,
    tax: (name) => `Taxe de séjour à ${name}`,
    summary: (persons, name) => `dont ${persons} à ${name}`,
    pushShare: (persons, name) => `dont ${persons} à ${name}`,
  }),
  en: Object.freeze({
    notFree: (name) => `${name} is not available on your dates.`,
    upTo: (n) => `up to ${n} ${n > 1 ? 'people' : 'person'}`,
    beds: Object.freeze({ double: (n) => `${n} double bed${n > 1 ? 's' : ''}`, single: (n) => `${n} single bed${n > 1 ? 's' : ''}`, bunk: (n) => `${n} bunk bed${n > 1 ? 's' : ''}` }),
    mainLine: (label, lodging) => `${label} · ${lodging}`,
    stay: (name, persons, nights, perNight) => `${name} for ${persons} ${persons > 1 ? 'people' : 'person'} · ${nights} night${nights > 1 ? 's' : ''}${perNight == null ? '' : ` × ${perNight}`}`,
    option: (name, title) => `${name} · ${title}`,
    tax: (name) => `Tourist tax at ${name}`,
    summary: (persons, name) => `${persons} of them at ${name}`,
    pushShare: (persons, name) => `${persons} of them at ${name}`,
  }),
});

/** Rule 33 — « Chambre indépendante avec salle de bain privative : 1 lit double, jusqu’à 2 personnes ». `beds` is `{ double, single, bunk }` counts of the overflow lodging's plan. */
function sentenceOf({ description, beds, maxGuests }, lang = 'fr') {
  const words = WORDS[langOf(lang)];
  const bedPart = ['double', 'single', 'bunk'].filter((type) => beds && beds[type] > 0).map((type) => words.beds[type](beds[type])).join(', ');
  const tail = [bedPart, maxGuests > 0 ? words.upTo(maxGuests) : ''].filter(Boolean).join(', ');
  return [description, tail].filter(Boolean).join(description && tail ? ' : ' : '');
}

const notFreeSentence = (name, lang = 'fr') => WORDS[langOf(lang)].notFree(name);

/**
 * Rule 35 — the combined quote: the main lodging's lines for the travellers left (when some are), then the overflow lodging's own, each naming its lodging; one total; the card button.
 * `main` is the core's quote of the main supplement (or null), `annex` the overflow figures, `mainAdd` the counts that stay on the main stay.
 */
function combinedView({ main, mainAdd, annex, persons, mainName, annexName, totalCents, add }, lang = 'fr') {
  const words = WORDS[langOf(lang)];
  const lines = [];
  if (main) quoteView({ quote: main, add: mainAdd }, lang).lines.forEach((line) => lines.push({ ...line, label: words.mainLine(line.label, mainName) }));
  else if (Number(mainAdd.babies) > 0) quoteView({ quote: { totalCents: 0, includedCount: 0, extraCount: 0, supplementCents: 0, taxCents: 0 }, add: mainAdd }, lang).lines.forEach((line) => lines.push(line));
  lines.push({
    label: words.stay(annexName, persons, annex.nights, annex.perNightCents == null ? null : eurosLabel(annex.perNightCents, lang)), amountLabel: eurosLabel(annex.stayCents, lang), amountCents: annex.stayCents,
  });
  annex.optionLines.forEach((line) => lines.push({ label: words.option(annexName, line.title), amountLabel: eurosLabel(line.cents, lang), amountCents: line.cents }));
  if (annex.taxCents > 0) lines.push({ label: words.tax(annexName), amountLabel: eurosLabel(annex.taxCents, lang), amountCents: annex.taxCents });
  const total = eurosLabel(totalCents, lang);
  const base = quoteView({ quote: { totalCents, includedCount: 0, extraCount: 0, supplementCents: 0, taxCents: 0 }, add }, lang);
  return {
    ...base, lines, totalCents, totalLabel: total, free: false, summary: `${base.summary} (${words.summary(persons, annexName)})`,
  };
}

/** Rule 38 — « La Granja · +3 voyageurs dont 2 à l’Annexe (294,90 € payés) » (French, like every push). */
function pushOf({ lodging, count, persons, annexName, totalCents, afterClose }) {
  const words = wordsOf('fr');
  const part = WORDS.fr.pushShare(persons, annexName);
  return { title: 'Voyageurs et couchages', body: `${lodging} · +${words.traveller(count)} ${part} (${words.pushPaid(eurosLabel(totalCents, 'fr'))})${afterClose ? words.afterClose : ''}` };
}

module.exports = { sentenceOf, notFreeSentence, combinedView, pushOf, totalOf, guestsOf };
