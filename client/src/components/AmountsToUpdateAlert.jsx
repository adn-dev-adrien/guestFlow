/**
 * AmountsToUpdateAlert — content of the home's « Montants à mettre à jour » subject: the stays whose dates a platform
 * changed and whose platform amounts are still to update (specs/platforms/ical-date-change-auto-approval.md rule 11).
 *
 * One row per stay: client · logement, old → new dates, then « Ouvrir sur <plateforme> » (only when a plugin knows the
 * platform link), « Voir la fiche » and « Montants à jour », which closes the row by hand. Optimistic: the row leaves
 * at once and returns when the server refuses.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Box, Typography, Button, Divider, Stack,
} from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import CheckIcon from '@mui/icons-material/Check';
import { Link as RouterLink } from 'react-router';
import { dashboardApi } from '../services/dashboardApi';
import AttentionCard from './AttentionCard';
import ReservationLinkLine from './ReservationLinkLine';
import { displayDateShort } from '../utils/formatters';

export default function AmountsToUpdateAlert({ attention }) {
  const [items, setItems] = useState([]);
  const [busyId, setBusyId] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const payload = await dashboardApi.getAmountsToUpdate();
      setItems(Array.isArray(payload?.items) ? payload.items : []);
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const handleDone = useCallback(async (item) => {
    const previous = items;
    setBusyId(item.reservationId);
    setItems((rows) => rows.filter((r) => r.reservationId !== item.reservationId));
    try {
      await dashboardApi.markAmountsToUpdateDone(item.reservationId);
    } catch {
      setItems(previous);
    } finally {
      setBusyId(null);
    }
  }, [items]);

  if (items.length === 0) return null;

  return (
    <AttentionCard attention={attention}>
      <Stack divider={<Divider flexItem />} spacing={1.5}>
        {items.map((item) => (
          <Box key={item.reservationId}>
            <ReservationLinkLine reservationId={item.reservationId} clientName={item.clientName}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                {item.clientName}
                {item.propertyName ? ` · ${item.propertyName}` : ''}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {displayDateShort(item.previousStartDate)} → {displayDateShort(item.previousEndDate)} devient{' '}
                <strong>{displayDateShort(item.startDate)} → {displayDateShort(item.endDate)}</strong>
              </Typography>
            </ReservationLinkLine>
            <Box sx={{ mt: 1, display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1 }}>
              {item.platformUrl && (
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<OpenInNewIcon />}
                  component="a"
                  href={item.platformUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  sx={{ minHeight: 44 }}
                >
                  Ouvrir sur {item.platformLabel || 'la plateforme'}
                </Button>
              )}
              <Button size="small" variant="outlined" component={RouterLink} to={`/reservations/${item.reservationId}`} sx={{ minHeight: 44 }}>
                Voir la fiche
              </Button>
              <Button
                size="small"
                variant="contained"
                color="success"
                startIcon={<CheckIcon />}
                onClick={() => handleDone(item)}
                disabled={busyId === item.reservationId}
                sx={{ minHeight: 44 }}
              >
                Montants à jour
              </Button>
            </Box>
          </Box>
        ))}
      </Stack>
    </AttentionCard>
  );
}
