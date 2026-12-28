/**
 * SasEvChargeStep — « Prise VE », the first page of the departure SAS while the stay pays for the garage socket
 * (specs/guest-app/guest-app-ev-charging.md rule 12).
 *
 * The charge in progress as the server words it (`evCharge`: kWh, amount, start). « Arrêter et facturer » closes the charge, writes its line
 * on the stay, then the SAS data is read again (`onRefresh`). The step stays in the wizard for the rest of the dialog session in a done state
 * (`value.done`: « Facturé · 23,4 kWh · 8,19 € », « Rien consommé », and the server's notes — a flag, what to enter by hand), so « Suivant » goes on
 * to the other pages and the recap shows the line. The server refuses the departure commit while the charge is active, so the step cannot be skipped.
 *
 * Props: `data` (`pluginData['guest-app']` of the SAS, `{ evCharge }`), `value` / `onChange` (the done state), `onRefresh` (reads the SAS data and the recap again).
 */
import React, { useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Stack, Typography,
} from '@mui/material';
import guestAppApi from './guestAppApi';

export default function SasEvChargeStep({
  data, value, onChange, onRefresh,
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const charge = data && data.evCharge;
  const done = value && value.done;
  if (done) {
    return (
      <Stack spacing={1} sx={{ p: { xs: 1.5, sm: 2 } }}>
        <Alert severity={done.notes.length ? 'warning' : 'success'}>{[done.summary, ...done.notes].join(' · ')}</Alert>
      </Stack>
    );
  }
  if (!charge) return null;

  const stop = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await guestAppApi.setEvPayer(null, { expectedPayerId: charge.reservationId });
      if (onChange) onChange({ done: { summary: (out && out.summary) || 'Charge arrêtée', notes: (out && out.notes) || [] } });
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError(err.message || 'La recharge n’a pas pu être arrêtée.');
      // Another stay pays now: this one has nothing left to stop, the SAS data says so.
      if (err.code === 'EV_PAYER_CHANGED' && onRefresh) await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing={2} sx={{ p: { xs: 1.5, sm: 2 } }}>
      <Box>
        <Typography variant="subtitle1" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {`Charge en cours · ${charge.energyLabel} · ${charge.amountLabel}`}
        </Typography>
        <Typography variant="body2" color="text.secondary">{`${charge.sinceLabel} · ${charge.priceLabel}`}</Typography>
      </Box>
      <Typography variant="body2">
        La recharge est arrêtée et ajoutée à la note du séjour avant le départ.
      </Typography>
      {error && <Alert severity="error">{error}</Alert>}
      <Button
        variant="contained"
        disabled={busy}
        onClick={stop}
        startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
        sx={{ minHeight: 44, alignSelf: { sm: 'flex-start' } }}
      >
        Arrêter et facturer
      </Button>
    </Stack>
  );
}
