// « Plateformes par mois » (specs/accounting/platform-monthly-nights-and-revenue.md §6) — the page's route and French
// strings. Every figure, share, rank and caption of a panel comes from the server; these are the page's own words.

export const PLATFORM_MONTHLY_PATH = '/finance/plateformes';

export const PLATFORM_MONTHLY_TEXT = {
  title: 'Plateformes par mois',
  loading: 'Chargement des plateformes…',
  loadError: 'Impossible de charger les plateformes.',
  refresh: 'Actualiser',
  exerciseLabel: 'Exercice',
  propertyLabel: 'Logement',
  allProperties: 'Tous les logements',
  measureLabel: 'Mesure',
  rankingPanel: 'Classement par exercice',
  rankShownLabel: 'Exercices affichés',
  monthlyPanel: 'Par mois',
  tablePanel: 'Détail par mois',
  empty: "Aucune nuit vendue sur l'exercice.",
  exercise: 'Exercice',
  inProgress: 'en cours',
  platform: 'Plateforme',
  share: 'Part',
  month: 'Mois',
  total: 'Total',
  change: 'Écart',
  soon: 'à venir',
  alreadySold: 'Déjà vendu, à venir',
  netAmount: 'Montant net',
  nights: 'Nuits',
  netShort: 'Net',
  noNights: 'Aucune nuit',
  noAmount: 'Aucun montant',
  grossPaid: 'Brut payé par le voyageur',
  commission: 'Commission',
  netPerNight: 'Net par nuit',
  shareOfMonthNights: 'Part du mois en nuits',
  shareOfMonthNet: 'Part du mois en montant',
  commissionRate: 'Taux de commission',
  openDetail: 'Détail',
  currentCaption: "L'exercice en cours ne compte que ce qui est déjà vendu (hachuré : pas encore passé) ; sa variation se lit face à l'an dernier à la même date.",
};

export const MEASURES = [
  { value: 'nights', label: 'Nuits' },
  { value: 'net', label: 'Montant' },
];

export const RANK_SHOWN = [
  { value: '1', label: '1 exercice' },
  { value: '2', label: '2' },
  { value: 'all', label: 'Tous' },
];
