/**
 * SasStayAppStep — the arrival SAS's « Mon séjour » step (specs/guest-app/guest-app.md rules 1, 9bis a; specs/sas/arrival-sas-rework.md rules 1-2).
 *
 * While the guest app is active and the lodging is in it, this step takes the place of the « Portail » step: the shared `AppLinkPanel`
 * on the stay's own link (the app opens on the stay: gate, booklet, shop, bath), and a discreet « QR du portail seul » that shows
 * today's gate step for a phone with weak coverage. The link and its QR come from the server; no validity line, no keypad fallback.
 *
 * Props:
 *   reservationId: number
 *   gateStep:      ReactNode  — the gate key's own step (gate-access), null when the stay has no key
 *
 * Contributed to the `sas.portal` slot with `leadsStep` (specs/plugins/plugins-phase-1-sdk.md rule 17).
 */
import React, { useMemo, useState } from 'react';
import { Button, Collapse, Stack } from '@mui/material';
import AppLinkPanel from './AppLinkPanel';
import { stayLinkSource } from './appLinkSources';

function GateFallback({ gateStep }) {
  const [open, setOpen] = useState(false);
  return (
    <Stack spacing={1} sx={{ alignItems: 'center', width: '100%' }}>
      <Button size="small" onClick={() => setOpen((value) => !value)} sx={{ minHeight: 44 }} aria-expanded={open}>
        {open ? 'Masquer le QR du portail' : 'QR du portail seul'}
      </Button>
      <Collapse in={open} sx={{ width: '100%' }} unmountOnExit>{gateStep}</Collapse>
    </Stack>
  );
}

export default function SasStayAppStep({ reservationId, gateStep = null }) {
  const source = useMemo(() => stayLinkSource(reservationId), [reservationId]);
  const fallback = gateStep ? ({ unavailable }) => (unavailable ? gateStep : <GateFallback gateStep={gateStep} />) : null;
  return <AppLinkPanel key={reservationId} source={source} fallback={fallback} />;
}
