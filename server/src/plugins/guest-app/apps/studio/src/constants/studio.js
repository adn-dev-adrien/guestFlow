/**
 * The studio's fixed words (specs/guest-app/guest-app.md rules 11bis, 18, 40, 48). Labels the server does not send because
 * they never change: the module keys, the block types, the weekdays.
 */

/** Rule 11bis — the modules of a lodging, in the default order, with what each one shows. */
export const MODULES = Object.freeze({
  gate: { label: { fr: 'Portail', en: 'Gate' }, icon: 'gate', hint: 'Visible pendant le séjour, dès que l’accès au portail est prêt.' },
  wifi: { label: { fr: 'Wifi', en: 'Wifi' }, icon: 'wifi', hint: 'Le réseau et le mot de passe des Infos du logement.' },
  shop: { label: { fr: 'Boutique', en: 'Shop' }, icon: 'shop', hint: 'Les articles vendus dans ce logement (écran Boutique).' },
  bath: { label: { fr: 'Bain nordique', en: 'Nordic bath' }, icon: 'bath', hint: 'Un raccourci vers les créneaux, qui suivent le planning des ressources.' },
  soliomap: { label: { fr: 'Activités', en: 'Activities' }, icon: 'soliomap', hint: 'Soliomap, dans l’app ou dans un nouvel onglet (Réglages › Application).' },
  places: { label: { fr: 'Pratique', en: 'Essentials' }, icon: 'places', hint: 'La carte des commerces, services et points de déchets autour du domaine, saisie dans Réglages › Pratique. Visible dès qu’un lieu est publié.' },
  booklet: { label: { fr: 'Livret', en: 'Guide' }, icon: 'booklet', hint: 'Les pages publiées du livret de ce logement.' },
  orders: { label: { fr: 'Mes commandes', en: 'My orders' }, icon: 'orders', hint: 'Un onglet « Commandes » et, sur l’accueil, les commandes en cours. Pas de tuile.' },
  contacts: { label: { fr: 'Urgences', en: 'Emergencies' }, icon: 'contacts', hint: 'Les contacts d’urgence des Infos du logement.' },
  home: { label: { fr: 'Domotique', en: 'Smart home' }, icon: 'home', hint: 'Les mesures et lumières de l’écran Domotique, pendant le séjour, tant que Sowel envoie ses mesures.' },
});

/**
 * specs/guest-app/guest-app-studio-bath-as-lodging.md rule 3 — the modules of a bath space (bath spec rule 9), in the default order,
 * with what each one shows. `session` is the home's own card and `orders` the tab bar's: neither is a tile.
 */
export const BATH_MODULES = Object.freeze({
  session: { label: { fr: 'Ma séance', en: 'My session' }, hint: 'La carte de la séance, en haut de l’accueil. Toujours affichée.' },
  gate: { label: { fr: 'Portail', en: 'Gate' }, hint: 'Visible pendant la séance, dès que l’accès au portail est prêt.' },
  shop: { label: { fr: 'Boutique', en: 'Shop' }, hint: 'Les options proposées de la ressource, vendues pendant la séance.' },
  booklet: { label: { fr: 'Infos pratiques', en: 'Good to know' }, hint: 'Les pages publiées du livret de ce bain (écran Livret).' },
  orders: { label: { fr: 'Mes commandes', en: 'My orders' }, hint: 'Un onglet « Commandes ». Pas de tuile.' },
  contacts: { label: { fr: 'Urgences & contacts', en: 'Emergency & contacts' }, hint: 'Les contacts du bain.' },
});

/** The bath modules that make a home tile — the others are the card and the tab bar. */
export const BATH_TILES = Object.freeze(['gate', 'shop', 'booklet', 'contacts']);

/** The modules that never make a home tile (rule 11bis: `orders` is a tab). */
export const NOT_A_TILE = Object.freeze(['orders']);

/** Rule 18 — the palette, in the boards' order. */
export const BLOCK_TYPES = Object.freeze([
  { type: 'text', label: 'Texte' },
  { type: 'image', label: 'Image' },
  { type: 'gallery', label: 'Galerie' },
  { type: 'callout', label: 'Encadré' },
  { type: 'steps', label: 'Étapes' },
  { type: 'wifi', label: 'Wifi' },
  { type: 'contact', label: 'Contact' },
  { type: 'place', label: 'Lieu' },
  { type: 'faq', label: 'Questions' },
  { type: 'button', label: 'Bouton' },
  { type: 'hours', label: 'Horaires' },
]);

export const blockLabel = (type) => (BLOCK_TYPES.find((b) => b.type === type) || { label: type }).label;

/** Rule 40 — Monday first, as the operator reads a week; the server's keys are 0 (Sunday) to 6. */
export const WEEKDAYS = Object.freeze([
  { key: '1', label: 'Lundi' }, { key: '2', label: 'Mardi' }, { key: '3', label: 'Mercredi' }, { key: '4', label: 'Jeudi' },
  { key: '5', label: 'Vendredi' }, { key: '6', label: 'Samedi' }, { key: '0', label: 'Dimanche' },
]);

/** Rule 16 — the page icons the guest app draws (its `Icon` names). */
export const PAGE_ICONS = Object.freeze([
  { value: 'home', label: 'Maison' }, { value: 'gate', label: 'Portail' }, { value: 'booklet', label: 'Livret' },
  { value: 'bath', label: 'Bain' }, { value: 'wifi', label: 'Wifi' }, { value: 'soliomap', label: 'Lieu' },
  { value: 'shop', label: 'Boutique' }, { value: 'info', label: 'Information' }, { value: 'alert', label: 'Attention' },
  { value: 'contacts', label: 'Contacts' }, { value: 'clock', label: 'Horaires' },
]);

/** GuestFlow's own screens the studio sends the operator to (rule 48: prices, titles, stock, names are GuestFlow's). */
export const GUESTFLOW_LINKS = Object.freeze({
  properties: '/properties',
  option: '/parametres/options-ressources',
  resource: '/parametres/options-ressources?tab=resources',
  integrations: '/settings/integrations',
});

export const DEFAULT_HERO_LABEL = 'Vue aérienne du domaine (par défaut)';

/** specs/guest-app/guest-app-home-automation.md rules 12, 28, 29 — the « Domotique » blocks, as the studio names them. */
export const HOME_BLOCKS = Object.freeze({
  outdoor: { title: 'Extérieur', description: 'Température, minimum et maximum du jour, humidité, vent.', picker: 'Station météo ou thermomètre' },
  rooms: { title: 'Pièces', description: 'Une température par pièce, avec son minimum et son maximum du jour.', picker: 'Thermomètre', add: 'Ajouter une pièce', max: 8 },
  lights: { title: 'Éclairage', description: 'Les lumières montrées, pilotables ou non.', picker: 'Lumière', add: 'Ajouter une lumière', max: 6 },
  rain: { title: 'Pluie', description: 'Dernière heure, aujourd’hui, 24 dernières heures.', picker: 'Pluviomètre' },
  energy: { title: 'Électricité', description: 'Puissance en ce moment, kWh du jour, courbe sur 24 h.', picker: 'Compteur' },
  grid: { title: 'Réseau', description: 'Échange avec EDF en ce moment, tel que la page Énergie de Sowel.', picker: 'Compteur principal' },
});

/** Rule 15 — the channel's state as a badge. */
export const HOME_CHANNEL_STATUS = Object.freeze({
  ok: 'success', never: 'neutral', silent: 'warning', gone: 'error', off: 'error',
});
