/**
 * Building blocks shared by the SAS reservation dialog and its step renderers: the quantity stepper, the
 * recap preview error, the step metadata and the constants they read.
 */

import { useLayoutEffect, useRef } from 'react';
import { Button, Box, Typography, Stack, TextField } from '@mui/material';
import { alpha } from '@mui/material/styles';

// French display for stepper values: integers as-is, halves with a comma (« 1,5 »).
function formatStepperValue(value) {
  return Number.isInteger(value) ? String(value) : String(value).replace('.', ',');
}

// Stepper for a labelled breakfast item (icon + label, no price). `step` defaults to 1
// (integer counts); bread uses 0.5 (half-baguette steps — spec sas-breakfast-bread-and-push.md).
// Module-level so it keeps a stable identity across parent re-renders (an inline component
// would remount on every keystroke/click and detach its DOM nodes mid-interaction).
function CountStepper({ icon, label, value, onChange, step = 1, min = 0, max = null }) {
  const snap = (v) => {
    const snapped = Math.max(min, Math.round((Number(v) || 0) / step) * step);
    return max != null ? Math.min(max, snapped) : snapped;
  };
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', py: 0.5 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
        {icon}
        <Typography variant="body2" sx={{ fontWeight: 600 }}>{label}</Typography>
      </Stack>
      <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
        <Button size="small" variant="outlined" onClick={() => onChange(snap(value - step))} disabled={value <= min} sx={{ minWidth: 36 }}>−</Button>
        <TextField value={formatStepperValue(value)} onChange={(e) => onChange(snap(String(e.target.value).replace(',', '.')))} size="small" sx={{ width: 56 }} slotProps={{ htmlInput: { style: { textAlign: 'center' } } }} />
        <Button size="small" variant="outlined" onClick={() => onChange(snap(value + step))} disabled={max != null && value >= max} sx={{ minWidth: 36 }}>+</Button>
      </Stack>
    </Stack>
  );
}

// specs/sas/sas-arrival-total-server-side.md rule 21 — the arrival recap could not be priced. Said, never
// hidden: no reachable server → « Total indisponible » + « Réessayer »; a plugin refusing the draft
// (409, e.g. a slot taken meanwhile) → its reason + the way back to its step.
const RECAP_REFUSALS = {
  SLOT_CONFLICT: 'Ce créneau n’est plus libre.',
};

// Refusals whose reason the server words: retrying sends the same draft, so only that reason is said. Rule 29 (a refused
// count); recall-unpaid-arrival-complement-at-checkout rule 11 and sas-breakfast-and-catering-upsell rule 17 (audit R26 H1:
// an end-of-stay complement collected elsewhere takes no charge nor sale).
const saidByTheServer = (error) => error?.error === 'INVALID_QUANTITY' || error?.code === 'END_OF_STAY_ALREADY_COLLECTED';

function RecapPreviewError({ error, onRetry, onBack, unavailable = 'Total indisponible : pas de réponse du serveur.' }) {
  // Loop t22 UI22-3 — the failure disables the page's money buttons: if one of them held the focus, the way out takes it.
  const action = useRef(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (action.current && (!active || active === document.body || active.disabled)) action.current.focus({ preventScroll: true });
  }, []);
  if (saidByTheServer(error)) {
    return (
      <Box role="alert" sx={(t) => ({ bgcolor: alpha(t.palette.error.main, 0.08), color: 'error.dark', borderRadius: 1.5, px: 1.5, py: 1 })}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>{error.message}</Typography>
      </Box>
    );
  }
  const refused = Number(error?.status) === 409;
  return (
    <Box role="alert" sx={(t) => ({ bgcolor: alpha(t.palette.error.main, 0.08), color: 'error.dark', borderRadius: 1.5, px: 1.5, py: 0.5 })}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {refused ? (RECAP_REFUSALS[error?.error] || 'Le récapitulatif est refusé.') : unavailable}
        </Typography>
        <Stack direction="row" spacing={0.5}>
          <Button ref={action} size="small" color="inherit" onClick={refused ? onBack : onRetry} sx={{ minHeight: 44 }}>
            {refused ? 'Revenir à l’étape' : 'Réessayer'}
          </Button>
        </Stack>
      </Stack>
    </Box>
  );
}

export { RecapPreviewError, CountStepper, saidByTheServer, RECAP_REFUSALS, formatStepperValue };
