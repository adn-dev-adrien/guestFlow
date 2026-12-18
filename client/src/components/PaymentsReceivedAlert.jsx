/**
 * PaymentsReceivedAlert — home card « Paiements reçus »: the online payments recorded on a stay during the last
 * 24 hours, one clickable line per payment (specs/payments/online-payment-notices.md rule 5).
 *
 * Self-contained like NewReservationsAlert: fetches its list on mount and every 5 minutes. The lines arrive
 * ready to render (guest, bucket, amount, time — all written by the server); a line opens the fiche. Renders
 * nothing when the list is empty or the fetch fails (a home card never breaks the page).
 */
import React from 'react';
import { Box, Typography } from '@mui/material';
import { dashboardApi } from '../services/dashboardApi';
import PolledAlertList from './PolledAlertList';
import ReservationLinkLine from './ReservationLinkLine';

const renderAlert = (alert, index) => (
  <ReservationLinkLine key={`${alert.reservationId}-${index}`} reservationId={alert.reservationId} clientName={alert.clientName}>
    <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1 }}>
      <Typography variant="subtitle2" sx={{ fontWeight: 700, minWidth: 0 }}>{alert.clientName}</Typography>
      <Typography variant="subtitle2" sx={{ fontWeight: 700, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{alert.amountLabel}</Typography>
    </Box>
    <Typography variant="body2" color="text.secondary">
      {alert.bucketLabel}
      {alert.propertyName ? ` · ${alert.propertyName}` : ''}
    </Typography>
    <Typography variant="caption" color="text.secondary">{alert.whenLabel}</Typography>
  </ReservationLinkLine>
);

export default function PaymentsReceivedAlert({ attention }) {
  return <PolledAlertList attention={attention} load={dashboardApi.getPaymentsReceived} renderAlert={renderAlert} />;
}
