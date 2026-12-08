/**
 * The lodging, a Studio subject declared by the core (specs/guest-app/guest-app-studio-subject-interface.md rule 3): one instance per property, a `stay` card, the modules guest-app
 * offers a lodging, and the Infos sections « Wifi » and « Contacts d'urgence ». Registered at boot through the same path as a plugin's subject (`studioSubjects.registerCore`).
 *
 * The values (the switch, the home photo, the modules, the wifi, the contacts) are stored by guest-app's engine; only this declaration is the core's.
 */

const registry = require('../plugins/sdk/registry');

const MODULES = Object.freeze(['gate', 'wifi', 'shop', 'bath', 'soliomap', 'places', 'booklet', 'orders', 'contacts', 'home']);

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
    instances: () => db().prepare('SELECT id, name FROM properties ORDER BY name').all().map((p) => ({ id: String(p.id), name: p.name })),
    facts: () => ({ gateAccess: registry.isLive('gate-access') }),
    card: {
      kind: 'stay',
      sample: (id, lang) => (lang === 'en'
        ? { datesLabel: '6 → 9 Nov.', partyLabel: '4 guests', statusLine: 'Day 2 of 3', nights: { done: 2, total: 3 }, progressLabel: 'Night 2 of 3' }
        : { datesLabel: '6 → 9 nov.', partyLabel: '4 personnes', statusLine: 'Jour 2 sur 3', nights: { done: 2, total: 3 }, progressLabel: 'Nuit 2 sur 3' }),
    },
    modules: { offered: [...MODULES], locked: [], tiles: MODULES.filter((key) => key !== 'orders') },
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
          title: 'Contacts d’urgence',
          fields: [{
            key: 'contacts',
            type: 'rows',
            label: 'Contacts d’urgence',
            rows: {
              max: 10,
              addLabel: 'Ajouter',
              removeLabel: 'Retirer ce contact',
              emptyNote: 'Aucun contact : la tuile Urgences ne s’affiche pas.',
              fields: [
                stringField('name', 'Nom', { constraints: { required: true, maxLength: 80, requiredMessage: 'Un contact est invalide.' } }),
                stringField('role', 'Rôle', { constraints: { maxLength: 80 } }),
                stringField('phone', 'Téléphone', { constraints: { maxLength: 30 }, props: { inputMode: 'tel' } }),
              ],
            },
          }],
        },
      ],
    }],
  };
}

module.exports = { createLodgingSubject };
