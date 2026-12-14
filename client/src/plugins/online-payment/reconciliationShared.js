// Display helpers of the bank reconciliation (specs/accounting/qonto-bank-reconciliation.md §6). Every amount,
// state and wording comes from the server; this only formats cents for the eye.
import { formatCurrency } from '../sdk';

export const money = (cents) => formatCurrency(Number(cents) / 100);

/**
 * The props that make a whole row a link to `opens` (rules 10-12 of specs/accounting/reconciliation-row-opens-fiche.md): click, Enter and
 * Space on the row itself open it; a click on a control inside (button, link, summary) or anywhere in its actions zone (`data-row-actions`: a disabled MUI button
 * lets the click through to what is under it) does its own thing and never navigates.
 * A row with no target gets nothing: no pointer, no focus stop.
 */
export function openRowProps(opens, go, label) {
  if (!opens) return {};
  const insideControl = (event) => {
    const control = event.target.closest && event.target.closest('button, a, summary, input, [data-row-actions]');
    return Boolean(control) && control !== event.currentTarget && event.currentTarget.contains(control);
  };
  return {
    role: 'link',
    tabIndex: 0,
    'aria-label': label,
    onClick: (event) => { if (!insideControl(event)) go(opens); },
    onKeyDown: (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
        event.preventDefault();
        go(opens);
      }
    },
  };
}

/** The styles of a row that opens: pointer, hover tint from the theme, keyboard focus ring. */
export const OPENABLE_ROW_SX = {
  cursor: 'pointer',
  '&:hover': { bgcolor: 'action.hover' },
  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
};

export const CONFIDENCE_STATUS = { sur: 'success', probable: 'info', verifier: 'warning' };

/** « 460,00 » or « 460.5 » → cents, or null when it is not a plain amount (comma or dot, 2 decimals max). A trailing separator
 * (« 100, », being typed) reads as the whole amount, so the field never flashes « — » for one keystroke (loop t25). */
export function parseEuroInput(text) {
  const v = String(text ?? '').replace(/[\s€]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{0,2})?$/.test(v)) return null;
  const [int, dec = ''] = v.split('.');
  return Number(int) * 100 + Number(dec.padEnd(2, '0'));
}

/** « 12345 » cents → « 123,45 », the value an amount field starts with. */
export const centsToInput = (cents) => {
  const n = Math.max(0, Math.round(Number(cents) || 0));
  return `${Math.floor(n / 100)},${String(n % 100).padStart(2, '0')}`;
};

export const lastReadLabel = (iso) => {
  if (!iso) return 'Compte pas encore lu';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Compte pas encore lu';
  const pad = (n) => String(n).padStart(2, '0');
  return `Lu le ${pad(d.getDate())}/${pad(d.getMonth() + 1)} à ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const readFailureLabel = (lastError) => {
  if (!lastError) return null;
  const d = new Date(lastError.at);
  const pad = (n) => String(n).padStart(2, '0');
  const when = Number.isNaN(d.getTime()) ? '' : ` le ${pad(d.getDate())}/${pad(d.getMonth() + 1)} à ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `Lecture du compte impossible${when} · ${lastError.message}`;
};

/** « Heading (label) » of a receipt covered by the same credit; the label alone for an anonymous sale (no doubled label). */
export const coveredLabel = (c) => (c.clientHeading ? `${c.clientHeading} (${c.label})` : c.label);

/** The names of the stays of a group proposal, by `reservationId|ledgerKey`, for the shares dialog. */
export const shareLabels = (item) => {
  const labels = { [`${item.reservation.id == null ? 0 : item.reservation.id}|${item.ledgerKey}`]: `${item.clientHeading ? `${item.clientHeading} · ` : ''}${item.label}` };
  (item.proposal ? item.proposal.alsoCovers : []).forEach((c) => { labels[`${c.reservationId}|${c.ledgerKey}`] = `${c.clientHeading ? `${c.clientHeading} · ` : ''}${c.label}`; });
  return labels;
};
