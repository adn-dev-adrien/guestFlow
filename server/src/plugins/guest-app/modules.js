/**
 * What a lodging shows its guests (specs/guest-app/guest-app.md rules 10, 11bis). Pure: the stored configuration
 * and the facts come in, the shown list goes out.
 */

// Rule 10's default tiles, in order. `orders` is on for the tab of rule 51 and `contacts` stays off until
// the operator turns the shortcut on.
const MODULES = Object.freeze([
  {
    key: 'gate', on: true, label: { fr: 'Portail', en: 'Gate' }, icon: 'gate', hint: 'Visible pendant le séjour, dès que l’accès au portail est prêt.', unmet: 'Sans tuile tant que l’accès au portail n’est pas prêt.',
  },
  {
    key: 'wifi', on: true, label: { fr: 'Wifi', en: 'Wifi' }, icon: 'wifi', hint: 'Le réseau et le mot de passe des Infos du logement.', unmet: 'Sans tuile tant qu’aucun wifi n’est renseigné dans les Infos du logement.',
  },
  {
    key: 'shop', on: true, label: { fr: 'Boutique', en: 'Shop' }, icon: 'shop', hint: 'Les articles vendus dans ce logement (écran Boutique).', unmet: 'Sans tuile tant qu’aucun article n’est en vente.',
  },
  {
    key: 'bath', on: true, label: { fr: 'Bain nordique', en: 'Nordic bath' }, icon: 'bath', hint: 'Un raccourci vers les créneaux, qui suivent le planning des ressources.', unmet: 'Sans tuile tant qu’aucune ressource à l’heure n’est en vente.',
  },
  // Rule 15 — the tile reads « Activités » (Adrien, 2026-11-06); the key stays `soliomap`.
  {
    key: 'soliomap', on: true, label: { fr: 'Activités', en: 'Activities' }, icon: 'soliomap', hint: 'Soliomap, dans l’app ou dans un nouvel onglet (Réglages › Application).', unmet: 'Sans tuile tant que l’adresse de Soliomap manque (Réglages › Application).',
  },
  // specs/guest-app/guest-app-local-amenities.md rule 1 — the shops, services and waste points around the estate, on a map.
  {
    key: 'places', on: true, label: { fr: 'Pratique', en: 'Essentials' }, icon: 'places', hint: 'La carte des commerces, services et points de déchets autour du domaine, saisie dans Réglages › Pratique. Visible dès qu’un lieu est publié.', unmet: 'Sans tuile tant qu’aucun lieu n’est publié (Réglages › Pratique).',
  },
  // specs/guest-app/guest-app-estate-map.md rule 1 — the satellite map of the estate and its cards.
  {
    key: 'estate', on: true, label: { fr: 'Le domaine', en: 'The estate' }, icon: 'estate', hint: 'La carte du domaine et ses fiches (Réglages › Le domaine). Visible dès qu’une fiche est en ligne.', unmet: 'Sans tuile tant qu’aucune fiche n’est en ligne (Réglages › Le domaine).',
  },
  // specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 11 — the home's « Venir au domaine » card has its own switch, whatever « Pratique » does; no tile.
  {
    key: 'comeToEstate', on: true, label: { fr: 'Venir au domaine', en: 'Getting to the estate' }, icon: 'directions', hint: 'Une carte sur l’accueil, de deux jours avant l’arrivée jusqu’à l’arrivée. Pas de tuile.', unmet: 'Sans carte tant que le nom et la position manquent (Paramètres › Établissement).',
  },
  {
    key: 'booklet', on: true, label: { fr: 'Livret', en: 'Guide' }, icon: 'booklet', hint: 'Les pages publiées du livret de ce logement.', unmet: null,
  },
  {
    key: 'orders', on: true, label: { fr: 'Mes commandes', en: 'My orders' }, icon: 'orders', hint: 'Un onglet « Ma note » et, sur l’accueil, les commandes en cours. Pas de tuile.', unmet: null,
  },
  {
    key: 'contacts', on: false, label: { fr: 'Urgences & contacts', en: 'Emergency & contacts' }, icon: 'contacts', hint: 'Les contacts de Paramètres › Établissement.', unmet: 'Sans tuile tant qu’aucun contact n’est saisi dans Paramètres › Établissement.',
  },
  // specs/guest-app/guest-app-home-automation.md rule 17 — off until the operator configures it in Studio.
  {
    key: 'home', on: false, label: { fr: 'Domotique', en: 'Smart home' }, icon: 'smartHome', hint: 'Les mesures et lumières de l’écran Domotique, pendant le séjour, tant que Sowel envoie ses mesures.', unmet: 'Sans tuile tant que Sowel n’envoie rien ou qu’aucun bloc n’est réglé (écran Domotique).',
  },
  // specs/guest-app/guest-app-ev-charging.md rule 3 — off until the operator turns it on for the lodging; the tile shows the price while no charge is billed to the stay.
  {
    key: 'evCharging', on: false, label: { fr: 'Recharge', en: 'EV charging' }, icon: 'evCharging', hint: 'Le prix du kWh et, pendant une recharge, les kWh et le montant du séjour en direct.', unmet: 'Sans tuile tant que la prise et le prix ne sont pas réglés (Établissement › Recharge VE).',
  },
]);

const MODULE_KEYS = Object.freeze(MODULES.map((m) => m.key));

// `orders` is reached from the tab bar and the home's « Commandes en cours » row: rule 10's six tiles do
// not hold it.
const NOT_A_TILE = new Set(['orders', 'comeToEstate']);

// `comeToEstate` is a switch of the card the session carries (`cardOn`), never an entry of what a session shows: the payloads' `modules` do not list it.
const CARD_ONLY = new Set(['comeToEstate']);

// Rule 5 and rule 6: a visitor has no gate, no shop and no order. Rule 65 (2026-11-10): a pre-arrival guest uses the
// shop, the bath and « Mes commandes » like a stay, from the booking; the gate stays the stay's.
const MODES_OF = Object.freeze({
  gate: ['stay'],
  shop: ['stay', 'preArrival'],
  bath: ['stay', 'preArrival'],
  orders: ['stay', 'preArrival'],
  home: ['stay'],
  evCharging: ['stay'],
});

// `gate`: the plugin is live; the window is the mode's — a stay session lives exactly in the gate window
// (rule 2), and before the key exists the tile reads « Accès en préparation » (rule 13).
const PREREQUISITES = Object.freeze({
  gate: (facts) => Boolean(facts.gateAccess),
  wifi: (facts) => Boolean(facts.wifiConfigured),
  shop: (facts) => Number(facts.soldItems) > 0,
  bath: (facts) => Number(facts.soldHourlyResources) > 0,
  soliomap: (facts) => Boolean(facts.soliomapUrl),
  places: (facts) => Number(facts.publishedPlaces) > 0,
  estate: (facts) => Number(facts.onlineEstateCards) > 0,
  contacts: (facts) => Number(facts.contactCount) > 0,
  comeToEstate: (facts) => Boolean(facts.destination),
  home: (facts) => Boolean(facts.homeReady),
  evCharging: (facts) => Boolean(facts.evReady),
});

const defaultModules = () => MODULES.map(({ key, on }, order) => ({ key, on, order }));

/**
 * The stored list, whole and in order. A key the stored list does not name (a module added by a later version) takes its
 * default state and sits right after the nearest key before it in `MODULES` that the list holds (first when none does) —
 * `places` lands after `soliomap` (specs/guest-app/guest-app-local-amenities.md rule 1); a key it names that no longer
 * exists is dropped.
 */
function readModules(stored) {
  if (!Array.isArray(stored)) return defaultModules();
  const list = stored
    .filter((m) => m && MODULE_KEYS.includes(m.key))
    .sort((a, b) => Number(a.order) - Number(b.order))
    .map((m) => ({ key: m.key, on: Boolean(m.on) }));
  MODULES.forEach(({ key, on }, index) => {
    if (list.some((m) => m.key === key)) return;
    let at = 0;
    for (let before = index - 1; before >= 0; before -= 1) {
      const found = list.findIndex((m) => m.key === MODULES[before].key);
      if (found >= 0) { at = found + 1; break; }
    }
    list.splice(at, 0, { key, on });
  });
  return list.map((m, order) => ({ ...m, order }));
}

/** specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 12 — whether the lodging has the « Venir au domaine » card switched on (on by default). */
/** Whether the lodging keeps its « Portail » tile switched on (the reminder mails only promise the gate then). */
const gateOn = (stored) => readModules(stored).find((m) => m.key === 'gate').on;
const cardOn = (stored) => readModules(stored).find((m) => m.key === 'comeToEstate').on;

// Rule 11bis — a shortcut into another module's pages exists only while that module is shown: the bath's
// slots, quote and orders are the shop's.
const SHORTCUT_OF = Object.freeze({ bath: 'shop' });

const { TIMED_KEYS } = require('./tileOpenings');

/**
 * specs/guest-app/guest-app-feedback-4-14.md rules 6, 9a — every module the lodging has on and whose prerequisite holds, in order,
 * `open` or `locked` for this session. `openings`: `{ now, at: { gate, home } }` (the instants of `tileOpenings`), or null.
 *
 * A module that owns an opening instant (`TIMED_KEYS`) is `locked` in a pre-arrival session until it, and `open` from it even
 * where its mode list leaves the pre-arrival out (Domotique); in a stay session only Domotique waits for its instant (the gate
 * keeps rule 13's own « Accès en préparation »). Every other module follows `MODES_OF` as before.
 */
function classifiedModules(stored, facts, mode, openings = null) {
  return readModules(stored).flatMap(({ key, on }) => {
    if (CARD_ONLY.has(key) || !on || (PREREQUISITES[key] && !PREREQUISITES[key](facts))) return [];
    const at = openings && TIMED_KEYS.includes(key) ? openings.at[key] : null;
    if (at && (mode === 'preArrival' || (mode === 'stay' && key === 'home'))) {
      if (openings.now >= at) return key === 'gate' ? [] : [{ key, state: 'open', opensAt: at }];
      return [{ key, state: 'locked', opensAt: at }];
    }
    if (MODES_OF[key] && !MODES_OF[key].includes(mode)) return [];
    return [{ key, state: 'open', ...(at ? { opensAt: at } : {}) }];
  });
}

const withLabel = (entry, order, lang) => {
  const { label } = MODULES.find((m) => m.key === entry.key);
  return { ...entry, label: label[lang] || label.fr, order };
};

/** Rule 11bis — on for the lodging, its prerequisite holds and the session's mode has it (and, rule 9a, its own opening instant is reached). */
function shownModules(stored, facts, mode, lang = 'fr', openings = null) {
  const open = classifiedModules(stored, facts, mode, openings).filter((m) => m.state === 'open');
  const keys = new Set(open.map((m) => m.key));
  return open
    .filter(({ key }) => !SHORTCUT_OF[key] || keys.has(SHORTCUT_OF[key]))
    .map((entry, order) => {
      const { opensAt: _opensAt, state: _state, ...rest } = withLabel(entry, order, lang);
      return rest;
    });
}

/**
 * Rules 6, 9 — the home's tiles: the open ones as `shownModules` gives them, plus the locked ones in their place, each timed tile
 * carrying its `opensAt` (a `Date`) and the locked ones `locked: true`. The order is the lodging's.
 */
function tileEntries(stored, facts, mode, lang = 'fr', openings = null) {
  const all = classifiedModules(stored, facts, mode, openings);
  const open = new Set(all.filter((m) => m.state === 'open').map((m) => m.key));
  return all
    .filter(({ key }) => !NOT_A_TILE.has(key) && (!SHORTCUT_OF[key] || open.has(SHORTCUT_OF[key])))
    .map((entry, order) => {
      const { label } = withLabel(entry, order, lang);
      return {
        key: entry.key, label, order, ...(entry.opensAt ? { opensAt: entry.opensAt } : {}), ...(entry.state === 'locked' ? { locked: true } : {}),
      };
    });
}

const tilesOf = (shown) => shown.filter(({ key }) => !NOT_A_TILE.has(key));

/** PUT boundary: the closed list, each key once, `order` a permutation. → an error message or null. */
function modulesInputError(input) {
  if (!Array.isArray(input) || input.length !== MODULE_KEYS.length) return 'La liste des modules est incomplète.';
  const keys = input.map((m) => (m && m.key));
  if (keys.some((key) => !MODULE_KEYS.includes(key)) || new Set(keys).size !== keys.length) return 'Module inconnu ou en double.';
  if (input.some((m) => typeof m.on !== 'boolean')) return 'Chaque module est activé ou non.';
  const orders = input.map((m) => m.order).sort((a, b) => a - b);
  if (orders.some((order, index) => order !== index)) return 'L’ordre des modules est invalide.';
  return null;
}

module.exports = {
  MODULES, MODULE_KEYS, PREREQUISITES, cardOn, gateOn, defaultModules, modulesInputError, readModules, shownModules, tileEntries, tilesOf,
};
