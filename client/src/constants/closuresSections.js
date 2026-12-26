// The two core sections of « Fermetures & absences » and their fixed words (specs/pricing/closures-absences-split.md rules 1, 5, 7, 9).
// What each stops and keeps comes from the server (rule 19): the core words the nights, the plugins their own.
// The plugins' sections (the school holidays) bring their own through the `closures.tabs` slot.
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import DirectionsWalkIcon from '@mui/icons-material/DirectionsWalk';

export { CLOSURES_PATH } from './closuresPath';

export const CLOSURES_SECTION = {
  key: 'fermetures',
  label: 'Fermetures',
  description: 'Logements fermés à la réservation',
  Icon: LockOutlinedIcon,
  tone: 'error',
  lead: 'Les logements ne reçoivent personne : les nuits ne se réservent plus nulle part.',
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
  addLabel: 'Ajouter une absence',
  emptyTitle: 'Aucune absence',
};
