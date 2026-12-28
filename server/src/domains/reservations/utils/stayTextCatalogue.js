/**
 * Stay texts — the sentences of the guest email sequence, as data (specs/plugins/plugins-phase-p-productisation.md
 * §3.A rules 1–6).
 *
 * The code decides WHETHER a text appears and fills its tokens; the wording is the operator's, stored
 * in `stay_texts`, and falls back to the neutral default below. A text may use its tokens as
 * `{{token}}` and its flags — or any of its tokens, read as a flag — as `{{#if flag}}…{{else}}…{{/if}}`,
 * the email renderer's grammar. An empty text means « no paragraph ».
 *
 * Every price-bearing text also gets the flag `hasPrice` (the amount is above zero), so a neutral
 * default never shows « (0 €) ».
 */

const { renderTemplate } = require('../../../shared/emailTemplateRenderer');

const MAILS = Object.freeze({ CONFIRMATION: 'Confirmation', J7: 'J-7', J2: 'J-2', J1: 'J+1', SEASON: 'Novembre' });

/* eslint-disable max-len */
const CATALOGUE = Object.freeze([
  { key: 'beds.made', email: MAILS.J7, label: 'Lits préparés', tokens: ['bedConfig'], flags: [],
    fr: 'Nous préparerons les lits ainsi : {{bedConfig}}.',
    en: 'We will make up the beds as follows: {{bedConfig}}.' },
  { key: 'beds.linenNotIncluded', email: MAILS.J7, label: 'Lits à faire soi-même', tokens: ['bedConfig', 'price'], flags: ['linenOffered', 'hasPrice'],
    fr: 'Les lits seront installés ainsi : {{bedConfig}}. Le linge de lit n\'est pas compris : pensez à prendre draps et taies d\'oreiller{{#if linenOffered}}, ou demandez-nous de les préparer{{/if}}.',
    en: 'The beds will be set up as follows: {{bedConfig}}. Bed linen is not included: remember to bring sheets and pillowcases{{#if linenOffered}}, or ask us to prepare them{{/if}}.' },
  { key: 'baby.booked', email: MAILS.J7, label: 'Lit bébé réservé', tokens: [], flags: [],
    fr: 'Le lit bébé sera installé avant votre arrivée.',
    en: 'The baby cot will be set up before you arrive.' },
  { key: 'baby.offer', email: MAILS.J7, label: 'Lit bébé à proposer', tokens: ['price'], flags: ['hasPrice'],
    fr: 'Un lit bébé peut être installé sur demande{{#if hasPrice}} ({{price}} pour le séjour){{/if}}.',
    en: 'A baby cot can be set up on request{{#if hasPrice}} ({{price}} for the stay){{/if}}.' },
  // specs/emails/pre-arrival-app-entries.md rules 2-4, 6, 8 — what the guest enters in the stay app before the arrival.
  { key: 'beds.planToFill', email: MAILS.J7, label: 'Couchages à répartir dans l\'application', tokens: ['date', 'stayAppUrl'], flags: [],
    fr: 'Qui dort où ? Répartissez vos voyageurs dans les chambres depuis votre application de séjour, avant le {{date}} au soir : nous ferons les lits d\'après votre répartition. {{stayAppUrl}}',
    en: 'Who sleeps where? Place your party in the bedrooms from your stay app by the evening of {{date}}: we will make up the beds from your plan. {{stayAppUrl}}' },
  { key: 'beds.planDone', email: MAILS.J7, label: 'Couchages déjà répartis', tokens: ['bedConfig', 'date'], flags: [],
    fr: 'Nous préparerons les lits d\'après votre répartition : {{bedConfig}}. Vous pouvez encore la modifier dans l\'application jusqu\'au {{date}} au soir.',
    en: 'We will make up the beds from your plan: {{bedConfig}}. You can still change it in the app until the evening of {{date}}.' },
  { key: 'beds.planAnnounce', email: MAILS.CONFIRMATION, label: 'Couchages à indiquer dans l\'application', tokens: ['date'], flags: [],
    fr: 'Les couchages (qui dort où) sont à indiquer dans l\'application séjour, au plus tard le {{date}}.',
    en: 'The sleeping arrangements (who sleeps where) are to be entered in the stay app, by {{date}} at the latest.' },
  { key: 'beds.planGeneric', email: MAILS.J7, label: 'Couchages à répartir (message Airbnb)', tokens: [], flags: [],
    fr: 'Qui dort où ? Répartissez vos voyageurs dans les chambres depuis votre application de séjour, au plus tard trois jours avant votre arrivée : nous ferons les lits d\'après votre répartition.',
    en: 'Who sleeps where? Place your party in the bedrooms from your stay app, three days before your arrival at the latest: we will make up the beds from your plan.' },
  { key: 'baby.offerInApp', email: MAILS.J7, label: 'Lit bébé à réserver dans l\'application', tokens: ['price'], flags: ['hasPrice'],
    fr: 'Pour le plus petit, un lit bébé avec son linge se réserve dans votre application de séjour{{#if hasPrice}} ({{price}} pour le séjour){{/if}} : de quoi laisser le lit parapluie à la maison.',
    en: 'For the little one, a baby cot with its linen can be booked in your stay app{{#if hasPrice}} ({{price}} for the stay){{/if}}: you can leave the travel cot at home.' },
  { key: 'bag.items', email: MAILS.J7, label: 'À emporter', tokens: [], flags: ['stayOverlapsPool'],
    fr: '- Des chaussures confortables pour les balades{{#if stayOverlapsPool}}\n- Maillots de bain et serviettes pour la piscine{{/if}}',
    en: '- Comfortable shoes for walks{{#if stayOverlapsPool}}\n- Swimsuits and towels for the pool{{/if}}' },
  { key: 'bag.towels', email: MAILS.J7, label: 'Serviettes à emporter', tokens: [], flags: [],
    fr: '- Vos serviettes de toilette',
    en: '- Your bath towels' },
  { key: 'bag.towelsOffer', email: MAILS.J7, label: 'Serviettes à proposer', tokens: ['price'], flags: ['hasPrice'],
    fr: '- Vos serviettes de toilette, ou demandez-nous de les préparer{{#if hasPrice}} ({{price}} par personne){{/if}}.',
    en: '- Your bath towels, or ask us to prepare them{{#if hasPrice}} ({{price}} per person){{/if}}.' },
  { key: 'travelLight', email: MAILS.J7, label: 'Parking éloigné — conseil bagages', tokens: ['distance', 'propertyFrom', 'propertyName'], flags: [], overridable: true,
    fr: 'Le parking se trouve à {{distance}} mètres {{propertyFrom}} : prévoyez des bagages faciles à porter.',
    en: 'The car park is {{distance}} metres from {{propertyName}}: pack bags that are easy to carry.' },
  { key: 'offers.localIntro', email: MAILS.J7, label: 'Produits locaux — introduction', tokens: ['list'], flags: [],
    fr: 'Pour alléger les courses, nous pouvons vous proposer {{list}}.',
    en: 'To lighten your shopping, we can offer {{list}}.' },
  { key: 'offers.extrasIntro', email: MAILS.J7, label: 'À prévoir — introduction', tokens: ['list'], flags: [],
    fr: 'Pour alléger les courses, nous pouvons prévoir {{list}}.',
    en: 'To lighten your shopping, we can arrange {{list}}.' },
  { key: 'offers.extrasAfterLocal', email: MAILS.J7, label: 'À prévoir — après les produits locaux', tokens: ['list'], flags: [],
    fr: 'Nous pouvons aussi prévoir {{list}}.',
    en: 'We can also arrange {{list}}.' },
  { key: 'offers.deadline', email: MAILS.J7, label: 'Date limite des demandes', tokens: ['date'], flags: [],
    fr: 'Il suffit de nous le dire d\'ici le {{date}}.',
    en: 'Just let us know by {{date}}.' },
  { key: 'parkingLine', email: MAILS.J2, label: 'Parking éloigné — accès', tokens: ['distance', 'propertyFrom', 'propertyName'], flags: [], overridable: true,
    fr: '- Garez-vous au parking, à {{distance}} mètres {{propertyFrom}}.',
    en: '- Park in the car park, {{distance}} metres from {{propertyName}}.' },
  { key: 'house', email: MAILS.J2, label: 'Dans le logement', tokens: [], flags: [], overridable: true,
    fr: '',
    en: '' },
  { key: 'cleaning.included', email: MAILS.J2, label: 'Ménage compris', tokens: [], flags: [],
    fr: 'Le ménage de fin de séjour est compris.',
    en: 'End-of-stay cleaning is included.' },
  { key: 'cleaning.booked', email: MAILS.J2, label: 'Ménage réservé', tokens: [], flags: [],
    fr: 'Vous avez choisi l\'option ménage : nous nous occupons du reste.',
    en: 'You chose the cleaning option: we take care of the rest.' },
  { key: 'cleaning.notBooked', email: MAILS.J2, label: 'Ménage non réservé', tokens: [], flags: [],
    fr: 'Le ménage de fin de séjour n\'est pas compris : merci de rendre le logement comme vous l\'avez trouvé.',
    en: 'End-of-stay cleaning is not included: please leave the accommodation as you found it.' },
  { key: 'complement.atArrival', email: MAILS.J2, label: 'Complément à l\'arrivée', tokens: ['amount'], flags: [],
    fr: 'Un complément de {{amount}} reste à régler sur place à votre arrivée.',
    en: 'A balance of {{amount}} remains to be paid on site when you arrive.' },
  { key: 'complement.atDeparture', email: MAILS.J2, label: 'Complément au départ', tokens: ['amount'], flags: [],
    fr: 'Un complément de {{amount}} reste à régler sur place à votre départ.',
    en: 'A balance of {{amount}} remains to be paid on site when you leave.' },
  { key: 'booked.babyBed', email: MAILS.J2, label: 'Confirmation — lit bébé', tokens: [], flags: [],
    fr: 'Le lit bébé sera installé avant votre arrivée.',
    en: 'The baby cot will be set up before you arrive.' },
  { key: 'booked.towels', email: MAILS.J2, label: 'Confirmation — serviettes', tokens: [], flags: [],
    fr: 'Vos serviettes de toilette seront prêtes.',
    en: 'Your bath towels will be ready.' },
  { key: 'booked.bathrobes', email: MAILS.J2, label: 'Confirmation — peignoirs', tokens: [], flags: [],
    fr: 'Les peignoirs seront prêts à l’arrivée.',
    en: 'Your bathrobes will be ready on arrival.' },
  { key: 'review.direct', email: MAILS.J1, label: 'Avis — réservation directe', tokens: ['link'], flags: [],
    fr: 'Si vous en avez envie, quelques mots sur notre page Google nous aideraient beaucoup : {{link}}.',
    en: 'If you feel like it, a few words on our Google page would help us a lot: {{link}}.' },
  { key: 'review.platform', email: MAILS.J1, label: 'Avis — plateforme', tokens: ['platform', 'link'], flags: ['hasGoogleReview'],
    fr: 'Si ce n\'est pas déjà fait, quelques mots sur {{platform}} nous aideraient beaucoup.{{#if hasGoogleReview}} Votre avis est aussi le bienvenu sur notre page Google : {{link}}{{/if}}',
    en: 'If you have not done so already, a few words on {{platform}} would help us a lot.{{#if hasGoogleReview}} Your review is also welcome on our Google page: {{link}}{{/if}}' },
  { key: 'instagram', email: MAILS.J1, label: 'Réseaux sociaux', tokens: ['link'], flags: [],
    fr: 'Pour suivre nos nouvelles : {{link}}',
    en: 'To follow our news: {{link}}' },
  { key: 'quietSinceDeparture', email: MAILS.J1, label: 'Ouverture du mail', tokens: ['PropertyWith', 'propertyWith', 'propertyName'], flags: [],
    fr: 'Nous espérons que votre séjour {{propertyWith}} vous a plu.',
    en: 'We hope you enjoyed your stay at {{propertyName}}.' },
  { key: 'gift.list', email: MAILS.SEASON, label: 'Bons cadeaux — offre', tokens: ['list'], flags: [],
    fr: 'une ou plusieurs nuits {{list}}',
    en: 'one or more nights {{list}}' },
  { key: 'gift.offer', email: MAILS.SEASON, label: 'Bons cadeaux — par logement', tokens: ['propertyWith', 'propertyName', 'price'], flags: ['hasPrice'],
    fr: '{{propertyWith}}, à partir de {{price}} la nuit',
    en: 'at {{propertyName}}, from {{price}} a night' },
  { key: 'gift.fallback', email: MAILS.SEASON, label: 'Bons cadeaux — sans prix', tokens: [], flags: [],
    fr: 'une ou plusieurs nuits chez nous',
    en: 'one or more nights with us' },
  // specs/emails/guest-email-texts-made-simple.md rule 3 — the J-2's arrival paragraphs, composed from the
  // property's arrival facts; each is omitted while its facts are empty.
  { key: 'addressParagraph', email: MAILS.J2, label: 'Arrivée — adresse', tokens: ['address', 'mapUrl'], flags: [],
    fr: '- Adresse : {{address}}{{#if mapUrl}}\n  Itinéraire : {{mapUrl}}{{/if}}',
    en: '- Address: {{address}}{{#if mapUrl}}\n  Directions: {{mapUrl}}{{/if}}' },
  { key: 'accessParagraph', email: MAILS.J2, label: 'Arrivée — accès', tokens: ['access', 'code'], flags: [],
    fr: '{{#if access}}- {{access}}\n{{/if}}{{#if code}}- Code de la boîte à clés : {{code}}{{/if}}',
    en: '{{#if access}}- {{access}}\n{{/if}}{{#if code}}- Key box code: {{code}}{{/if}}' },
  // specs/guest-app/guest-app-arrival-time.md rules 27-28 — how the guests tell their arrival hour: through the app when their stay has a link of it, else by replying.
  { key: 'arrivalTimeParagraph', email: MAILS.J2, label: 'Arrivée — heure, par réponse', tokens: [], flags: [],
    fr: '- Pouvez-vous nous dire vers quelle heure vous pensez arriver ? Un simple mot en réponse à ce mail suffit.',
    en: '- Could you tell us roughly when you expect to arrive? A simple reply to this email is enough.' },
  // specs/guest-app/guest-app-early-late-booking.md rule 23 — the confirmation says the hours can be changed in the app (no link: the J-7 mail gives it).
  { key: 'stayHoursParagraph', email: MAILS.CONFIRMATION, label: 'Horaires modifiables dans l\'application', tokens: [], flags: [],
    fr: 'Vos horaires d\'arrivée et de départ pourront être modifiés dans l\'application séjour.',
    en: 'Your arrival and departure times can be changed in the stay app.' },
  { key: 'arrivalTimeAppParagraph', email: MAILS.J2, label: 'Arrivée — heure, dans l\'application', tokens: ['stayAppUrl'], flags: [],
    fr: '- Indiquez-nous votre heure d\'arrivée dans l\'application : {{stayAppUrl}}',
    en: '- Please tell us your arrival time in the app: {{stayAppUrl}}' },
  // specs/guest-app/guest-app-come-to-estate.md rules 14-15 — the route, opened from the stay's app; the link ends the line so mail clients link it whole.
  { key: 'routeAppParagraph', email: MAILS.J2, label: 'Arrivée — itinéraire, dans l\'application', tokens: ['stayAppRouteUrl'], flags: [],
    fr: '- Pour venir, l\'itinéraire GPS s\'ouvre aussi depuis l\'application de votre séjour : {{stayAppRouteUrl}}',
    en: '- To find your way, the GPS route also opens from your stay\'s app: {{stayAppRouteUrl}}' },
]);
/* eslint-enable max-len */

const BY_KEY = new Map(CATALOGUE.map((entry) => [entry.key, entry]));

/** Tokens and flags of a mention (rule 7): its proposal quotes a price, its confirmation nothing. */
const MENTION_OFFER = Object.freeze({ tokens: ['price'], flags: ['hasPrice'] });
const MENTION_BOOKED = Object.freeze({ tokens: [], flags: [] });
/** A resource's sentence once booked (rule 11). */
const RESOURCE_BOOKED = Object.freeze({ tokens: ['slots'], flags: [] });

function entryOf(key) {
  return BY_KEY.get(key) || null;
}

/**
 * The wording to use for one key and language. `texts` is `{ global: { [key]: { fr, en } },
 * property: { [key]: { fr, en } } }`: a property override wins when filled (rule 3), then the global
 * text when stored (NULL means « never edited »), then the catalogue default.
 */
function wordingOf(key, lang, texts) {
  const entry = entryOf(key);
  if (!entry) return '';
  const side = lang === 'en' ? 'en' : 'fr';
  const own = texts && texts.property && texts.property[key];
  if (entry.overridable && own && own[side] != null && String(own[side]).trim() !== '') return String(own[side]);
  const global = texts && texts.global && texts.global[key];
  if (global && global[side] != null) return String(global[side]);
  return entry[side];
}

/** Renders a stay-text template: tokens as variables, flags plus each token read as a flag. */
function renderText(text, tokens = {}, flags = {}) {
  if (!text) return '';
  const tokenFlags = Object.fromEntries(Object.entries(tokens).map(([k, v]) => [k, Boolean(v)]));
  return renderTemplate({ subject: '', body: text }, { vars: tokens, flags: { ...tokenFlags, ...flags } }).body;
}

function renderStayText(key, lang, tokens, flags, texts) {
  return renderText(wordingOf(key, lang, texts), tokens, flags);
}

module.exports = {
  CATALOGUE,
  MAILS,
  MENTION_OFFER,
  MENTION_BOOKED,
  RESOURCE_BOOKED,
  entryOf,
  wordingOf,
  renderText,
  renderStayText,
};
