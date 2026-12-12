// Display formatting of « Plateformes par mois » — presentational only: every figure is the server's.
import { formatCurrencyRounded, formatCurrency } from './formatters';

const nf = new Intl.NumberFormat('fr-FR');

/** A value in the chosen measure: « 1 234 nuits » when `withUnit`, else « 1 234 » or « 1 234 € ». */
export function formatMeasure(measure, value, { withUnit = false, cents = false } = {}) {
  if (value == null) return '—';
  if (measure === 'net') return cents ? formatCurrency(value) : formatCurrencyRounded(value);
  return withUnit ? `${nf.format(value)} nuit${value > 1 ? 's' : ''}` : nf.format(value);
}

/** « 2025-2026 » → « 2025-26 » (the group header's « vs 2025-26 »). */
export const shortExercise = (label) => String(label || '').replace(/^(\d{4})-\d{2}(\d{2})$/, '$1-$2');

/** « Exercice 2026-2027 ». */
export const longExercise = (label) => `Exercice ${label}`;

/** A whole percent from the server's one-decimal share, or « — ». */
export const formatShare = (share) => (share == null ? '—' : `${Math.round(share)} %`);

/** « 25,5 % » for a rate with one decimal. */
export const formatRate = (rate) => (rate == null ? '—' : `${nf.format(rate)} %`);

/** The axis tick of a measure (« 12 k€ »). */
export const formatAxis = (measure, value) => {
  if (measure !== 'net') return nf.format(value);
  return Math.abs(value) >= 1000 ? `${nf.format(Math.round(value / 100) / 10)} k€` : `${nf.format(value)} €`;
};
