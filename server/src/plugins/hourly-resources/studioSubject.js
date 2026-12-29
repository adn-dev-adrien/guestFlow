/**
 * The nordic bath, a Studio subject declared by `hourly-resources` (specs/guest-app/guest-app-studio-subject-interface.md rule 3): one instance per hourly resource sold outside a
 * stay, a `session` card, the modules of « Mon bain » (« Ma séance » always on), the Infos sections « Contacts » (the estate's, read-only) and « Écran de fin de séance », and the booklet.
 *
 * The values are stored by guest-app's engine; this plugin only declares what a bath is. Nothing here names a screen, a route or a table of guest-app.
 */

const registry = require('../sdk/registry');

const MODULES = Object.freeze(['session', 'gate', 'shop', 'comeToEstate', 'booklet', 'estate', 'orders', 'contacts']);
const URL_HELP = 'Une adresse commençant par https://. Vide : l’action n’est pas proposée.';

/** @param {{ db: () => import('better-sqlite3').Database }} deps */
function createBathSubject({ db }) {
  return {
    type: 'bath',
    slug: 'bain',
    label: { one: 'bain', many: 'Bains' },
    icon: 'bath',
    group: 'places',
    order: 20,
    instances: () => db().prepare("SELECT id, name FROM read_resources WHERE priceType = 'per_hour' AND sellableExternally = 1 ORDER BY name").all()
      .map((r) => ({ id: String(r.id), name: r.name })),
    facts: () => ({ gateAccess: registry.isLive('gate-access') }),
    card: {
      kind: 'session',
      sample: (id) => {
        const row = db().prepare('SELECT name FROM read_resources WHERE id = ?').get(Number(id));
        return {
          resourceName: row ? row.name : '',
          date: '2026-12-12',
          start: '19:00',
          end: '21:00',
          people: 4,
          state: 'upcoming',
          countdownSeconds: 8100,
        };
      },
    },
    modules: { offered: [...MODULES], locked: ['session'], tiles: ['gate', 'shop', 'booklet', 'estate', 'contacts'] },
    capabilities: ['booklet'],
    application: {
      title: 'Application « Mon bain »',
      description: 'Les clients qui réservent ce bain sans séjour reçoivent, dans leur confirmation, le lien de leur application « Mon bain ».',
      offNote: 'Coupé : pas de lien, pas de clé de portail ajoutée, rien dans les e-mails.',
      toggleLabel: '{name} dans l’application',
      hero: { label: 'Photo de l’accueil', ratio: '3:2' },
    },
    screens: [{
      key: 'infos',
      sections: [
        {
          key: 'contacts',
          title: 'Contacts',
          fields: [{
            key: 'contacts',
            type: 'readOnly',
            label: 'Contacts',
            lines: 'contacts',
            help: 'Les mêmes pour tous les logements et le bain.',
            link: { label: 'Modifier dans Paramètres', to: '/settings/etablissement' },
          }],
        },
        {
          key: 'adresses',
          title: 'Écran de fin de séance',
          fields: [
            { key: 'giftUrl', type: 'url', label: 'Adresse des bons cadeaux', help: `« Offrir un bon cadeau », sur l’écran de fin. ${URL_HELP}` },
            { key: 'bookUrl', type: 'url', label: 'Adresse de la réservation du bain', help: `« Réserver une autre séance », sur l’écran de fin. ${URL_HELP}` },
          ],
        },
      ],
    }],
  };
}

module.exports = { createBathSubject };
