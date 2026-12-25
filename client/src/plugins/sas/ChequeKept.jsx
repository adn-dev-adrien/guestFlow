/**
 * ChequeKept — the part of a SAS a recorded cheque already paid (specs/payments/cheque-planned-bank-date.md rule 10): read-only, the fiche
 * corrects it.
 *
 * Props:
 *   cheque   `{ plannedBankDate, chequeNumber, amount, lines? }` as the server serves it; `lines`: one `{ plannedBankDate, chequeNumber, amount }` per cheque when several
 */
import { Box, Typography } from '@mui/material';
import { displayDate, formatCurrency, CHEQUE_TEXTS } from '../sdk';

// A payment in several methods whose cheque went to the stay: this block was paid by the rest of it.
const lineText = ({ amount, plannedBankDate, chequeNumber }) => (amount > 0
  ? [chequeNumber ? `${CHEQUE_TEXTS.choice} n° ${chequeNumber}` : CHEQUE_TEXTS.choice, formatCurrency(amount), plannedBankDate && `${CHEQUE_TEXTS.label.toLowerCase()} ${displayDate(plannedBankDate)}`].filter(Boolean).join(' · ')
  : 'Réglé avec le séjour');

export default function ChequeKept({ cheque }) {
  return (
    <Box data-testid="cheque-kept">
      {(cheque.lines || [cheque]).map((line, index) => (
        <Typography key={index} variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{lineText(line)}</Typography>
      ))}
      <Typography variant="body2" color="text.secondary">{CHEQUE_TEXTS.recorded}</Typography>
    </Box>
  );
}
