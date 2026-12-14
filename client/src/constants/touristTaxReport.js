// specs/tourist-tax/tourist-tax-report-v2.md §6 — the French strings of the « Taxe de séjour » page. Impersonal and short.

export const TAX_PAGE = {
  title: 'Taxe de séjour',
  loading: "Chargement de l'extraction…",
  loadError: "Impossible de charger l'extraction.",
  tickError: 'Impossible de mettre à jour la déclaration.',
  exportTooltip: 'Exporter en CSV',
  exportError: 'Export impossible.',
  viewLabel: 'Vue',
  views: [{ value: 'list', label: 'Liste' }, { value: 'night', label: 'Par nuit' }],
  periodLabels: { month: 'Mois', quarter: 'Trimestre', year: 'Année', custom: 'Personnalisée' },
  propertyLabel: 'Logement',
  propertyAll: 'Tous',
  declarationLabel: 'Déclaration',
  declarations: [
    { value: 'all', label: 'Toutes' },
    { value: 'todo', label: 'À déclarer' },
    { value: 'done', label: 'Déclarées' },
  ],
  futureExcluded: 'Les mois à venir ne sont pas comptés.',
  nightsOutside: '* Nuit hors période d’un séjour rattaché à la période par sa dernière nuit.',
  source: 'Sur les montants des séjours, rattachés au mois de leur dernière nuit.',
  listPanel: 'Séjours',
  nightPanel: 'Registre par nuit',
  emptyList: 'Aucun séjour sur cette période.',
  emptyNights: 'Aucune nuit à déclarer sur cette période.',
  notDeclarable: 'Déclarable une fois le séjour payé et terminé.',
  noGuestAdded: 'Écart de taxe, aucun voyageur ajouté',
  addedGuestsSuffix: ' · Complément de taxe de séjour',
  declared: 'Déclarée',
  notDeclared: 'Non déclarée',
  remittedBy: (platform) => `reversée par ${platform}`,
  remittedByTooltip: 'La plateforme reverse elle-même cette taxe à la commune.',
};

// specs/tourist-tax/tourist-tax-list-readable-columns.md rule 10 (narrows tourist-tax-report-v2 rule 62) — a « nuitée » is not a night:
// the hint shown on hover on the logement card tile and the banner pill, the only places person-nights are still counted.
export const PERSON_NIGHT_HINTS = {
  taxed: '1 nuitée = 1 personne pendant 1 nuit. Taxées : adultes × nuits.',
};

// specs/tourist-tax/tourist-tax-list-readable-columns.md rules 3, 5 — what the table's column headers mean, on hover.
export const COLUMN_HINTS = {
  adults: 'Majeurs : soumis à la taxe.',
  minors: 'Mineurs : exonérés.',
  stayAmount: 'Prix des nuits payé, HT, hors options et suppléments.',
};

export const TAX_COLUMNS = {
  declared: 'Déclarée',
  stay: 'Séjour',
  nights: 'Nuits',
  persons: 'Total',
  taxed: 'Taxées',
  exempt: 'Exonérées',
  adults: 'Majeurs',
  minors: 'Mineurs',
  stayAmount: 'Hébergement HT',
  nightPrice: 'Nuit HT / occupant',
  accommodation: 'Base taxée HT',
  tax: 'Taxe',
  amount: 'Montant',
  night: 'Nuit du',
  stays: 'Séjours',
  personsLong: 'Personnes',
};

export const TAX_TOTALS = {
  barLabel: 'Totaux de la sélection',
  more: 'Détail des totaux',
  less: 'Masquer le détail',
  stays: 'Séjours',
  platformStays: (n) => `+ ${n} reversé${n > 1 ? 's' : ''} par plateforme`,
  persons: 'Personnes',
  taxedExempt: 'Taxées · exonérées',
  minorsExempt: 'mineurs exonérés',
  nights: 'Nuits',
  taxedNights: 'Nuitées taxées',
  exemptNights: (n) => `${n} exonérée${n > 1 ? 's' : ''}`,
  declared: 'Déjà déclaré',
  platformAmount: (amount) => `${amount} reversés par les plateformes`,
  toRemit: 'À reverser',
  remaining: (amount) => `reste ${amount}`,
  allDeclared: 'tout est déclaré',
};

// specs/tourist-tax/tourist-tax-report-v2.md rules 56-58 — the per-logement sections and the redesigned bottom banner.
export const TAX_PROPERTY = {
  declareError: 'Impossible de marquer ce logement déclaré.',
  stays: (n) => `${n} séjour${n > 1 ? 's' : ''} à déclarer`,
  remaining: (amount) => `reste ${amount} à déclarer`,
  allDeclared: '✓ tout est déclaré',
  nothing: 'rien à déclarer sur cette période',
  progress: 'Déclaré / reste',
  taxedNights: (n) => (n > 1 ? 'nuitées taxées' : 'nuitée taxée'),
  taxedPersons: (n) => (n > 1 ? 'pers. taxées' : 'pers. taxée'),
  alreadyDeclared: 'déjà déclaré',
  platformNote: (n, amount) => `${n} séjour${n > 1 ? 's' : ''} dont la plateforme reverse la taxe (${amount}) : rien à déclarer.`,
  declare: (name) => `Marquer ${name} déclaré`,
  export: (name) => `Exporter ${name}`,
  stay: (name) => `Séjour ${name}`,
  adultsCount: (n) => `${n} majeur${n > 1 ? 's' : ''}`,
  minorsCount: (n) => `${n} mineur${n > 1 ? 's' : ''}`,
  nightsCount: (n) => `${n} nuit${n > 1 ? 's' : ''}`,
  total: (name) => `Total ${name}`,
  legend: 'Les séjours dont la taxe est reversée par la plateforme restent listés en gris : ils ne comptent pas dans le montant à déclarer.',
  byProperty: 'Par logement',
};

export const TAX_DOCK = {
  label: 'Totaux de la sélection',
  toRemit: (window) => `À reverser · ${window}`,
  toRemitShort: 'À reverser',
  platformsShort: 'Plateformes',
  ofTotal: (amount) => `sur ${amount} au total`,
  declared: 'Déjà déclaré',
  platforms: 'Reversé par les plateformes',
  platformStays: (n) => `${n} séjour${n > 1 ? 's' : ''}`,
  stays: (n) => (n > 1 ? 'séjours' : 'séjour'),
  persons: (n) => (n > 1 ? 'personnes' : 'personne'),
  taxed: (n) => (n > 1 ? 'taxées' : 'taxée'),
  exempt: (n) => (n > 1 ? 'exonérées' : 'exonérée'),
  taxedNights: (n) => (n > 1 ? 'nuitées taxées' : 'nuitée taxée'),
  allDeclared: 'tout est déclaré',
  nothing: 'rien à déclarer sur cette période',
};
