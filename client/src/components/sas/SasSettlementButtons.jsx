/**
 * SasSettlementButtons — the settlement choice of a SAS payment (specs/sas/sas-recap-payment-buttons.md): « CB / Chèque » (collected, normal accounting), « Payé en liquide »
 * (internal till, outside accounting) and, with `showDefer`, the third button that leaves the amount owed. A single-select set: clicking the active one again falls back to
 * the default (`defer` when it is offered, else nothing).
 *
 * Props:
 *   value        'card' | 'cash' | 'pending' | 'defer' | 'end' | null
 *   onChange     (mode) => void
 *   showDefer    boolean — draw the third button
 *   deferLabel   its wording: « En fin de séjour » on a complement, « Pas maintenant » on a stay or a session
 *   showPending  boolean — draw « En attente » before the defer button: the guest settles during the stay (specs/sas/arrival-sas-rework.md rule 6)
 *   pendingLabel its wording
 *   showEnd      boolean — draw the fourth button, « En fin de séance » (the arrival complement is deferred to the departure, specs/sas/defer-arrival-complement-to-checkout.md)
 *   endLabel     its wording
 *   disabled     boolean
 *   children     what rides under the buttons — the « Envoyer un lien de paiement » block (specs/resources/outside-booking-fiche-page.md rule 34)
 */
import React from 'react';
import { Button, Stack } from '@mui/material';

export default function SasSettlementButtons({
  value, onChange, showDefer, deferLabel = 'En fin de séjour', showPending = false, pendingLabel = 'En attente', showEnd = false, endLabel = 'En fin de séance', disabled = false, children = null,
}) {
  const optButton = (key, label) => (
    <Button
      variant={value === key ? 'contained' : 'outlined'}
      color={key === 'defer' || key === 'end' || key === 'pending' ? 'inherit' : 'primary'}
      disabled={disabled}
      onClick={() => onChange(value === key ? (showDefer ? 'defer' : null) : key)}
      sx={{ flex: 1, minHeight: 44 }}
    >
      {label}
    </Button>
  );
  const row = (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ width: '100%' }}>
      {optButton('card', 'CB / Chèque')}
      {optButton('cash', 'Payé en liquide')}
      {showPending && optButton('pending', pendingLabel)}
      {showDefer && optButton('defer', deferLabel)}
      {showEnd && optButton('end', endLabel)}
    </Stack>
  );
  if (!children) return row;
  return <Stack spacing={1} sx={{ width: '100%' }}>{row}{children}</Stack>;
}
