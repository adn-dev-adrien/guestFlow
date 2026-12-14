/**
 * Public-site label maps — French + English.
 *
 * Single source of truth for every literal the public API sends to the website, so the site can
 * keep doing what it already does: render what the server said, without owning one translation
 * table or one pluralisation rule (specs/site/site-english-version.md §3 rule 3, §4 preamble).
 *
 * Built like `devisPdfLabels.js`, deliberately: two frozen maps of identical shape, reached through
 * `labels(lang).<key>`, **failing loud** on an unknown language or an unknown key. A silent fallback
 * is the one behaviour this module must not have — it would leak French into an English page in the
 * exact place nobody looks.
 *
 * Some entries are functions: pluralisation and agreement differ between the two languages, and
 * that difference belongs here rather than in the caller.
 *
 * See specs/site/site-english-version.md §3 rules 3, 8, 10 and §4.1.
 */

// JS weekday convention (0 = Sunday), the one `utils/changeover.js` stores.
const FR_DAYS = Object.freeze(['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']);
const EN_DAYS = Object.freeze(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);

const FR = Object.freeze({
  // ── Price basis, per priceType (specs/site/public-planning-options.md) ──────────
  priceUnit: Object.freeze({
    per_person: 'par personne',
    per_person_per_night: 'par personne et par nuit',
    per_night: 'par nuit',
    per_stay: 'au séjour',
    per_participant_progressive: 'par participant',
    // specs/payments/cancellation-insurance.md §3.1 — `price` is a percentage for this type, so the unit
    // label says what the percentage applies to.
    percent_of_stay: 'du montant du séjour',
  }),

  // ── Price basis for a quote line, where the wording is the stay's, not the catalogue's ─────
  quoteUnit: Object.freeze({
    per_hour: 'par heure',
    per_stay: 'pour le séjour',
    per_night: 'par nuit',
    per_person: 'par personne',
    per_person_per_night: 'par personne et par nuit',
  }),
  quoteQuantity: Object.freeze({
    per_hour: "Nombre d'heures",
  }),

  // ── Planning-card option billed by séance (the non per-person case) ────────
  sessionUnit: 'par séance',
  sessionQuantity: 'Nombre de séances',

  // ── Portions: breakfasts and covers (specs/site/site-meal-portions.md) ──────────
  portions: Object.freeze({
    breakfast: Object.freeze({
      unit: 'petit déjeuner',
      unitPlural: 'petits déjeuners',
      priceUnitLabel: 'par petit déjeuner',
      quantityLabel: 'Nombre de petits déjeuners',
      servingUnit: 'matin',
      servingUnitPlural: 'matins',
    }),
    meal: Object.freeze({
      unit: 'couvert',
      unitPlural: 'couverts',
      priceUnitLabel: 'par couvert',
      quantityLabel: 'Nombre de couverts',
      servingUnit: 'repas',
      servingUnitPlural: 'repas',
    }),
  }),
  person: 'personne',
  personPlural: 'personnes',
  night: 'nuit',
  nightPlural: 'nuits',
  /** « Jusqu'à 32 — 4 personnes × 8 repas » */
  portionHint: (cap, personsText, servingsText) => `Jusqu'à ${cap} — ${personsText} × ${servingsText}`,
  /** « 6 petits déjeuners au maximum pour 2 personnes et 3 nuits. » */
  portionRefusal: (capText, personsText, basisText) => `${capText} au maximum pour ${personsText} et ${basisText}.`,

  // ── Allowances (specs/hourly-resource-thermal-model, nordic bath) ──────────
  /** « 1 h 30 offerte », « 2 h offertes » — the agreement follows the unit actually written. */
  offeredPerStay: (amountText, plural) => `${amountText} ${plural ? 'offertes' : 'offerte'} par séjour`,
  offeredAgreement: (plural) => (plural ? 'offertes' : 'offerte'),

  // ── Quote ─────────────────────────────────────────────────────────────────
  computedForYourDates: 'Tarif calculé pour vos dates de séjour',

  // ── Error messages, keyed by MEANING, not by HTTP code ────────────────────
  // `VALIDATION_FAILED` covers six distinct refusals; keying on the code alone could not tell an
  // invalid date range from an option that does not belong to the property.
  errors: Object.freeze({
    devisNotFound: 'Devis introuvable.',
    /** « Séjour trop court : minimum 3 nuit(s). » */
    minNights: (n) => `Séjour trop court : minimum ${n} nuit${n > 1 ? 's' : ''}.`,
    /** « Séjour trop long : maximum 7 nuits. » */
    maxNights: (n) => `Séjour trop long : maximum ${n} nuit${n > 1 ? 's' : ''}.`,
    /** « Arrivée le samedi et départ le samedi uniquement sur cette période. » — only the breached sides. */
    changeover: (arrivalDay, departureDay) => {
      const parts = [];
      if (arrivalDay != null) parts.push(`arrivée le ${FR_DAYS[arrivalDay]}`);
      if (departureDay != null) parts.push(`départ le ${FR_DAYS[departureDay]}`);
      const text = parts.join(' et ');
      return `${text.charAt(0).toUpperCase()}${text.slice(1)} uniquement sur cette période.`;
    },
    // The pricing engine phrases its own refusals, in French, for the back-office. A visitor gets
    // our sentence instead and the engine's text travels in `details`, where it belongs: it is a
    // diagnostic, not a message written for a guest.
    quoteRefused: "Cette demande ne peut pas être chiffrée.",
    propertyNotFound: 'Logement introuvable.',
    termsNotFound: 'Version introuvable.',
    alreadyConfirmed: 'Cette réservation est déjà confirmée.',
    paymentUnderReview: 'Un paiement est en cours de vérification : contacter l’établissement.',
    datesUnavailable: 'Ces dates ne sont plus disponibles.',
    overCapacity: 'Le nombre de personnes dépasse la capacité du logement.',
    stayTimesUnavailable: 'Horaires indisponibles à ces dates : modifier l’heure d’arrivée ou de départ.',
    clientInvalid: 'Coordonnées incomplètes ou invalides.',
    requestInvalid: 'Données de demande invalides.',
    bodyMalformed: 'Requête illisible.',
    notFound: 'Introuvable.',
    resourceNotFound: 'Ressource introuvable.',
    tooManyRequests: 'Trop de requêtes, réessayer plus tard.',
    tooManyBookingRequests: 'Trop de demandes envoyées, réessayer plus tard.',
    tooManyContactMessages: 'Trop de messages envoyés, réessayer plus tard.',
    tooManyPayments: 'Trop de tentatives de paiement, réessayer plus tard.',
    apiKeyInvalid: "Clé d'API manquante ou invalide.",
    apiKeyReadOnly: "Cette clé d'API est en lecture seule.",
    bodyTooLarge: 'Requête trop volumineuse.',
    bodyUnsupported: 'Format de requête non pris en charge.',
    devisInvalid: 'Données de devis invalides.',
    prepaidUnavailable: 'Ce moyen de paiement n’est pas disponible.',
    optionUnavailable: 'Option non disponible pour ce logement.',
    periodInvalid: 'Paramètres de période invalides.',
    // Rule 51 of the gift-voucher campaigns spec — a date past how far ahead the public may book.
    beyondHorizon: (dateText) => `Réservable jusqu'au ${dateText}`,
    resourceUnavailable: 'Ressource non disponible pour ce logement.',
    paymentProviderError: 'Erreur du fournisseur de paiement.',
    termsNotConfigured: 'Les conditions générales ne sont pas encore publiées.',
    // specs/site/public-request-abuse-and-grouping.md rules 3, 7 and the transition edge case.
    challengeInvalid: 'La vérification anti-robot a échoué. Merci de renvoyer la demande.',
    challengeMissing: 'Le formulaire doit être mis à jour : merci de recharger la page.',
    requestsPendingForEmail: 'Plusieurs demandes sont déjà en cours pour cette adresse. Elles seront traitées rapidement.',
    // Rule 22.
    messageTooLong: 'Message trop long : 2 000 caractères au plus.',
    // The CGV refusals of a booking request (specs/reservations/terms-acceptance-record.md rules 13, 15-16),
    // bilingual since the 2026-10-27 spec review.
    termsUnavailableForBooking: 'Les réservations en ligne sont momentanément indisponibles.',
    termsNotAccepted: 'Vous devez accepter les conditions générales de location.',
    termsOutdated: 'Les conditions générales ont été mises à jour. Merci de les relire et de les accepter à nouveau.',
  }),

  // One short sentence per refused contact field, printed by the site UNDER that field
  // (specs/site/wordpress-plugin.md rule 28): the site maps `details[].field` to its input and never
  // writes a refusal of its own.
  fieldErrors: Object.freeze({
    required: 'Champ requis.',
    nameInvalid: 'Caractères non acceptés.',
    emailInvalid: 'Adresse e-mail incomplète.',
    phoneInvalid: 'Numéro de téléphone invalide.',
    tooLong: 'Texte trop long.',
  }),

  // The contact form (specs/site/site-welcome-badges-groups-contact.md rules 24, 29, 31): one sentence per
  // refusal, keyed by the `reason` of the error, printed under the field.
  contactErrors: Object.freeze({
    firstName: 'Votre prénom, pour qu’on sache à qui l’on écrit.',
    lastName: 'Votre nom aussi, s’il vous plaît.',
    nameInvalid: 'Des lettres, des espaces, des traits d’union, des apostrophes ou des points uniquement.',
    dateInvalid: 'Cette date n’est pas valide.',
    email: 'Cette adresse ne semble pas complète : vérifiez-la, c’est là que part notre réponse.',
    phone: 'Ce numéro ne ressemble pas à un téléphone : laissez-le vide si vous préférez.',
    arrivalPast: 'Cette date est déjà passée.',
    departureBeforeArrival: 'Le départ doit suivre l’arrivée.',
    guests: 'Entre 1 et 99 personnes.',
    message: 'Un petit mot, même court, et c’est parti.',
    subject: 'Choisissez l’objet de votre message.',
    tooLong: 'Texte trop long.',
  }),
  contactTooManyForEmail: 'Plusieurs messages sont déjà arrivés de cette adresse. Nous vous répondons rapidement.',
  contactUnavailable: 'Le message n’a pas pu partir. Réessayer plus tard ou écrire directement à l’établissement.',
});

const EN = Object.freeze({
  priceUnit: Object.freeze({
    per_person: 'per person',
    per_person_per_night: 'per person per night',
    per_night: 'per night',
    per_stay: 'per stay',
    per_participant_progressive: 'per participant',
    percent_of_stay: 'of the stay total',
  }),

  quoteUnit: Object.freeze({
    per_hour: 'per hour',
    per_stay: 'for the stay',
    per_night: 'per night',
    per_person: 'per person',
    per_person_per_night: 'per person per night',
  }),
  quoteQuantity: Object.freeze({
    per_hour: 'Number of hours',
  }),

  sessionUnit: 'per session',
  sessionQuantity: 'Number of sessions',

  portions: Object.freeze({
    breakfast: Object.freeze({
      unit: 'breakfast',
      unitPlural: 'breakfasts',
      priceUnitLabel: 'per breakfast',
      quantityLabel: 'Number of breakfasts',
      servingUnit: 'morning',
      servingUnitPlural: 'mornings',
    }),
    meal: Object.freeze({
      unit: 'cover',
      unitPlural: 'covers',
      priceUnitLabel: 'per cover',
      quantityLabel: 'Number of covers',
      servingUnit: 'meal',
      servingUnitPlural: 'meals',
    }),
  }),
  person: 'guest',
  personPlural: 'guests',
  night: 'night',
  nightPlural: 'nights',
  portionHint: (cap, personsText, servingsText) => `Up to ${cap} — ${personsText} × ${servingsText}`,
  portionRefusal: (capText, personsText, basisText) => `${capText} at most for ${personsText} and ${basisText}.`,

  // English has no agreement to make; both branches are the same word on purpose, so the caller
  // never has to know which language it is in.
  offeredPerStay: (amountText) => `${amountText} included per stay`,
  offeredAgreement: () => 'included',

  computedForYourDates: 'Price calculated for your dates',

  errors: Object.freeze({
    devisNotFound: 'Quote not found.',
    minNights: (n) => `Stay too short: ${n} night${n > 1 ? 's' : ''} minimum.`,
    maxNights: (n) => `Stay too long: ${n} night${n > 1 ? 's' : ''} maximum.`,
    changeover: (arrivalDay, departureDay) => {
      const parts = [];
      if (arrivalDay != null) parts.push(`check-in on ${EN_DAYS[arrivalDay]}`);
      if (departureDay != null) parts.push(`check-out on ${EN_DAYS[departureDay]}`);
      const text = parts.join(' and ');
      return `${text.charAt(0).toUpperCase()}${text.slice(1)} only for these dates.`;
    },
    quoteRefused: 'This request cannot be priced.',
    propertyNotFound: 'Property not found.',
    termsNotFound: 'Version not found.',
    alreadyConfirmed: 'This booking is already confirmed.',
    paymentUnderReview: 'A payment is being checked: please contact the property.',
    datesUnavailable: 'These dates are no longer available.',
    overCapacity: 'The number of guests exceeds the property capacity.',
    stayTimesUnavailable: 'These times are not available on these dates: change the check-in or check-out time.',
    clientInvalid: 'Contact details incomplete or invalid.',
    requestInvalid: 'Invalid request data.',
    bodyMalformed: 'Unreadable request.',
    notFound: 'Not found.',
    resourceNotFound: 'Resource not found.',
    tooManyRequests: 'Too many requests, try again later.',
    tooManyBookingRequests: 'Too many requests sent, try again later.',
    tooManyContactMessages: 'Too many messages sent, try again later.',
    tooManyPayments: 'Too many payment attempts, try again later.',
    apiKeyInvalid: 'Missing or invalid API key.',
    apiKeyReadOnly: 'This API key is read-only.',
    bodyTooLarge: 'Request too large.',
    bodyUnsupported: 'Request format not supported.',
    devisInvalid: 'Invalid quote data.',
    prepaidUnavailable: 'This means of payment is unavailable.',
    optionUnavailable: 'This option is not available for this property.',
    periodInvalid: 'Invalid period parameters.',
    beyondHorizon: (dateText) => `Bookable until ${dateText}`,
    resourceUnavailable: 'This resource is not available for this property.',
    paymentProviderError: 'Payment provider error.',
    termsNotConfigured: 'The terms and conditions have not been published yet.',
    challengeInvalid: 'The anti-robot check failed. Please send the request again.',
    challengeMissing: 'The form needs updating: please reload the page.',
    requestsPendingForEmail: 'Several requests are already in progress for this address. They will be handled shortly.',
    messageTooLong: 'Message too long: 2,000 characters at most.',
    termsUnavailableForBooking: 'Online booking is temporarily unavailable.',
    termsNotAccepted: 'You must accept the terms and conditions of rental.',
    termsOutdated: 'The terms and conditions have been updated. Please read and accept them again.',
  }),

  fieldErrors: Object.freeze({
    required: 'Required.',
    nameInvalid: 'Characters not accepted.',
    emailInvalid: 'Incomplete email address.',
    phoneInvalid: 'Invalid phone number.',
    tooLong: 'Text too long.',
  }),

  contactErrors: Object.freeze({
    firstName: 'Your first name, so we know who is writing.',
    lastName: 'Your last name too, please.',
    nameInvalid: 'Letters, spaces, hyphens, apostrophes or dots only.',
    dateInvalid: 'This date is not valid.',
    email: 'This address looks incomplete: please check it, our reply goes there.',
    phone: 'This does not look like a phone number: leave it empty if you prefer.',
    arrivalPast: 'This date has already passed.',
    departureBeforeArrival: 'The departure must come after the arrival.',
    guests: 'Between 1 and 99 people.',
    message: 'A few words, even short ones, and off it goes.',
    subject: 'Choose what your message is about.',
    tooLong: 'Text too long.',
  }),
  contactTooManyForEmail: 'Several messages have already arrived from this address. We will reply quickly.',
  contactUnavailable: 'The message could not be sent. Try again later or write to the establishment directly.',
});

const MAPS = { fr: FR, en: EN };

/**
 * Normalise a language token coming off the wire.
 *
 * Deliberately more permissive than `emailTemplateLanguage.normaliseLang`, which only recognises an
 * exact `en`: a browser or a WordPress locale says `en_GB`, `en-GB` or `EN`, and a visitor must
 * never lose a booking funnel over a language token (spec rule 1). Anything unrecognised — and
 * anything absent — is French.
 */
function normalisePublicLang(value) {
  const raw = (typeof value === 'string' ? value : '').trim().toLowerCase().replace('_', '-');
  if (!raw) return 'fr';
  const base = raw.split('-')[0];
  return base === 'en' ? 'en' : 'fr';
}

/**
 * Whether the caller stated a language at all.
 *
 * Rule 12 hangs on this: a request that explicitly says `fr` may overwrite a stored preference, a
 * request that says nothing may not — and `normalisePublicLang` cannot tell those apart, because it
 * answers `fr` to both.
 */
function statesLang(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function labels(language) {
  const map = MAPS[String(language || '').toLowerCase()];
  if (!map) {
    throw new Error(`publicLabels: unknown language "${language}" (supported: ${Object.keys(MAPS).join(', ')})`);
  }
  return map;
}

/**
 * An error message by meaning. Throws on an unknown key rather than returning the key — a code path
 * that shows `errors.optionUnavailable` to a visitor is a bug that must be caught in tests.
 */
function errorMessage(language, key, ...args) {
  const entry = labels(language).errors[key];
  if (!entry) {
    throw new Error(`publicLabels: unknown error key "${key}"`);
  }
  // Some refusals are parameterised — « minimum 3 nuits » — and the pluralisation differs between
  // the two languages, so the sentence is built here rather than by the caller.
  return typeof entry === 'function' ? entry(...args) : entry;
}

function supportedLanguages() {
  return Object.keys(MAPS);
}

module.exports = {
  labels,
  errorMessage,
  normalisePublicLang,
  statesLang,
  supportedLanguages,
  FR,
  EN,
};
