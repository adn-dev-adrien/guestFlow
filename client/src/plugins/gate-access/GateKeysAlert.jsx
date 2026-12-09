/**
 * GateKeysAlert — Dashboard alert of the Sowel gate-keys connector
 * (specs/guest-app/gate-access-sowel-connector.md §3.3 rules 13, 16, 17).
 *
 * One row per key Sowel could not create or revoke — « R-2026-041 · Marie », the reason under it —
 * and one row when Sowel has not read the list for more than 3 hours. A click on a failure opens the
 * reservation. Nothing is dismissible: a row leaves when Sowel reports a success, when the stay ends,
 * or when Sowel reads again.
 *
 * Renders nothing when there is nothing to say, or on fetch error (a dashboard card must never
 * break the page). Pinned above the day on the home, title and count from the server
 * (specs/planning/shell-and-home-day-first.md rules 3, 6), drawn by `AttentionCard`.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Box, Divider, Stack, Typography,
} from '@mui/material';
import { api, AttentionCard, ReservationLinkLine } from '../sdk';

function formatDateTime(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'Europe/Paris', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

const rowSx = {
  display: 'flex', alignItems: 'center', gap: 1,
  borderRadius: 1, px: 1, py: 1, mx: -1, minHeight: 44,
};

export default function GateKeysAlert({ attention }) {
  const [failures, setFailures] = useState([]);
  const [stale, setStale] = useState(null);
  // The list could not be read: the server says so in the pinned card (« Lecture des clés
  // impossible », specs/planning/shell-and-home-day-first.md rule 20) — draw that card rather than nothing.
  const [unreadable, setUnreadable] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const payload = await api.getGateKeysAlerts();
      setFailures(Array.isArray(payload?.failures) ? payload.failures : []);
      setStale(payload?.stale ? { lastReadAt: payload.lastReadAt || null } : null);
      setUnreadable(false);
    } catch {
      setFailures([]);
      setStale(null);
      setUnreadable(true);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  if (unreadable) return <AttentionCard attention={attention} />;
  if (failures.length === 0 && !stale) return null;

  return (
    <AttentionCard attention={attention}>
      <Stack divider={<Divider flexItem />} spacing={0.5}>
        {stale ? (
          <Box sx={rowSx}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                Sowel ne lit plus les clés
                {stale.lastReadAt ? ` depuis le ${formatDateTime(stale.lastReadAt)}` : ''}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Les séjours à venir n&apos;auront pas de clé tant que Sowel ne relit pas la liste.
              </Typography>
            </Box>
          </Box>
        ) : null}
        {failures.map((failure) => (
          <ReservationLinkLine key={failure.reservationId} reservationId={failure.reservationId} to={failure.to} clientName={failure.name} disabled={!failure.exists}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              {failure.name} — {failure.title}
            </Typography>
            <Typography variant="body2" color="text.secondary">{failure.reason}</Typography>
          </ReservationLinkLine>
        ))}
      </Stack>
    </AttentionCard>
  );
}
