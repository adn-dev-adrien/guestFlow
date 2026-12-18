/**
 * PolledAlertList — a home `AttentionCard` fed by one read-only endpoint: it loads `{ alerts }` on mount and every
 * 5 minutes, draws one divided row per alert, and renders nothing when the list is empty or the fetch fails (a home
 * card never breaks the page).
 *
 * Props:
 *  - attention: the `AttentionCard` tone / entry data passed through as is.
 *  - load: stable async function returning `{ alerts }` (a `dashboardApi` method).
 *  - renderAlert(alert, index): the keyed row element of one alert.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Divider, Stack } from '@mui/material';
import AttentionCard from './AttentionCard';

const REFRESH_MS = 5 * 60 * 1000;

export default function PolledAlertList({ attention, load, renderAlert }) {
  const [alerts, setAlerts] = useState([]);

  const refresh = useCallback(async () => {
    try {
      const payload = await load();
      setAlerts(Array.isArray(payload?.alerts) ? payload.alerts : []);
    } catch {
      setAlerts([]);
    }
  }, [load]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  if (alerts.length === 0) return null;

  return (
    <AttentionCard attention={attention}>
      <Stack divider={<Divider flexItem />} spacing={0.5}>
        {alerts.map(renderAlert)}
      </Stack>
    </AttentionCard>
  );
}
