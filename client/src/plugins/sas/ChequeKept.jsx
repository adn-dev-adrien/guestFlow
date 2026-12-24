/**
 * ChequeKept — the part of a SAS a recorded cheque already paid (specs/payments/cheque-planned-bank-date.md rule 10): read-only, the fiche
 * corrects it.
 *
 * Props:
 *   cheque   `{ plannedBankDate, amount }` as the server serves it
 */
import { Box, Typography } from '@mui/material';
import { displayDate, formatCurrency, CHEQUE_TEXTS } from '../sdk';

export default function ChequeKept({ cheque }) {
  return (
    <Box data-testid="cheque-kept">
      <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
        {CHEQUE_TEXTS.choice} · {formatCurrency(cheque.amount)}
        {cheque.plannedBankDate ? ` · ${CHEQUE_TEXTS.label.toLowerCase()} ${displayDate(cheque.plannedBankDate)}` : ''}
      </Typography>
      <Typography variant="body2" color="text.secondary">{CHEQUE_TEXTS.recorded}</Typography>
    </Box>
  );
}
