/**
 * The nordic bath, a Studio subject declared by `hourly-resources` (specs/guest-app/guest-app-studio-subject-interface.md rule 3): one instance per hourly resource sold outside a
 * stay, a `session` card, the modules of « Mon bain » (« Ma séance » always on), the Infos sections « Contacts » and « Écran de fin de séance », and the booklet.
 *
 * The values are stored by guest-app's engine; this plugin only declares what a bath is. Nothing here names a screen, a route or a table of guest-app.
 */

const registry = require('../sdk/registry');

const MODULES = Object.freeze(['session', 'gate', 'shop', 'booklet', 'orders', 'contacts']);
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
    instances: () => db().prepare("SELECT id, name FROM resources WHERE priceType = 'per_hour' AND sellableExternally = 1 ORDER BY name").all()
      .map((r) => ({ id: String(r.id), name: r.name })),
    facts: () => ({ gateAccess: registry.isLive('gate-access') }),
    card: {
      kind: 'session',
      sample: (id, lang) => {
        const row = db().prepare('SELECT name FROM resources WHERE id = ?').get(Number(id));
        const en = lang === 'en';
        return {
          resourceName: row ? row.name : '',
          dayLabel: en ? 'Sat 13 Dec' : 'sam. 13 déc.',
          timeLabel: '19:00–21:00',
          people: 4,
          state: 'upcoming',
          stateLabel: en ? 'Upcoming' : 'À venir',
          countdown: { label: en ? 'In 2 h 15' : 'Dans 2 h 15', seconds: 8100 },
        };
      },
    },
    modules: { offered: [...MODULES], locked: ['session'], tiles: ['gate', 'shop', 'booklet', 'contacts'] },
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
            type: 'rows',
            label: 'Contacts',
            rows: {
              max: 10,
              addLabel: 'Ajouter',
              removeLabel: 'Retirer ce contact',
              emptyNote: 'Aucun contact : la tuile Urgences & contacts ne s’affiche pas.',
              fields: [
                { key: 'name', type: 'text', label: 'Nom', constraints: { required: true, maxLength: 80, requiredMessage: 'Un contact est invalide.' } },
                { key: 'role', type: 'text', label: 'Rôle', constraints: { maxLength: 80 } },
                {
                  key: 'phone', type: 'text', label: 'Téléphone', constraints: { maxLength: 30 }, props: { inputMode: 'tel' },
                },
              ],
            },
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
