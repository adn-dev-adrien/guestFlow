/**
 * DevisConfirmedAlert — home card « Devis confirmés »: the devis a payment turned into a reservation during the last 7 days, one clickable line each
 * (specs/payments/quote-full-or-installments.md rule 20). Self-contained like PaymentsReceivedAlert: the lines arrive ready to render, a line opens the new
 * reservation; nothing when the list is empty or the fetch fails.
 */
import React from 'react';
import { Typography } from '@mui/material';
import { dashboardApi } from '../services/dashboardApi';
import PolledAlertList from './PolledAlertList';
import ReservationLinkLine from './ReservationLinkLine';

const renderAlert = (alert) => (
  <ReservationLinkLine key={alert.devisId} reservationId={alert.reservationId} ariaLabel={`Ouvrir la réservation du devis ${alert.devisNumber}`}>
    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{alert.sentence}</Typography>
    <Typography variant="caption" color="text.secondary">{alert.whenLabel}</Typography>
  </ReservationLinkLine>
);

export default function DevisConfirmedAlert({ attention }) {
  return <PolledAlertList attention={attention} load={dashboardApi.getDevisConfirmed} renderAlert={renderAlert} />;
}
