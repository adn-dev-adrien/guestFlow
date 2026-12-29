/**
 * What a bath space shows the guest of an outside session (specs/guest-app/guest-app-bath-session-access.md rules 7, 9, 12). Pure: the stored configuration and the facts come in, the
 * shown list goes out. Never wifi, activities, heating, home automation, the arrival hour or the bath's own slots: the session is already booked.
 */

const MODULES = Object.freeze([
  {
    key: 'session', on: true, label: { fr: 'Ma séance', en: 'My session' }, icon: 'clock', hint: 'La carte de la séance, en haut de l’accueil. Toujours affichée.', unmet: null,
  },
  {
    key: 'gate', on: true, label: { fr: 'Portail', en: 'Gate' }, icon: 'gate', hint: 'Visible pendant la séance, dès que l’accès au portail est prêt.', unmet: 'Sans tuile tant que l’accès au portail n’est pas prêt.',
  },
  {
    key: 'shop', on: true, label: { fr: 'Boutique', en: 'Shop' }, icon: 'shop', hint: 'Les options proposées de la ressource, vendues pendant la séance.', unmet: 'Sans tuile tant qu’aucune option proposée n’est en vente.',
  },
  // specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 11 — the « Venir au domaine » card of « Ma séance » has its own switch; no tile.
  {
    key: 'comeToEstate', on: true, label: { fr: 'Venir au domaine', en: 'Getting to the estate' }, icon: 'directions', hint: 'Une carte sur l’accueil, de deux jours avant la séance jusqu’à l’arrivée. Pas de tuile.', unmet: 'Sans carte tant que le nom et la position manquent (Paramètres › Établissement).',
  },
  {
    key: 'booklet', on: true, label: { fr: 'Livret', en: 'Guide' }, icon: 'booklet', hint: 'Les pages publiées du livret de ce bain (écran Livret).', unmet: 'Sans tuile tant qu’aucune page du livret n’est publiée (écran Livret).',
  },
  // specs/guest-app/guest-app-estate-map.md rule 2.
  {
    key: 'estate', on: true, label: { fr: 'Le domaine', en: 'The estate' }, icon: 'estate', hint: 'La carte du domaine et ses fiches (Réglages › Le domaine).', unmet: 'Sans tuile tant qu’aucune fiche n’est en ligne (Réglages › Le domaine).',
  },
  {
    key: 'orders', on: true, label: { fr: 'Mes commandes', en: 'My orders' }, icon: 'orders', hint: 'Un onglet « Ma note ». Pas de tuile.', unmet: null,
  },
  {
    key: 'contacts', on: false, label: { fr: 'Urgences & contacts', en: 'Emergency & contacts' }, icon: 'contacts', hint: 'Les contacts de Paramètres › Établissement.', unmet: 'Sans tuile tant qu’aucun contact n’est saisi dans Paramètres › Établissement.',
  },
]);

const MODULE_KEYS = Object.freeze(MODULES.map((m) => m.key));

// Rule 7 — before the window: no gate; once ended: only what is still worth reading (the thank-you screen, the booklet and the estate).
const MODES_OF = Object.freeze({
  before: ['session', 'shop', 'booklet', 'estate', 'orders', 'contacts'],
  session: MODULE_KEYS,
  ended: ['session', 'booklet', 'estate'],
});

const PREREQUISITES = Object.freeze({
  gate: (facts) => Boolean(facts.gateAccess),
  shop: (facts) => Number(facts.soldItems) > 0,
  booklet: (facts) => Number(facts.bookletPages) > 0,
  contacts: (facts) => Number(facts.contactCount) > 0,
  estate: (facts) => Number(facts.onlineEstateCards) > 0,
  comeToEstate: (facts) => Boolean(facts.destination),
});

// `orders` is the tab bar's, `session` is the home's own card: neither is a tile.
const NOT_A_TILE = new Set(['orders', 'session', 'comeToEstate']);

// Never an entry of what a session shows: it is the switch of a card (`cardOn`).
const CARD_ONLY = new Set(['comeToEstate']);

const defaultModules = () => MODULES.map(({ key, on }, order) => ({ key, on, order }));

/** The stored list, whole and in order; a key it does not name takes its default; « Ma séance » is always on. */
function readModules(stored) {
  if (!Array.isArray(stored)) return defaultModules();
  const list = stored
    .filter((m) => m && MODULE_KEYS.includes(m.key))
    .sort((a, b) => Number(a.order) - Number(b.order))
    .map((m) => ({ key: m.key, on: m.key === 'session' ? true : Boolean(m.on) }));
  MODULES.forEach(({ key, on }) => { if (!list.some((m) => m.key === key)) list.push({ key, on }); });
  return list.map((m, order) => ({ ...m, order }));
}

/** specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 12 — whether the space has the « Venir au domaine » card switched on (on by default). */
const cardOn = (stored) => readModules(stored).find((m) => m.key === 'comeToEstate').on;

/** Every module that is on, whose prerequisite holds and that the phase has, in order. */
function shownModules(stored, facts, mode, lang = 'fr') {
  const allowed = MODES_OF[mode] || [];
  return readModules(stored)
    .filter(({ key, on }) => on && !CARD_ONLY.has(key) && allowed.includes(key) && (!PREREQUISITES[key] || PREREQUISITES[key](facts)))
    .map(({ key }, order) => ({ key, label: MODULES.find((m) => m.key === key).label[lang] || MODULES.find((m) => m.key === key).label.fr, order }));
}

const tilesOf = (shown) => shown.filter(({ key }) => !NOT_A_TILE.has(key));

/** PUT boundary: the closed list, each key once, `order` a permutation, « Ma séance » on. → an error message or null. */
function modulesInputError(input) {
  if (!Array.isArray(input) || input.length !== MODULE_KEYS.length) return 'La liste des modules est incomplète.';
  const keys = input.map((m) => (m && m.key));
  if (keys.some((key) => !MODULE_KEYS.includes(key)) || new Set(keys).size !== keys.length) return 'Module inconnu ou en double.';
  if (input.some((m) => typeof m.on !== 'boolean')) return 'Chaque module est activé ou non.';
  if (input.find((m) => m.key === 'session').on !== true) return 'Ma séance est toujours affichée.';
  const orders = input.map((m) => m.order).sort((a, b) => a - b);
  if (orders.some((order, index) => order !== index)) return 'L’ordre des modules est invalide.';
  return null;
}

module.exports = {
  MODULES, MODULE_KEYS, PREREQUISITES, cardOn, defaultModules, modulesInputError, readModules, shownModules, tilesOf,
};
