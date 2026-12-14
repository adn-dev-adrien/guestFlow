/**
 * DevisConfirmedAlert — home card « Devis confirmés »: the devis a payment turned into a reservation during the last 7 days, one clickable line each
 * (specs/payments/quote-full-or-installments.md rule 20). Self-contained like PaymentsReceivedAlert: the lines arrive ready to render, a line opens the new
 * reservation; nothing when the list is empty or the fetch fails.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Divider, Stack, Typography } from '@mui/material';
import { dashboardApi } from '../services/dashboardApi';
import AttentionCard from './AttentionCard';
import ReservationLinkLine from './ReservationLinkLine';

const REFRESH_MS = 5 * 60 * 1000;

export default function DevisConfirmedAlert({ attention }) {
  const [alerts, setAlerts] = useState([]);

  const refresh = useCallback(async () => {
    try {
      const payload = await dashboardApi.getDevisConfirmed();
      setAlerts(Array.isArray(payload?.alerts) ? payload.alerts : []);
    } catch {
      setAlerts([]);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  if (alerts.length === 0) return null;

  return (
    <AttentionCard attention={attention}>
      <Stack divider={<Divider flexItem />} spacing={0.5}>
        {alerts.map((alert) => (
          <ReservationLinkLine key={alert.devisId} reservationId={alert.reservationId} ariaLabel={`Ouvrir la réservation du devis ${alert.devisNumber}`}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{alert.sentence}</Typography>
            <Typography variant="caption" color="text.secondary">{alert.whenLabel}</Typography>
          </ReservationLinkLine>
        ))}
      </Stack>
    </AttentionCard>
  );
}
