/**
 * The establishment — the settings every lodging shares, as one singleton Studio subject (specs/guest-app/guest-app-studio-subject-interface.md rules 3, 26): its four screens
 * Service, Pratique, Application and Photos, and its own `store` over the plugin settings (appName, guestHost, soliomapUrl, soliomapEmbed, maxOrderTotal, fulfilment,
 * pickupPlace, estatePosition, arrival*). No data moves: the tables of the service hours, the places, the photos and the demo link are read by their field types.
 */

const { DECLARED, OWN_HOST_REFUSAL, ownHostsOf } = require('../settings');
const { estateOf, positionText, MAX_KM } = require('../places');
const { invokeOk, refuse } = require('./util');

const KEYS = Object.freeze(['appName', 'guestHost', 'soliomapUrl', 'soliomapEmbed', 'maxOrderTotal', 'fulfilment', 'pickupPlace', 'estatePosition', 'arrivalName', 'arrivalPosition', 'arrivalGooglePlaceId']);
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true';

/** The stored shape of a key, after its own check (the plugin settings keep strings). */
const stored = (key, value) => {
  if (key === 'soliomapEmbed') return value ? '1' : '0';
  if (value === null || value === undefined || value === '') return key === 'soliomapEmbed' ? '0' : null;
  return typeof value === 'string' ? value.trim() : String(value);
};

const declared = (key) => DECLARED.find((d) => d.key === key);
const checkOf = (key) => (value) => {
  const declaration = declared(key);
  return declaration && declaration.validate ? declaration.validate(stored(key, value)) : null;
};

const HELP_POSITION = 'Latitude et longitude, ou un lien Google Maps qui les contient.';

function createEstablishmentSubject({ settingsStore, publicUrl = () => '' }) {
  const get = (key) => settingsStore().get(key);

  const read = () => ({
    appName: get('appName') || '',
    guestHost: get('guestHost') || '',
    soliomapUrl: get('soliomapUrl') || '',
    soliomapEmbed: truthy(get('soliomapEmbed')),
    maxOrderTotal: Number(get('maxOrderTotal')) || 500,
    fulfilment: get('fulfilment') === 'pickup' ? 'pickup' : 'delivery',
    pickupPlace: get('pickupPlace') || '',
    estatePosition: positionText(estateOf(get('estatePosition'))),
    arrivalName: get('arrivalName') || '',
    arrivalPosition: get('arrivalPosition') || '',
    arrivalGooglePlaceId: get('arrivalGooglePlaceId') || '',
  });

  const write = (id, patch) => {
    Object.entries(patch).filter(([key]) => KEYS.includes(key)).forEach(([key, value]) => settingsStore().set(key, stored(key, value)));
  };

  /** Rule 58 — never GuestFlow's own address: the guest app would take the back office over on it. Rule 41bis is the `pickupPlace` field's own `required`. */
  const validate = (id, values, frame) => {
    const host = String(values.guestHost || '').trim().toLowerCase();
    if (host && ownHostsOf({ publicUrl: publicUrl(), req: frame && frame.req }).has(host)) return { guestHost: OWN_HOST_REFUSAL };
    return {};
  };

  const lodgingOptions = (frame) => [{ value: 'shared', label: 'Tous les logements' }, ...frame.placeInstances('lodging').map((l) => ({ value: String(l.id), label: l.name }))];

  const soliomapStatus = async (frame) => {
    const { soliomap } = await invokeOk(frame.deps.controllers.studioSettings.read, {});
    const text = get('soliomapUrl') ? soliomap.syncedLabel : 'Il manque l’adresse de Soliomap.';
    const count = soliomap.ok && soliomap.count !== null && soliomap.count !== undefined ? ` · ${soliomap.count} événement${soliomap.count > 1 ? 's' : ''}` : '';
    return { text: `${text}${count}`, ok: soliomap.ok };
  };

  return {
    type: 'establishment',
    slug: 'etablissement',
    label: { one: 'établissement', many: 'Établissement' },
    icon: 'info',
    group: 'settings',
    order: 10,
    singleton: true,
    store: { read, write },
    validate,
    screens: [
      {
        key: 'service',
        title: 'Service',
        icon: 'service',
        save: 'bar',
        savedMessage: 'Enregistré.',
        sections: [
          {
            key: 'fulfilment',
            title: 'Livraison ou retrait',
            description: 'Un seul réglage pour tous les logements. Le client voit l’heure à laquelle sa commande sera prête, calculée sur le plus long délai de préparation de son panier. Les activités comme le bain gardent leur créneau.',
            fields: [
              {
                key: 'fulfilment',
                type: 'choice',
                label: 'Les commandes sont',
                options: [{ value: 'delivery', label: 'Livrées au logement' }, { value: 'pickup', label: 'À retirer' }],
                props: { optionNotes: { delivery: 'L’équipe dépose la commande au logement, à l’heure choisie par le client.' } },
              },
              {
                key: 'pickupPlace',
                type: 'text',
                label: 'Lieu de retrait',
                help: 'Relayé tel quel au client, en français et en anglais.',
                constraints: { required: true, maxLength: 200 },
                props: { placeholder: 'À l’accueil, maison principale — sonnez à la porte verte', emptyHelp: 'Lieu où le client récupère sa commande.' },
                trim: true,
                visibleWhen: { field: 'fulfilment', equals: 'pickup' },
                check: checkOf('pickupPlace'),
              },
            ],
          },
          {
            key: 'weekly',
            title: 'Semaine type',
            description: 'Jusqu’à trois plages par jour. Hors plages, les clients commandent pour plus tard ; un bain froid ne s’allume qu’à l’intérieur.',
            fields: [
              {
                key: 'hoursScope', type: 'choice', label: 'Horaires de', options: lodgingOptions, transient: true, read: () => 'shared',
              },
              {
                key: 'hoursOwn', type: 'switch', label: 'Horaires propres', hidden: true, transient: true, read: () => false,
              },
              { key: 'weekly', type: 'weeklyHours', label: 'Semaine type' },
            ],
          },
          {
            key: 'exceptions',
            title: 'Exceptions',
            description: 'Jour férié, absence : un jour fermé ou des plages différentes. Les fermetures de l’établissement dans GuestFlow ferment aussi le service.',
            fields: [{ key: 'exceptions', type: 'dateExceptions', label: 'Exceptions' }],
          },
        ],
      },
      {
        key: 'pratique',
        title: 'Pratique',
        icon: 'places',
        save: 'bar',
        savedMessage: 'Enregistré.',
        sections: [
          {
            key: 'estate',
            title: 'Position du domaine',
            description: `Le repère de la carte, et le centre des ${MAX_KM} km dans lesquels un lieu peut se trouver.`,
            fields: [{
              key: 'estatePosition', type: 'position', label: 'Position du domaine', help: HELP_POSITION, constraints: { required: true }, check: checkOf('estatePosition'),
            }],
          },
          {
            key: 'arrival',
            title: 'Venir au domaine',
            description: 'L’itinéraire proposé aux voyageurs dès deux jours avant l’arrivée. Sans nom ni position, rien n’est proposé.',
            fields: [
              {
                key: 'arrivalName', type: 'text', label: 'Nom', help: 'Le nom du lieu, tel qu’il apparaît dans la navigation.', trim: true, check: checkOf('arrivalName'),
              },
              {
                key: 'arrivalPosition', type: 'position', label: 'Position', help: HELP_POSITION, check: checkOf('arrivalPosition'),
              },
              {
                key: 'arrivalGooglePlaceId',
                type: 'text',
                label: 'Identifiant Google (facultatif)',
                help: 'L’identifiant de la fiche Google du lieu, commençant par ChIJ.',
                trim: true,
                check: checkOf('arrivalGooglePlaceId'),
              },
            ],
          },
          {
            key: 'places',
            title: 'Lieux autour du domaine',
            description: 'Une seule liste pour tous les logements. Une catégorie sans lieu publié n’apparaît pas chez les clients.',
            fields: [{ key: 'places', type: 'places', label: 'Lieux autour du domaine' }],
          },
        ],
      },
      {
        key: 'application',
        title: 'Application',
        icon: 'application',
        save: 'bar',
        savedMessage: 'Réglages enregistrés.',
        sections: [
          {
            key: 'app',
            title: null,
            fields: [
              {
                key: 'appName', type: 'text', label: 'Nom de l’app', help: 'Écran d’accueil du téléphone et en-tête.', constraints: { maxLength: 60 }, trim: true, check: checkOf('appName'),
              },
              {
                key: 'guestHost',
                type: 'text',
                label: 'Adresse de l’app clients',
                help: 'Le nom d’hôte seul, sans https://. Les liens de séjour et les QR la reprennent.',
                props: { placeholder: 'sejour.domainesolio.com', inputMode: 'url' },
                trim: true,
                check: checkOf('guestHost'),
              },
              {
                key: 'soliomapUrl', type: 'url', label: 'Adresse de Soliomap', props: { placeholder: 'https://map.domainesolio.com', inputMode: 'url' },
              },
              {
                key: 'soliomapEmbed',
                type: 'switch',
                label: 'Intégrer dans l’app',
                help: 'Seulement si Soliomap autorise l’adresse de l’app. Coupé : la tuile et la suggestion ouvrent Soliomap dans un nouvel onglet.',
              },
              {
                key: 'maxOrderTotal', type: 'number', label: 'Montant maximal d’une commande', constraints: { min: 1, max: 10000, step: 1, unit: '€' }, check: checkOf('maxOrderTotal'),
              },
            ],
          },
          {
            key: 'data',
            title: 'Données de GuestFlow et de Soliomap',
            description: 'Logements, noms, articles, prix et stock sont lus dans GuestFlow à chaque ouverture : rien à synchroniser. Seul le fil d’événements de Soliomap est gardé une heure.',
            fields: [
              {
                key: 'soliomapStatus', type: 'readOnly', label: 'Soliomap', read: soliomapStatus,
              },
              {
                key: 'syncSoliomap', type: 'action', label: 'Synchroniser', icon: 'ext', disabled: (frame) => !frame.stored.soliomapUrl,
              },
            ],
          },
          {
            key: 'demo',
            title: 'Lien de démo',
            description: 'Un séjour ou une séance de bain fictifs, sans paiement ni effet réel. À montrer, pas à envoyer à un voyageur.',
            fields: [{ key: 'demoLink', type: 'demoLink', label: 'Lien de démo' }],
          },
          {
            key: 'qr',
            title: 'QR codes des logements',
            fields: [{ key: 'posters', type: 'posters', label: 'QR codes des logements' }],
          },
        ],
        actions: [],
      },
      {
        key: 'photos',
        title: 'Photos',
        icon: 'photos',
        save: 'none',
        sections: [{ key: 'photos', title: null, fields: [{ key: 'media', type: 'mediaLibrary', label: 'Photos' }] }],
      },
    ],
    actions: {
      syncSoliomap: {
        async run(frame) {
          if (!get('soliomapUrl')) throw refuse(409, 'NO_SOLIOMAP', 'Il manque l’adresse de Soliomap.');
          await invokeOk(frame.deps.controllers.studioSettings.sync, {});
          return { screen: true };
        },
      },
    },
  };
}

module.exports = { createEstablishmentSubject, KEYS };
