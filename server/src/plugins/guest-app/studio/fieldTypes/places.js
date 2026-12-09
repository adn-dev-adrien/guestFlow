/**
 * `places` — the shops, services and waste points around the estate (specs/guest-app/guest-app-local-amenities.md rules 14-16, studio-subject-interface rule 7): one list for every lodging,
 * grouped by category, a publish switch per place, and the add / edit dialog whose refusals come from `validatePlace` field by field. Every change is an operation (`create`, `update`,
 * `publish`, `remove`) that answers the fresh `value`; a refused place answers `422 { code: 'INVALID_PLACE', errors: { 'places.<field>': message } }`.
 *
 * value: today's studio list `{ estate, categories, wasteKinds, accepts, energies, groups, reviewCount, reviewMessage }`.
 */

const { StudioError, invoke, invokeOk } = require('../util');

const reviewMessageOf = (count) => (count
  ? `${count > 1 ? `${count} lieux n’ont pas été vérifiés depuis 12 mois` : '1 lieu n’a pas été vérifié depuis 12 mois'} : ils sont en tête de leur catégorie. Enregistrer un lieu le marque vérifié aujourd’hui.`
  : null);

const viewOf = async (frame) => {
  const view = await invokeOk(frame.deps.controllers.places.studioList, {});
  return { ...view, reviewMessage: reviewMessageOf(view.reviewCount) };
};

/** One place operation: the controller's answer, its refusals as the Studio draws them, then the fresh list. */
async function run(frame, handler, request) {
  const { status, body } = await invoke(handler, request);
  if (status === 404 && body && body.error === 'PLACE_NOT_FOUND') throw new StudioError(404, { code: 'PLACE_NOT_FOUND', message: 'Ce lieu n’existe plus.' });
  if (status === 400 && body && body.error === 'INVALID_PLACE') {
    const errors = Object.fromEntries(Object.entries(body.fields || {}).map(([field, message]) => [`places.${field}`, message]));
    throw new StudioError(422, { code: 'INVALID_PLACE', message: 'Corrigez les champs signalés.', errors });
  }
  if (status >= 400) throw new StudioError(status, { message: (body && body.error) || 'Requête refusée.' });
  return { place: body, value: await viewOf(frame) };
}

const idOf = (body) => String(body && body.id);

module.exports = {
  type: 'places',
  saveable: false,
  read: (def, frame) => viewOf(frame),
  props: () => ({
    addLabel: 'Ajouter un lieu',
    publishedTooltip: 'Publié',
    hiddenTooltip: 'Masqué aux clients',
    reviewChip: 'À revérifier',
    hiddenChip: 'Masqué',
    hiddenCategoryChip: 'masquée aux clients',
    editLabel: 'Modifier',
    removeLabel: 'Supprimer',
    confirmRemove: { title: 'Supprimer ce lieu ?', message: '« {name} » disparaît de la carte des clients.', confirmLabel: 'Supprimer' },
    notices: { saved: 'Enregistré.', removed: 'Lieu supprimé.' },
    dialog: {
      addTitle: 'Ajouter un lieu',
      editTitle: 'Modifier le lieu',
      other: 'Autre',
      category: { label: 'Catégorie' },
      nameFr: { label: 'Nom', maxLength: 80 },
      nameEn: { label: 'Nom en anglais', maxLength: 80, help: 'Sans nom anglais, le nom français est affiché.' },
      commune: { label: 'Commune', otherLabel: 'Nom de la commune', otherMaxLength: 60 },
      position: { label: 'Position', placeholder: '45.1502, 4.6151', help: 'Collez « 45.1502, 4.6151 » ou un lien Google Maps qui contient les coordonnées.' },
      driveMinutes: { label: 'Temps en voiture depuis le domaine (minutes)', min: 1, max: 60 },
      wasteKind: { label: 'Type de lieu de dépôt' },
      accepts: { label: 'Ce qu’on peut y déposer' },
      energies: { label: 'Énergies proposées' },
      phone: { label: 'Téléphone', placeholder: '04 75 12 34 56' },
      noteFr: { label: 'Note', maxLength: 280 },
      noteEn: { label: 'Note en anglais', maxLength: 280 },
      hours: {
        label: 'Horaires',
        help: 'Deux plages au plus par jour. Sans horaires, la fiche dit « Horaires non renseignés » et n’affirme jamais que le lieu est ouvert.',
        maxRanges: 2,
        endOfDay: '24:00',
        copyMondayLabel: 'Copier le lundi du mardi au samedi',
        closedLabel: 'Fermé.',
      },
    },
  }),
  validate: () => ({ skip: true }),
  ops: {
    create: (def, frame, body) => run(frame, frame.deps.controllers.places.create, { body: body && body.place }),
    update: (def, frame, body) => run(frame, frame.deps.controllers.places.update, { params: { id: idOf(body) }, body: body && body.place }),
    publish: (def, frame, body) => run(frame, frame.deps.controllers.places.update, { params: { id: idOf(body) }, body: { published: body && body.published } }),
    remove: (def, frame, body) => run(frame, frame.deps.controllers.places.remove, { params: { id: idOf(body) } }),
  },
};
