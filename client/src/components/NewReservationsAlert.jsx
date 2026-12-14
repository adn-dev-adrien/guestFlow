/**
 * NewReservationsAlert — Dashboard notification card listing every reservation created during the
 * last 24 hours, whatever its origin (specs/planning/dashboard-ical-new-reservations.md).
 *
 * Self-contained: fetches its own list on mount and every 5 minutes, so a reservation leaves the
 * card at the end of its 24 hours without a reload. Renders one `AttentionCard` with one
 * CLICKABLE row per reservation — or per session booked outside any stay (rules 11-14) — that navigates to the path the server wrote. Read-only — no
 * approve/reject/dismiss. Renders nothing when the list is empty, or on fetch error (a dashboard
 * card must never break the page). Mirrors the IcalCancellationAlert / IcalDateDriftAlert pattern.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Typography, Divider, Stack,
} from '@mui/material';
import { dashboardApi } from '../services/dashboardApi';
import AttentionCard from './AttentionCard';
import ReservationLinkLine from './ReservationLinkLine';
import { displayDateShort, displayWeekdayShort, relativeFromNow } from '../utils/formatters';

const REFRESH_MS = 5 * 60 * 1000;

export default function NewReservationsAlert({ attention }) {
  const [alerts, setAlerts] = useState([]);

  const refresh = useCallback(async () => {
    try {
      const payload = await dashboardApi.getNewReservations();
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
          <ReservationLinkLine key={alert.key} to={alert.to} clientName={alert.clientName}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              {alert.clientName}
              {alert.propertyName ? ` · ${alert.propertyName}` : ''}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {alert.kind === 'session' ? (
                <>
                  <strong>{displayWeekdayShort(alert.date)}</strong> · <strong>{alert.startTime} → {alert.endTime}</strong>
                  {alert.people != null ? ` · ${alert.people} pers.` : ''}
                </>
              ) : (
                <>Du <strong>{displayDateShort(alert.startDate)}</strong> au <strong>{displayDateShort(alert.endDate)}</strong></>
              )}
              {alert.platformLabel ? <> · Source : <strong>{alert.platformLabel}</strong></> : null}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Arrivée {relativeFromNow(alert.createdAt)}
            </Typography>
          </ReservationLinkLine>
        ))}
      </Stack>
    </AttentionCard>
  );
}
