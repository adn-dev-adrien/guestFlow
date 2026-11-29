/**
 * The English of the public voucher endpoints (specs/site/site-outside-resource-booking.md rule 41): the sentences the services write in French — refusals of « Mon bain » and of the
 * sale, the band and period words, the period hints, the supplement labels of a recap — said in the page's language. The services stay French (mails, stored recaps, the back-office);
 * the controllers localise the ANSWER, the way `publicOrdersController`'s own MESSAGES already do. An absent or unknown language is French, and a sentence this table does not know is
 * left as the service wrote it, never invented.
 */

const MONTHS = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
const longDate = (day, month, year) => `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;

const languageOf = (req) => {
  const body = req && req.body && typeof req.body === 'object' ? req.body : {};
  const query = (req && req.query) || {};
  return body.lang === 'en' || body.language === 'en' || query.lang === 'en' ? 'en' : 'fr';
};

const quoted = (text) => text.replace(/«\s?/g, '“').replace(/\s?»/g, '”');

const PERIOD = Object.freeze({ semaine: 'week', 'week-end': 'weekend' });

/** The period hints of rule 11 of the week-weekend spec, per period and band — public holidays included, as `periodOf` reads them. */
const PERIOD_HINTS = Object.freeze({
  week: Object.freeze({
    day: 'Week: Monday to Friday during the day, public holidays excepted. Usable at the weekend with a supplement.',
    evening: 'Week: Monday to Thursday in the evening, public holidays and their eves excepted. Usable at the weekend with a supplement.',
  }),
  weekend: Object.freeze({
    day: 'Weekend: Saturday, Sunday and public holidays, during the day. Usable every day.',
    evening: 'Weekend: Friday, Saturday, Sunday, public holidays and the eve of a public holiday, in the evening. Usable every day.',
  }),
});

const SENTENCES = Object.freeze({
  'Demande invalide.': 'Invalid request.',
  'Vérification impossible, recommencer.': 'Verification failed, please try again.',
  'Code mal recopié : vérifier chaque caractère.': 'Code mistyped: please check every character.',
  'Code inconnu.': 'Unknown code.',
  'Ce bon a expiré.': 'This voucher has expired.',
  'Ce bon est entièrement utilisé.': 'This voucher has been used in full.',
  'Trop d’essais. Nouvelle saisie possible plus tard.': 'Too many attempts. Please try again later.',
  'Vérification indisponible pour le moment.': 'Verification is unavailable for now.',
  'Le solde de ce bon a changé : vérifier à nouveau.': 'The balance of this voucher has changed: please check again.',
  'Ce bon ne convient pas à cet achat.': 'This voucher does not suit this purchase.',
  'Ce bon a été annulé.': 'This voucher has been cancelled.',
  'Ce bon est valable pour un séjour dans nos logements, pas pour une séance.': 'This voucher is valid for a stay in our accommodation, not for a session.',
  'Les réservations en ligne ne sont pas disponibles pour le moment.': 'Online booking is not available at the moment.',
  'Période invalide.': 'Invalid period.',
  'Temps supplémentaire : un nombre entier de minutes est attendu.': 'Extra time: a whole number of minutes is expected.',
  'Options choisies : une liste est attendue.': 'Chosen options: a list is expected.',
  'Créneau invalide.': 'Invalid slot.',
  'Ce créneau n’est plus libre.': 'This slot is no longer available.',
  'Ce créneau est hors des horaires de la ressource.': 'This slot is outside the opening hours.',
  'Ce créneau est passé.': 'This slot has already passed.',
  'Ce créneau est trop proche pour chauffer la ressource.': 'This slot is too soon to heat the resource.',
  'Durée ou heure de début invalide pour cette ressource.': 'Invalid duration or start time for this resource.',
  'Cette ressource ne se réserve pas à l’heure.': 'This resource cannot be booked by the hour.',
  'L’heure offerte ne tient plus à ce créneau.': 'The complimentary hour no longer fits this slot.',
  'Le temps supplémentaire ne tient pas après l’heure offerte à ce créneau.': 'The extra time does not fit after the complimentary hour at this slot.',
  'Prix indisponible.': 'Price unavailable.',
  'Prix modifié : recommencer.': 'Price changed: please start again.',
  'Adresse e-mail invalide.': 'Invalid e-mail address.',
  'Numéro de téléphone invalide.': 'Invalid phone number.',
  'Les conditions du bain ne sont pas encore publiées : la réservation n’est pas ouverte.': 'The bath terms are not published yet: booking is not open.',
  'Les conditions ont changé : relire et accepter la dernière version.': 'The terms have changed: please read and accept the latest version.',
  'Les conditions doivent être acceptées.': 'The terms must be accepted.',
  'Le créneau a changé depuis le récapitulatif (heure offerte, durée) : relire le récapitulatif avant de confirmer.': 'The slot has changed since the summary (complimentary hour, duration): please review the summary before confirming.',
  'Réservation introuvable.': 'Booking not found.',
  'Le paiement en ligne n’est pas disponible pour le moment.': 'Online payment is not available at the moment.',
  'La vente en ligne n’est pas disponible pour le moment.': 'Online sales are unavailable for now.',
  'Le paiement n’a pas pu être préparé, réessayer.': 'The payment could not be prepared, please try again.',
  'Le paiement n’a pas pu être préparé.': 'The payment could not be prepared.',
  'Période : semaine ou week-end est à choisir.': 'Period: please choose week or weekend.',
  'Période : ce bon ne se vend pas pour cette période.': 'Period: this voucher is not sold for this period.',
  'Offre inconnue.': 'Unknown offer.',
  'Cette offre n’est plus en vente.': 'This offer is no longer on sale.',
  'Bon introuvable.': 'Voucher not found.',
  'Un paiement est en cours de confirmation.': 'A payment is being confirmed.',
  'Temps supplémentaire : non proposé avec ce bon.': 'Extra time: not offered with this voucher.',
});

const BY_CODE = Object.freeze({
  SLOT_TAKEN: 'This slot is no longer available.',
  SLOT_UNAVAILABLE: 'This slot cannot be booked.',
  PRICE_UNAVAILABLE: 'Price unavailable.',
  SESSION_STEP: 'This duration does not fit the booking steps.',
  SESSION_TOO_SHORT: 'This duration is shorter than the minimum.',
  SESSION_MINUTES_INVALID: 'Invalid duration.',
  SESSION_OUT_OF_BAND: 'This duration does not fit in the day or evening band.',
  SESSION_BAND_NOT_SOLD: 'This time band is not sold for this date.',
  SESSION_AFTER_CLOSE: 'The session would end after closing time.',
  SESSION_OFF_GRID: 'This slot does not fall on the booking grid.',
  SESSION_UNAVAILABLE: 'This resource cannot be booked by the hour.',
  SESSION_INVALID: 'The session must state its band and duration.',
  SESSION_START_INVALID: 'Invalid start time.',
  SESSION_OFFSET_INVALID: 'Invalid duration for this voucher.',
  SESSION_BAND_UNKNOWN: 'Unknown time band.',
  BOOKING_REFUSED: 'The booking could not be completed.',
  SALE_REFUSED: 'The booking could not be completed.',
  COMPOSITION_INVALID: 'This composition is not valid.',
  VALIDITY_INVALID: 'The validity is not valid.',
  ADDON_NOT_OFFERED: 'This option is not offered with this voucher.',
});

const PATTERNS = Object.freeze([
  [/^Période trop longue : (\d+) jours au plus\.$/, (m) => `Period too long: ${m[1]} days at most.`],
  [/^Réservable jusqu’au (.+)\.$/, (m, result) => (result.horizonUntil ? `Bookable until ${longDate(...result.horizonUntil.split('-').reverse())}.` : null)],
  [/^Option choisie : « (.+) » n’est pas proposée(?: avec ce bon)?\.$/, (m) => `Chosen option: “${m[1]}” is not offered.`],
  [/^Option choisie : la quantité de « (.+) » va de 1 à (\d+)\.$/, (m) => `Chosen option: the quantity of “${m[1]}” goes from 1 to ${m[2]}.`],
  [/^Option choisie : « (.+) » figure deux fois\.$/, (m) => `Chosen option: “${m[1]}” appears twice.`],
  [/^pour (\d+) personnes?$/, (m) => `for ${m[1]} ${Number(m[1]) === 1 ? 'person' : 'people'}`],
  [/^Nombre de personnes : de 1 à (\d+)\.$/, (m) => `Number of people: from 1 to ${m[1]}.`],
  [/^Ce bon a expiré le (\d{2})\/(\d{2})\/(\d{4})\.$/, (m) => `This voucher expired on ${longDate(m[1], m[2], m[3])}.`],
  [/^Ce bon a déjà été utilisé le (\d{2})\/(\d{2})\/(\d{4})\.$/, (m) => `This voucher was already used on ${longDate(m[1], m[2], m[3])}.`],
  [/^Ce bon est valable pour (.+), pas pour un séjour\.$/, (m) => `This voucher is valid for ${quoted(m[1])}, not for a stay.`],
  [/^Ce bon est valable pour (.+), pas pour (.+)\.$/, (m) => `This voucher is valid for ${quoted(m[1])}, not for ${quoted(m[2])}.`],
  [/^« (.+) » se réserve par tranches de (\d+) min : (\d+) min ne convient pas\.$/, (m) => `“${m[1]}” is booked in steps of ${m[2]} min: ${m[3]} min does not fit.`],
  [/^« (.+) » se réserve pour (\d+) min au moins : (\d+) min est trop court\.$/, (m) => `“${m[1]}” is booked for ${m[2]} min at least: ${m[3]} min is too short.`],
]);

/** The sentence of a refusal in the asked language: the table by exact French sentence, then the patterns that carry a figure, then the code's generic words, else what the service wrote. */
function messageOf(result, lang) {
  if (lang !== 'en' || !result) return result && result.message;
  const written = typeof result.message === 'string' ? result.message : '';
  if (SENTENCES[written]) return SENTENCES[written];
  for (const [pattern, say] of PATTERNS) {
    const found = pattern.exec(written);
    const said = found ? say(found, result) : null;
    if (said) return said;
  }
  return BY_CODE[result.code] || written || null;
}

const LABELS = Object.freeze({
  'Supplément soirée': 'Evening supplement',
  'Supplément week-end': 'Weekend supplement',
  'Supplément soirée week-end': 'Weekend evening supplement',
  'Supplément créneau': 'Slot supplement',
  'Personne supplémentaire': 'Extra person',
  'Heure offerte': 'Complimentary hour',
  'Boisson offerte': 'Complimentary drink',
  'journée': 'day',
  'soirée': 'evening',
  'semaine': 'week',
  'week-end': 'weekend',
});

const DETAIL = /^(.+?) en (journée|soirée)(?: · (semaine|week-end))?(?: \+ (.+) de temps supplémentaire)?(?: · de (\d{2}:\d{2}) à (\d{2}:\d{2}))?$/;

const BAND_NAMES = Object.freeze({ Jour: 'Day', Soir: 'Evening' });
const SESSION_LABEL = /^(.+) · (journée|soirée)(?: · (semaine|week-end))?$/;
const BAND_SEGMENT = /^(Jour|Soir)(?= · |$)/;

/** « Jour · 18:00–19:00 · 1 h × 50,00 € ; Soir · … »: the band word of each segment, the figures untouched. */
const bandDetail = (text) => text.split(' ; ').map((part) => part.replace(BAND_SEGMENT, (word) => BAND_NAMES[word])).join(' ; ');

function sentence(text) {
  if (LABELS[text]) return LABELS[text];
  const session = SESSION_LABEL.exec(text);
  if (session) return `${session[1]} · ${LABELS[session[2]]}${session[3] ? ` · ${PERIOD[session[3]]}` : ''}`;
  if (BAND_SEGMENT.test(text)) return bandDetail(text);
  const extra = /^Temps supplémentaire · (.+)$/.exec(text);
  if (extra) return `Extra time · ${extra[1]}`;
  const detail = DETAIL.exec(text);
  if (detail) {
    const [, length, band, period, given, from, to] = detail;
    return `${length} in the ${band === 'journée' ? 'daytime' : 'evening'}${period ? ` · ${PERIOD[period]}` : ''}${given ? ` + ${given} of extra time` : ''}${from ? ` · from ${from} to ${to}` : ''}`;
  }
  return text;
}

const refIdOf = (ref, prefix) => {
  const found = typeof ref === 'string' && ref.startsWith(`${prefix}:`) ? Number(ref.slice(prefix.length + 1)) : NaN;
  return Number.isInteger(found) ? found : null;
};

// The operator's own words: an option, an add-on or a campaign title is never run through `sentence` (rule 41, loop R2 RR2-10), whatever it says.
const OPERATOR_KINDS = new Set(['option', 'addOn', 'amount']);

// A neutral stand-in for the operator's resource name while `sentence` says the rest of a session label.
const NAME_STAND_IN = 'Bain nordique';

/**
 * One label of an answer. A catalogue name follows the catalogue when `names` (the English resolver) is given (RR2-16): an option or add-on by its `option:<id>`, the bath by
 * its `resource:<id>` — the name leading a session label (« Bain nordique · journée »), the words after it said by `sentence`. Without a translation the French stays.
 */
function labelOf(node, written, names) {
  if (node.kind === 'amount') return written;
  // Rule 27 — the extra people are a service sentence, never the article's own name (« Peignoir ») the catalogue would translate.
  if (node.kind === 'equipment') return sentence(written);
  const optionId = refIdOf(node.articleRef, 'option');
  if (optionId !== null || OPERATOR_KINDS.has(node.kind)) return names && optionId !== null ? names.optionTitle(optionId, written) : written;
  const resourceId = refIdOf(node.articleRef, 'resource');
  // Only a session line starts with the resource's name: an extra-time line (« Temps supplémentaire · 1 h ») is a service sentence.
  if (resourceId === null || !names || node.kind === 'extra') return sentence(written);
  const [name] = written.split(' · ');
  const shown = names.resourceName(resourceId, name);
  // The operator's resource name never goes through the sentence table (« X en soirée » must stay as written): a neutral stand-in takes its place.
  const said = sentence(`${NAME_STAND_IN}${written.slice(name.length)}`);
  return said.startsWith(NAME_STAND_IN) ? `${shown}${said.slice(NAME_STAND_IN.length)}` : sentence(written);
}

/** Deep copy of an answer with its labels, details and period hints in English; figures, names and the operator's own texts are untouched. `context.names`: the English catalogue (`translationResolver.forLang('en')`). */
function localize(node, lang, context = {}) {
  if (lang !== 'en' || node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((item) => localize(item, lang, context));
  const here = node.band && node.band.key ? { ...context, bandKey: node.band.key } : context;
  const operatorNode = OPERATOR_KINDS.has(node.kind);
  const copy = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'hint' && typeof value === 'string' && node.period && here.bandKey && PERIOD_HINTS[node.period] && PERIOD_HINTS[node.period][here.bandKey]) copy[key] = PERIOD_HINTS[node.period][here.bandKey];
    else if (key === 'label' && typeof value === 'string') copy[key] = labelOf(node, value, here.names);
    else if (key === 'detail' && typeof value === 'string' && operatorNode) copy[key] = value;
    else if (['detail', 'supplementLabel'].includes(key) && typeof value === 'string') copy[key] = sentence(value);
    else if (key === 'resourceName' && typeof value === 'string' && here.names && Number.isInteger(node.resourceId)) copy[key] = here.names.resourceName(node.resourceId, value);
    else if (key === 'resource' && here.names && value && typeof value === 'object' && Number.isInteger(value.id) && typeof value.name === 'string') {
      copy[key] = { ...localize(value, lang, here), name: here.names.resourceName(value.id, value.name) };
    } else copy[key] = localize(value, lang, here);
  }
  return copy;
}

module.exports = {
  languageOf, messageOf, localize, PERIOD_HINTS, longDate,
};
