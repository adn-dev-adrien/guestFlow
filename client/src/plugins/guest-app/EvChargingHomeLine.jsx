/**
 * EvChargingHomeLine — the « Prise VE » line of the home (specs/guest-app/guest-app-ev-charging.md rules 4, 13b), a `dashboard.status`
 * contribution: who the garage socket bills, its figures and one action opening `EvChargingDialog`.
 *
 * Drawn only when a stay in residence can pay or a guest is the payer. The staff push opens the home with `?prise-ve=1`: the dialog
 * opens, and the parameter is removed when it closes.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Box, Button, Card, CardContent, Typography } from '@mui/material';
import EvStationOutlinedIcon from '@mui/icons-material/EvStationOutlined';
import { ErrorAlert } from '../sdk';
import EvChargingDialog from './EvChargingDialog';
import useEvCharging from './useEvCharging';

const PARAM = 'prise-ve';

export default function EvChargingHomeLine() {
  const { view, error, reload } = useEvCharging();
  const [searchParams, setSearchParams] = useSearchParams();
  const [open, setOpen] = useState(false);
  const asked = searchParams.get(PARAM) === '1';
  const relevant = Boolean(view && view.configured && (view.payer || view.candidates.length > 0));

  const clearParam = useCallback(() => {
    const next = new URLSearchParams(searchParams);
    next.delete(PARAM);
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const known = Boolean(view);
  useEffect(() => {
    if (!asked || !known) return;
    if (relevant) setOpen(true);
    else if (!open) clearParam();
  }, [asked, known, relevant]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => {
    setOpen(false);
    if (asked) clearParam();
    reload();
  };

  if (!view) return error ? <ErrorAlert message="Impossible de lire la prise VE." onRetry={reload} sx={{ mb: 2 }} /> : null;

  const { payer, socket } = view;
  const details = relevant && [payer && payer.energyLabel, payer && payer.amountLabel, socket.stateLabel].filter(Boolean).join(' · ');
  return (
    <>
      {relevant && (
        <Card component="section" aria-label="Prise VE" sx={{ mb: 2 }}>
          <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: { xs: 1.5, sm: 2 }, '&:last-child': { pb: { xs: 1.5, sm: 2 } } }}>
            <EvStationOutlinedIcon sx={{ color: socket.vehicle === 'charging' && !socket.silent ? 'success.main' : 'text.secondary' }} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" color="text.secondary">Prise VE</Typography>
              <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                {payer ? `${payer.guestName} · ${payer.lodgingName}` : view.ownerLabel}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{details}</Typography>
            </Box>
            <Button onClick={() => setOpen(true)} sx={{ minHeight: 44, flexShrink: 0 }}>
              {payer ? 'Changer' : 'Facturer un séjour'}
            </Button>
          </CardContent>
        </Card>
      )}
      {open && <EvChargingDialog open onClose={close} onChanged={reload} />}
    </>
  );
}
