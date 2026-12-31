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
import React from 'react';
import { Box, Typography } from '@mui/material';
import { dashboardApi } from '../services/dashboardApi';
import PolledAlertList from './PolledAlertList';
import PrepaidBadges from './PrepaidBadges';
import ReservationLinkLine from './ReservationLinkLine';
import StatusBadge from './StatusBadge';
import { displayDateShort, displayWeekdayShort, relativeFromNow } from '../utils/formatters';

const labelOf = (alert) => [`Ouvrir la fiche de ${alert.clientName}`, alert.amountLabel, alert.status?.label].filter(Boolean).join(', ');

const renderAlert = (alert) => (
  <ReservationLinkLine key={alert.key} to={alert.to} ariaLabel={labelOf(alert)}>
    <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1 }}>
      <Typography variant="subtitle2" sx={{ fontWeight: 700, minWidth: 0 }}>
        {alert.clientName}
        {alert.propertyName ? ` · ${alert.propertyName}` : ''}
      </Typography>
      {alert.amountLabel && (
        <Typography variant="subtitle2" sx={{ fontWeight: 700, flexShrink: 0, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{alert.amountLabel}</Typography>
      )}
    </Box>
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
    {alert.prepaid && alert.prepaid.length > 0 && (
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, my: 0.5 }}><PrepaidBadges prepaid={alert.prepaid} /></Box>
    )}
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1, rowGap: 0.5 }}>
      {alert.status && <StatusBadge status={alert.status.tone} label={alert.status.label} />}
      <Typography variant="caption" color="text.secondary">
        Arrivée {relativeFromNow(alert.createdAt)}
      </Typography>
    </Box>
  </ReservationLinkLine>
);

export default function NewReservationsAlert({ attention }) {
  return <PolledAlertList attention={attention} load={dashboardApi.getNewReservations} renderAlert={renderAlert} />;
}
