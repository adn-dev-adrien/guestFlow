/**
 * TapToPayBlock — what rides under a chosen « CB »: the amount to collect, the account, the button opening the card-reading
 * phone app, then « Paiement accepté ? » (specs/sas/sas-card-opens-tap-to-pay.md). The app answers nothing: the answer is the
 * operator's, held by the caller. Draws nothing off an iPhone (the only device measured) or without an amount.
 *
 * Props:
 *   url          the address opening the app
 *   accountName  the account the app opens on
 *   amount       euros, as the server computed it
 *   answer       null | 'waiting' | 'accepted'
 *   onAnswer     ('waiting' | 'accepted') => void
 *   onRefuse     () => void — « Non »
 *   disabled     boolean — the amount is being recomputed or could not be: « — », nothing to open
 */
import React from 'react';
import { Button, Stack, Typography } from '@mui/material';
import { formatCurrency } from '../../utils/formatters';

export default function TapToPayBlock({ url, accountName, amount, answer = null, onAnswer, onRefuse, disabled = false }) {
  if (!/iPhone/.test(navigator.userAgent) || !(amount > 0)) return null;
  if (answer === 'accepted') {
    return <Typography variant="body1" role="status" color="success.main" sx={{ fontWeight: 700 }}>Paiement accepté · {formatCurrency(amount)}</Typography>;
  }
  if (answer === 'waiting') {
    return (
      <Stack spacing={1} role="group" aria-label="Paiement accepté ?">
        <Typography variant="body1" sx={{ fontWeight: 700 }}>Paiement de {formatCurrency(amount)} accepté ?</Typography>
        <Typography variant="body2" color="text.secondary">Compte {accountName}</Typography>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" sx={{ flex: 1, minHeight: 44 }} onClick={() => onAnswer('accepted')}>Oui</Button>
          <Button variant="outlined" color="inherit" sx={{ flex: 1, minHeight: 44 }} onClick={onRefuse}>Non</Button>
        </Stack>
      </Stack>
    );
  }
  return (
    <Stack spacing={1}>
      <Typography variant="body2" color="text.secondary">À encaisser sur le compte {accountName}</Typography>
      <Typography variant="body1" sx={{ fontWeight: 700, fontSize: '1.75rem', fontVariantNumeric: 'tabular-nums' }}>{disabled ? '—' : formatCurrency(amount)}</Typography>
      {/* The question replaces the link only after the tap has navigated: a link removed during its own click opens nothing. */}
      <Button variant="outlined" fullWidth href={disabled ? undefined : url} disabled={disabled} sx={{ minHeight: 44 }} onClick={() => setTimeout(() => onAnswer('waiting'), 0)}>
        Ouvrir Tap to Pay
      </Button>
    </Stack>
  );
}
