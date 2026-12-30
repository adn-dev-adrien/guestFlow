/**
 * `bedPlan` — the bed plan of a lodging: floors, rooms and, per room, its beds and the cots it can take (specs/guest-app/guest-app-party-and-beds.md rules 11-12, studio-subject-interface
 * rule 7). The value is `{ floors: [{ id, name, rooms: [{ id, name, cots, note?, beds: [{ id, type, extra, note? }] }] }] }` (`note`: the optional annotation of a room or a bed, 120 characters at most), or null while no plan is declared; every floor, room and bed gets a stable
 * id from the server when the draft names none, so a guest's assignment survives a rename. A refused field is reported at its path (`bedPlan.floors.0.rooms.1.name`).
 */

const { LIMITS, PLACES, TYPES, validatePlan } = require('../../bedPlan');

const TYPE_LABELS = Object.freeze({
  double: 'Lit double', single: 'Lit simple', bunk: 'Lits superposés', bunk3: 'Lits superposés à 3 couchages', extra: 'Lit d’appoint',
});

module.exports = {
  type: 'bedPlan',
  saveable: true,
  validate: (def, value, frame, path) => validatePlan(value, path || def.key),
  props: () => ({
    types: TYPES.map((value) => ({ value, label: TYPE_LABELS[value], places: PLACES[value] })),
    limits: { floors: LIMITS.floors, rooms: LIMITS.rooms, beds: LIMITS.beds, cots: LIMITS.cots, name: LIMITS.name, note: LIMITS.note },
    emptyNote: 'Aucun plan : l’appli ne propose pas la répartition des couchages pour ce logement.',
    labels: {
      addFloor: 'Ajouter un étage', addRoom: 'Ajouter une chambre', addBed: 'Ajouter un couchage', removeFloor: 'Retirer l’étage', removeRoom: 'Retirer la chambre', removeBed: 'Retirer ce couchage',
      floorName: 'Nom de l’étage', roomName: 'Nom de la chambre', bedType: 'Couchage', extra: 'Lit d’appoint', cots: 'Lits bébé possibles',
      roomNote: 'Annotation de la chambre (facultatif)', bedNote: 'Annotation du couchage (facultatif)',
      noteHelp: 'Affichée sur le plan du voyageur, par exemple « Lit bébé non adapté au grenier ».',
      extraHelp: 'Un lit d’appoint n’apparaît dans l’appli que si les lits ne suffisent plus.',
    },
  }),
};
