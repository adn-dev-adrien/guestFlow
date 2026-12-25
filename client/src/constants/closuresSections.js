// The two core sections of « Fermetures & absences » and their words (specs/pricing/closures-absences-split.md rules 1, 5, 7, 9).
// The plugins' sections (the school holidays) bring their own through the `closures.tabs` slot.
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import DirectionsWalkIcon from '@mui/icons-material/DirectionsWalk';

export const CLOSURES_PATH = '/parametres/vacances-fermetures';

export const CLOSURES_SECTION = {
  key: 'fermetures',
  label: 'Fermetures',
  description: 'Logements fermés à la réservation',
  Icon: LockOutlinedIcon,
  tone: 'error',
  lead: 'Les logements ne reçoivent personne : les nuits ne se réservent plus nulle part.',
  stops: ['Réservation des nuits : site, plateformes et iCal', 'Séances de bain, quand tous les logements sont fermés', 'Nuits retirées du taux d’occupation'],
  goes: ['Vente des bons cadeaux', 'Refusée s’il existe déjà une réservation sur ces dates'],
  addLabel: 'Ajouter une fermeture',
  emptyTitle: 'Aucune fermeture',
  emptyMessage: 'Fermez un ou tous les logements pour l’hiver ou des travaux.',
};

export const ABSENCES_SECTION = {
  key: 'absences',
  label: 'Absences',
  description: 'Personne sur place, logements ouverts',
  Icon: DirectionsWalkIcon,
  tone: 'info',
  lead: 'Vous n’êtes pas sur place, les logements restent ouverts et réservables.',
  stops: ['Séances de bain pendant l’absence, et celles à allumer pendant', 'Livraisons de la boutique : reprises au retour'],
  goes: ['Réservation des nuits, partout', 'Commandes de la boutique, livrées au retour', 'Vente des bons cadeaux', 'Ce qui est déjà réservé est honoré'],
  addLabel: 'Ajouter une absence',
  emptyTitle: 'Aucune absence',
  emptyMessage: 'Indiquez quand personne n’est sur place pour allumer le bain ou livrer.',
};
