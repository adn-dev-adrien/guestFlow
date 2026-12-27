/**
 * ChequesToDepositAlert — home card « Chèques à déposer »: the cheques whose planned bank date has come and that the bank has not
 * credited, one line each (specs/payments/cheque-planned-bank-date.md rule 25).
 *
 * Self-contained like PaymentsReceivedAlert. Which cheques are due, their labels and where each one opens are the server's.
 * Renders nothing when there is none or the fetch fails.
 */
import React from 'react';
import { Box, Typography } from '@mui/material';
import { dashboardApi } from '../services/dashboardApi';
import PolledAlertList from './PolledAlertList';
import ReservationLinkLine from './ReservationLinkLine';
import { displayDateShort, formatCurrency } from '../utils/formatters';

const load = () => dashboardApi.getChequesToDeposit().then((payload) => ({ alerts: payload?.items }));

const renderCheque = (cheque, index) => (
  <ReservationLinkLine key={`${cheque.opens}-${index}`} to={cheque.opens || undefined} ariaLabel={`Ouvrir ${cheque.label}`} disabled={!cheque.opens}>
    <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1 }}>
      <Typography variant="subtitle2" sx={{ fontWeight: 700, minWidth: 0 }}>{cheque.label}</Typography>
      <Typography variant="subtitle2" sx={{ fontWeight: 700, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(cheque.amountCents / 100)}</Typography>
    </Box>
    <Typography variant="body2" color="text.secondary">
      {cheque.chequeNumber ? `Chèque n° ${cheque.chequeNumber} · ` : ''}Reçu le {displayDateShort(cheque.receivedDate)} · à déposer depuis le {displayDateShort(cheque.plannedBankDate)}
    </Typography>
  </ReservationLinkLine>
);

export default function ChequesToDepositAlert({ attention }) {
  return <PolledAlertList attention={attention} load={load} renderAlert={renderCheque} />;
}
