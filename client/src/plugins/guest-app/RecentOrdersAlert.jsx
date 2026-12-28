/**
 * RecentOrdersAlert — the home's « Commandes clients » card: the orders that pushed to the staff during the last 24 hours
 * (specs/guest-app/guest-app.md rule 44bis). Read-only; each row opens the page of its push, written by the server.
 */
import React from 'react';
import { Typography } from '@mui/material';
import { PolledAlertList, ReservationLinkLine, relativeFromNow } from '../sdk';
import guestAppApi from './guestAppApi';

const renderAlert = (alert) => (
  <ReservationLinkLine key={alert.key} to={alert.to} clientName={alert.clientName}>
    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
      {alert.clientName}
      {alert.propertyName ? ` · ${alert.propertyName}` : ''}
    </Typography>
    <Typography variant="body2" color="text.secondary">{alert.linesLabel}</Typography>
    <Typography variant="caption" color="text.secondary">Commandée {relativeFromNow(alert.createdAt)}</Typography>
  </ReservationLinkLine>
);

export default function RecentOrdersAlert({ attention }) {
  return <PolledAlertList attention={attention} load={guestAppApi.getRecentOrders} renderAlert={renderAlert} />;
}
