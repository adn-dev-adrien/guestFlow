// The words and the small presentational readers of the « Codes promo » page (specs/site/promo-codes.md rules 15-16). Amounts, states and sentences are the server's.
import { formatCurrency } from '../sdk';

export const TEXTS = {
  title: 'Codes promo',
  create: 'Nouveau code',
  empty: 'Aucun code promo pour le moment.',
  showEnded: (n) => `Afficher les terminés (${n})`,
  hideEnded: 'Masquer les terminés',
  loadError: 'Les codes promo n’ont pas pu être chargés.',
  uses: (used, max) => (max ? `${used} / ${max} utilisations` : `${used} utilisation${used > 1 ? 's' : ''}`),
  granted: (cents) => `${formatCurrency(Number(cents) / 100)} accordés`,
  menu: {
    edit: 'Modifier', uses: 'Voir les utilisations', disable: 'Désactiver', enable: 'Réactiver', remove: 'Supprimer',
  },
  confirmRemove: (code) => `Supprimer le code ${code} ? Il n’a jamais servi.`,
};

// The state chip of the server's state (rule 3).
export const STATE_BADGES = {
  active: 'success', upcoming: 'info', ended: 'neutral', exhausted: 'neutral', disabled: 'warning',
};

export const FINISHED_STATES = ['ended', 'exhausted'];

export const USE_BADGES = {
  held: { status: 'info', label: 'Retenue' },
  confirmed: { status: 'success', label: 'Confirmée' },
  released: { status: 'neutral', label: 'Libérée' },
};

/** `-15 %` / `-20,00 €` — what the code takes off. */
export const valueText = (code) => (code.mode === 'percent'
  ? `−${String(code.value).replace('.', ',')} %`
  : `−${formatCurrency(Number(code.value))}`);

/** `2026-12-20 09:00` → `20/12/2026 à 09:00`. */
export function wallClockText(text) {
  const [date, time] = String(text || '').split(' ');
  const [y, m, d] = (date || '').split('-');
  return y ? `${d}/${m}/${y} à ${time}` : '';
}

export const windowText = (code) => `Du ${wallClockText(code.startsAt)} au ${wallClockText(code.endsAt)}`;
