/**
 * The English of the public session endpoints (specs/site/site-outside-resource-booking.md rule 41): the refusals of `/public/v1/sessions/*` and the band words of a recap, said in the
 * page's language. The service stays French — its recap is stored and mailed in French, the back-office reads it — and the controller localises the ANSWER. An absent or unknown language
 * is French; a sentence this table does not know is left as the service wrote it, never invented.
 */

const MONTHS = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
const longDate = (iso) => { const [year, month, day] = iso.split('-'); return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`; };

const languageOf = (req) => {
  const body = req && req.body && typeof req.body === 'object' ? req.body : {};
  const query = (req && req.query) || {};
  return body.lang === 'en' || body.language === 'en' || query.lang === 'en' ? 'en' : 'fr';
};

const SENTENCES = Object.freeze({
  'Demande invalide.': 'Invalid request.',
  'Vérification impossible, recommencer.': 'Verification failed, please try again.',
  'Cette activité ne se réserve pas en ligne pour le moment.': 'This activity cannot be booked online at the moment.',
  'Cette ressource ne se réserve pas à l’heure.': 'This resource cannot be booked by the hour.',
  'Durée invalide.': 'Invalid duration.',
  'Période invalide.': 'Invalid period.',
  'Options choisies : une liste est attendue.': 'Chosen options: a list is expected.',
  'Une option choisie n’est pas proposée.': 'A chosen option is not offered.',
  'Créneau invalide.': 'Invalid slot.',
  'Ce créneau n’est plus libre.': 'This slot is no longer available.',
  'Ce créneau est hors des horaires de la ressource.': 'This slot is outside the opening hours.',
  'Ce créneau est passé.': 'This slot has already passed.',
  'Ce créneau est trop proche pour chauffer la ressource.': 'This slot is too soon to heat the resource.',
  'Durée ou heure de début invalide pour cette ressource.': 'Invalid duration or start time for this resource.',
  'L’heure offerte ne tient plus à ce créneau.': 'The complimentary hour no longer fits this slot.',
  'Le temps supplémentaire ne tient pas après l’heure offerte à ce créneau.': 'The extra time does not fit after the complimentary hour at this slot.',
  'Prix indisponible.': 'Price unavailable.',
  'Prix modifié : recommencer.': 'Price changed: please start again.',
  'Le prénom est demandé.': 'The first name is required.',
  'Le nom est demandé.': 'The last name is required.',
  'Adresse e-mail invalide : vérifiez le @ et le domaine.': 'Invalid e-mail address: check the @ and the domain.',
  'Numéro de téléphone invalide.': 'Invalid phone number.',
  'Les conditions ne sont pas encore publiées : la réservation n’est pas ouverte.': 'The terms are not published yet: booking is not open.',
  'Les conditions ont changé : relire et accepter la dernière version.': 'The terms have changed: please read and accept the latest version.',
  'Les conditions doivent être acceptées.': 'The terms must be accepted.',
  'Le paiement en ligne n’est pas disponible pour le moment.': 'Online payment is not available at the moment.',
  'Le paiement n’a pas pu être préparé, réessayer.': 'The payment could not be prepared, please try again.',
  'Réservation introuvable.': 'Booking not found.',
  'Le paiement n’est pas en échec : aucune demande à envoyer.': 'The payment has not failed: there is no request to send.',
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
  SESSION_OFFSET_INVALID: 'Invalid duration for this session.',
  SESSION_BAND_UNKNOWN: 'Unknown time band.',
  BOOKING_REFUSED: 'The booking could not be completed.',
  SALE_REFUSED: 'The booking could not be completed.',
});

const quoted = (text) => text.replace(/«\s?/g, '“').replace(/\s?»/g, '”');

const PATTERNS = Object.freeze([
  [/^Période trop longue : (\d+) jours au plus\.$/, (m) => `Period too long: ${m[1]} days at most.`],
  [/^Réservable jusqu’au (.+)\.$/, (m, result) => (result.horizonUntil ? `Bookable until ${longDate(result.horizonUntil)}.` : null)],
  [/^Option choisie : la quantité de « (.+) » est invalide\.$/, (m) => `Chosen option: the quantity of “${m[1]}” is invalid.`],
  [/^Option choisie : « (.+) » figure deux fois\.$/, (m) => `Chosen option: “${m[1]}” appears twice.`],
  [/^Nombre de personnes : de 1 à (\d+)\.$/, (m) => `Number of people: from 1 to ${m[1]}.`],
  [/^(« .+ ») se réserve par tranches de (\d+) min : (\d+) min ne convient pas\.$/, (m) => `${quoted(m[1])} is booked in steps of ${m[2]} min: ${m[3]} min does not fit.`],
  [/^(« .+ ») se réserve pour (\d+) min au moins : (\d+) min est trop court\.$/, (m) => `${quoted(m[1])} is booked for ${m[2]} min at least: ${m[3]} min is too short.`],
]);

/** The sentence of a refusal in the asked language: the table by exact French sentence, then the patterns that carry a figure, then the code's generic words, else what the service wrote. */
function messageOf(result, lang) {
  if (result && result.message && typeof result.message === 'object') return result.message[lang] || result.message.fr;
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

const BAND_SUFFIX = /( · )(journée|soirée)$/;
const BAND_EN = Object.freeze({ journée: 'day', soirée: 'evening' });

const optionIdOf = (ref) => {
  const id = typeof ref === 'string' && ref.startsWith('option:') ? Number(ref.slice(7)) : NaN;
  return Number.isInteger(id) ? id : null;
};

/**
 * A recap's parts name their band: « 10:00 – 11:00 · journée » reads « … · day ». `names` (the English catalogue, `translationResolver.forLang('en')`) puts the bath and its add-ons
 * in the catalogue's English when it has one, the French otherwise (rule 41, loop R2 RR2-16): a resource of the list (`id`, `name`, `termsVersionId`), a status' `resourceName`
 * (with its `resourceId`) and every `option:<id>` line or add-on. A part's own label is a band word, never a catalogue name.
 */
function localize(data, lang, names = null) {
  if (lang !== 'en' || !data || typeof data !== 'object') return data;
  const walk = (node) => {
    if (Array.isArray(node)) return node.map(walk);
    if (node === null || typeof node !== 'object') return node;
    const optionId = optionIdOf(node.articleRef);
    const isResource = Number.isInteger(node.id) && typeof node.name === 'string' && 'termsVersionId' in node;
    return Object.fromEntries(Object.entries(node).map(([key, value]) => {
      if (key === 'label' && typeof value === 'string') {
        // Rule 27 — the extra people are a service sentence, never the article's own name the catalogue would translate.
        if (node.kind === 'equipment') return [key, value === 'Personne supplémentaire' ? 'Extra person' : value];
        if (optionId !== null) return [key, names ? names.optionTitle(optionId, value) : value];
        return [key, value.replace(BAND_SUFFIX, (all, dot, band) => `${dot}${BAND_EN[band]}`)];
      }
      // Rule 41 reading — an add-on heading (`addOns[].category`, `addOnGroups[].category`) says the catalogue's English like the lodging's option groups; grouping already ran on the French text.
      if (names && key === 'category' && typeof value === 'string') return [key, names.category(value)];
      if (names && key === 'name' && isResource) return [key, names.resourceName(node.id, value)];
      if (names && key === 'resourceName' && typeof value === 'string' && Number.isInteger(node.resourceId)) return [key, names.resourceName(node.resourceId, value)];
      return [key, walk(value)];
    }));
  };
  return walk(data);
}

module.exports = {
  languageOf, messageOf, localize, longDate,
};
