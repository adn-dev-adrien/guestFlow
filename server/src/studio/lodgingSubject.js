/**
 * The lodging, a Studio subject declared by the core (specs/guest-app/guest-app-studio-subject-interface.md rule 3): one instance per property, a `stay` card, the modules guest-app
 * offers a lodging, and the Infos sections « Wifi » and « Contacts » (the estate's, read-only: specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 5). Registered at boot through the same path as a plugin's subject (`studioSubjects.registerCore`).
 *
 * The values (the switch, the home photo, the modules, the wifi) are stored by guest-app's engine; only this declaration is the core's.
 */

const registry = require('../plugins/sdk/registry');
const lodgingInstancesModel = require('../domains/catalogue/models/lodgingInstancesModel');

const MODULES = Object.freeze(['gate', 'wifi', 'shop', 'bath', 'soliomap', 'places', 'estate', 'comeToEstate', 'booklet', 'orders', 'contacts', 'home', 'evCharging']);
const NOT_TILES = ['orders', 'comeToEstate'];

const stringField = (key, label, extra = {}) => ({
  key, type: 'text', label, ...extra,
});

/** @param {{ db: () => import('better-sqlite3').Database }} deps */
function createLodgingSubject({ db }) {
  return {
    type: 'lodging',
    slug: 'logement',
    label: { one: 'logement', many: 'Logements' },
    icon: 'home',
    group: 'places',
    order: 10,
    instances: () => lodgingInstancesModel.listPropertyNames(db()).map((p) => ({ id: String(p.id), name: p.name })),
    facts: () => ({ gateAccess: registry.isLive('gate-access') }),
    card: {
      kind: 'stay',
      sample: (id, lang) => (lang === 'en'
        ? { datesLabel: '6 → 9 Nov.', partyLabel: '4 guests', statusLine: 'Day 2 of 3', nights: { done: 2, total: 3 }, progressLabel: 'Night 2 of 3' }
        : { datesLabel: '6 → 9 nov.', partyLabel: '4 personnes', statusLine: 'Jour 2 sur 3', nights: { done: 2, total: 3 }, progressLabel: 'Nuit 2 sur 3' }),
    },
    modules: { offered: [...MODULES], locked: [], tiles: MODULES.filter((key) => !NOT_TILES.includes(key)) },
    capabilities: ['booklet', 'shop', 'smartHome'],
    application: {
      title: 'Application clients pour ce logement',
      description: {
        on: 'Ses clients ouvrent l’app avec leur lien de séjour ou le QR du logement.',
        off: 'Coupée : le QR du logement ne mène plus à l’app, et « Retrouver mon séjour » ne trouve plus ses séjours.',
      },
      toggleLabel: 'Application clients pour {name}',
      nameLink: { label: 'Modifier dans GuestFlow', to: '/properties', help: 'Le nom du logement dans GuestFlow.' },
      hero: { label: 'Photo d’accueil', ratio: '4:5', help: '4:5 sur téléphone, 16:9 sur ordinateur. Sans photo : la vue aérienne du domaine.' },
    },
    screens: [{
      // specs/guest-app/guest-app-party-and-beds.md rule 11 — the bed plan the guest places the travellers on; without one the app offers no assignment.
      key: 'couchages',
      title: 'Couchages',
      icon: 'bed',
      save: 'bar',
      preview: 'bedPlan',
      sections: [{
        key: 'couchages',
        title: null,
        description: (frame) => `Les chambres et les couchages de ${frame.name}. Le client y place ses voyageurs, et les lits à préparer en découlent. Sans plan, l’appli ne propose pas la répartition.`,
        fields: [{ key: 'bedPlan', type: 'bedPlan', label: 'Couchages' }],
      }, {
        // Rule 32 — the overflow lodging offered with the travellers added, and the sentence describing it.
        key: 'overflow',
        title: 'Logement d’appoint',
        description: (frame) => `Proposé en option quand des voyageurs sont ajoutés à ${frame.name} (par exemple l’annexe), s’il est libre sur tout le séjour. Il se réserve avec le séjour, au prix de la période.`,
        fields: [
          {
            key: 'overflowLodgingId',
            type: 'choice',
            label: 'Logement proposé',
            options: (frame) => [{ value: '', label: 'Aucun' }, ...lodgingInstancesModel.listPropertyNames(db()).filter((p) => String(p.id) !== String(frame.scope)).map((p) => ({ value: String(p.id), label: p.name }))],
          },
          { key: 'overflowDescription', type: 'bilingualText', label: 'Description', help: 'Ex. : Chambre indépendante avec salle d’eau privative.', constraints: { maxLength: 200 } },
        ],
      }],
    }, {
      key: 'infos',
      sections: [
        {
          key: 'wifi',
          title: 'Wifi',
          description: 'Une seule source : la tuile Wifi et le bloc wifi du livret lisent ces champs.',
          toggle: 'wifi.available',
          offNote: 'Pas de wifi : pas de tuile Wifi, et le livret affiche le message « Pas de wifi ».',
          fields: [
            { key: 'wifi.available', type: 'switch', label: 'Wifi disponible' },
            stringField('wifi.network', 'Nom du réseau', { constraints: { required: true, maxLength: 64, requiredMessage: 'Le nom du réseau est obligatoire quand le wifi est disponible.' }, props: { autoCapitalize: 'off', spellCheck: false }, visibleWhen: { field: 'wifi.available', equals: true } }),
            stringField('wifi.password', 'Mot de passe', { constraints: { maxLength: 128 }, props: { autoCapitalize: 'off', autoComplete: 'off', spellCheck: false }, visibleWhen: { field: 'wifi.available', equals: true } }),
            stringField('wifi.note', 'Précision (facultatif)', { constraints: { maxLength: 200 }, props: { placeholder: 'Wifi seulement dans la pièce principale' }, visibleWhen: { field: 'wifi.available', equals: true } }),
          ],
        },
        {
          key: 'contacts',
          title: 'Contacts',
          fields: [{
            key: 'contacts',
            type: 'readOnly',
            label: 'Contacts',
            lines: 'contacts',
            help: 'Les mêmes pour tous les logements et les séances.',
            link: { label: 'Modifier dans Paramètres', to: '/settings/etablissement' },
          }],
        },
      ],
    }],
  };
}

module.exports = { createLodgingSubject };
