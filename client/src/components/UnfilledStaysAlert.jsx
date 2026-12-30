/**
 * UnfilledStaysAlert — content of the home's « Réservations à compléter » subject: the iCal stays nobody filled an hour
 * after the calendar brought them (specs/platforms/mail-intake-on-ical-arrival.md rules 9-10). One line per stay, opening
 * its fiche; after 24 hours (`canAcknowledge`) « Vu » removes it for good. Renders nothing when the list is empty or the
 * fetch fails.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Box, Button, Divider, Stack, Typography } from '@mui/material';
import { dashboardApi } from '../services/dashboardApi';
import AttentionCard from './AttentionCard';
import ReservationLinkLine from './ReservationLinkLine';
import { displayDateShort } from '../utils/formatters';

export default function UnfilledStaysAlert({ attention }) {
  const [items, setItems] = useState([]);
  const [busyId, setBusyId] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const payload = await dashboardApi.getUnfilledStays();
      setItems(Array.isArray(payload?.items) ? payload.items : []);
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const acknowledge = async (id) => {
    setBusyId(id);
    try {
      await dashboardApi.acknowledgeUnfilledStay(id);
      setItems((rows) => rows.filter((r) => r.reservationId !== id));
    } catch {
      await refresh();
    } finally {
      setBusyId(null);
    }
  };

  if (items.length === 0) return null;

  return (
    <AttentionCard attention={attention}>
      <Stack divider={<Divider flexItem />} spacing={0.5}>
        {items.map((item) => {
          const line = [item.platform, item.propertyName, `${displayDateShort(item.startDate)} → ${displayDateShort(item.endDate)}`]
            .filter(Boolean).join(' · ');
          return (
            <Box key={item.reservationId}>
              <ReservationLinkLine reservationId={item.reservationId} ariaLabel={`Ouvrir la fiche : ${line}`}>
                <Typography variant="body2">{line} — {item.canAcknowledge ? 'aucun mail reçu en 24 h' : 'aucun mail trouvé'}</Typography>
              </ReservationLinkLine>
              {item.canAcknowledge && (
                <Button
                  size="small"
                  variant="outlined"
                  color="inherit"
                  disabled={busyId === item.reservationId}
                  onClick={() => acknowledge(item.reservationId)}
                  aria-label={`Vu : ${line}`}
                  sx={{ minHeight: 44, minWidth: 64, mb: 0.5, textTransform: 'none' }}
                >
                  Vu
                </Button>
              )}
            </Box>
          );
        })}
      </Stack>
    </AttentionCard>
  );
}
