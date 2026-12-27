/** What this plugin says of « Fermetures & absences » (specs/pricing/closures-absences-split.md rule 19); `order` places its lines among the plugins'. */
module.exports = {
  order: 10,
  closures: { stops: ['Séances, quand tous les logements sont fermés'] },
  absences: { stops: ['Séances pendant l’absence, et celles à allumer pendant'], purposes: ['préparer une séance'] },
  groups: { sessions: 'Séances' },
};
