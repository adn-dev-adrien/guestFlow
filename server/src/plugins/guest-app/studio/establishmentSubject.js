/**
 * The establishment — the settings every lodging shares, as one singleton Studio subject (specs/guest-app/guest-app-studio-subject-interface.md rules 3, 26): its screens
 * Service, Pratique, Le domaine, Application, Recharge VE and Photos, and its own `store` over the plugin settings (appName, guestHost, soliomapUrl, soliomapEmbed, maxOrderTotal, fulfilment,
 * pickupPlace). The estate's position and the destination of « Venir au domaine » are GuestFlow's (Réglages › Établissement), not this subject's (specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 9-10). No data moves: the tables of the service hours, the places, the photos and the demo link are read by their field types.
 */

const { DECLARED } = require('../settings');
const { lockedSettingRefusal } = require('../evCharging');
const { invokeOk, refuse } = require('./util');

// `guestHost` is read, never written here: it is typed in Paramètres › Plugins (specs/guest-app/guest-app-demo-mode.md rule 33).
const KEYS = Object.freeze(['appName', 'soliomapUrl', 'soliomapEmbed', 'maxOrderTotal', 'fulfilment', 'pickupPlace', 'evChargerId', 'evPricePerKwh']);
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

function createEstablishmentSubject({ settingsStore, evChargeActive = () => false }) {
  const get = (key) => settingsStore().get(key);

  const read = () => ({
    appName: get('appName') || '',
    guestHost: get('guestHost') || '',
    soliomapUrl: get('soliomapUrl') || '',
    soliomapEmbed: truthy(get('soliomapEmbed')),
    maxOrderTotal: Number(get('maxOrderTotal')) || 500,
    fulfilment: get('fulfilment') === 'pickup' ? 'pickup' : 'delivery',
    pickupPlace: get('pickupPlace') || '',
    evChargerId: get('evChargerId') || '',
    evPricePerKwh: Number(get('evPricePerKwh')) || null,
  });

  const write = (id, patch) => {
    Object.entries(patch).filter(([key]) => KEYS.includes(key)).forEach(([key, value]) => settingsStore().set(key, stored(key, value)));
  };

  const lodgingOptions = (frame) => [{ value: 'shared', label: 'Tous les logements' }, ...frame.placeInstances('lodging').map((l) => ({ value: String(l.id), label: l.name }))];

  // Rule 2 — the sockets the house describes; the one already chosen stays listed even when Sowel no longer sends it.
  const chargerOptions = (frame) => {
    const data = frame.deps.homeData();
    const chosen = frame.stored.evChargerId;
    const sockets = (data ? data.catalog() : []).filter((e) => e.type === 'ev_charger' && (!e.goneAt || e.id === chosen));
    const known = sockets.some((e) => e.id === chosen);
    return [
      { value: '', label: 'Aucune prise' },
      ...sockets.map((e) => ({ value: e.id, label: e.zonePath ? `${e.zonePath} — ${e.name}` : e.name })),
      ...(chosen && !known ? [{ value: chosen, label: chosen }] : []),
    ];
  };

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
            key: 'places',
            title: 'Lieux autour du domaine',
            description: 'Une seule liste pour tous les logements. Une catégorie sans lieu publié n’apparaît pas chez les clients.',
            fields: [{ key: 'places', type: 'places', label: 'Lieux autour du domaine' }],
          },
        ],
      },
      {
        key: 'domaine',
        title: 'Le domaine',
        icon: 'estate',
        save: 'bar',
        savedMessage: 'Enregistré.',
        sections: [{ key: 'estate', title: null, fields: [{ key: 'estateMap', type: 'estateMap', label: 'Fiches du domaine' }] }],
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
                type: 'readOnly',
                label: 'Adresse de l’app clients',
                help: 'Les liens de séjour et les QR la reprennent.',
                link: { label: 'Modifier dans Paramètres › Plugins', to: '/parametres/plugins/guest-app' },
                read: (frame) => frame.stored.guestHost || '—',
              },
              {
                key: 'soliomapUrl', type: 'url', label: 'Adresse de Soliomap', props: { placeholder: 'https://map.exemple.fr', inputMode: 'url' },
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
        key: 'recharge',
        title: 'Recharge VE',
        icon: 'evCharging',
        save: 'bar',
        savedMessage: 'Enregistré.',
        sections: [
          {
            key: 'ev',
            title: 'Prise du garage',
            description: 'Les voyageurs d’un logement qui a le module « Recharge » voient le prix et suivent leur recharge. Prise ou prix vide : la recharge est coupée partout.',
            fields: [
              {
                key: 'evChargerId',
                type: 'choice',
                label: 'Prise',
                options: chargerOptions,
                help: 'Une prise de recharge décrite par Sowel (Capteurs partagés). GuestFlow ne la commande jamais.',
                check: (value, frame) => lockedSettingRefusal({
                  active: evChargeActive(), key: 'evChargerId', value, stored: frame.stored.evChargerId,
                }),
              },
              {
                key: 'evPricePerKwh',
                type: 'number',
                label: 'Prix du kWh',
                help: 'TVA comprise, deux décimales. Une recharge déjà commencée garde son prix.',
                constraints: {
                  min: 0.01, max: 2, step: 0.01, unit: '€',
                },
                check: (value, frame) => lockedSettingRefusal({
                  active: evChargeActive(), key: 'evPricePerKwh', value, stored: frame.stored.evPricePerKwh,
                }) || checkOf('evPricePerKwh')(value, frame),
              },
            ],
          },
        ],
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
