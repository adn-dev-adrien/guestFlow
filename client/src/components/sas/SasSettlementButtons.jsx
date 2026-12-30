/**
 * SasSettlementButtons — the settlement choice of a SAS payment (specs/sas/sas-recap-payment-buttons.md): « CB » and « Chèque » (collected, normal accounting), « Payé en
 * liquide » (internal till, outside accounting) and, with `showDefer`, the button that leaves the amount owed. A single-select set: clicking the active one again falls back to
 * the default (`defer` when it is offered, else nothing). « Chèque » shows its planned bank date right below (specs/payments/cheque-planned-bank-date.md rules 1, 3).
 *
 * Props:
 *   value        'card' | 'cheque' | 'cash' | 'pending' | 'defer' | 'end' | null
 *   onChange     (mode) => void
 *   cheque       { value, onChange, error, number, onNumberChange, numberError } — the planned bank date: `value` null while untouched (today, the day received),
 *                and the optional cheque number; leaving « Chèque » calls `onChange(null)` and `onNumberChange('')`
 *   showDefer    boolean — draw the third button
 *   deferLabel   its wording: « En fin de séjour » on a complement, « Pas maintenant » on a stay or a session
 *   showPending  boolean — draw « En attente » before the defer button: the guest settles during the stay (specs/sas/arrival-sas-rework.md rule 6)
 *   pendingLabel its wording
 *   showEnd      boolean — draw the fourth button, « En fin de séance » (the arrival complement is deferred to the departure, specs/sas/defer-arrival-complement-to-checkout.md)
 *   endLabel     its wording
 *   disabled     boolean
 *   cardApp      { url, accountName, amount, answer, onAnswer, disabled } — with « CB » chosen, draws TapToPayBlock under the buttons;
 *                « Non » returns the choice to the default (`onAnswer(null)`)
 *   children     what rides under the buttons — the « Envoyer un lien de paiement » block (specs/resources/outside-booking-fiche-page.md rule 34)
 */
import React from 'react';
import { Button, Stack } from '@mui/material';
import ChequeDateField from '../ChequeDateField';
import TapToPayBlock from './TapToPayBlock';
import { CHEQUE_TEXTS } from '../../constants/tenderMethods';

export default function SasSettlementButtons({
  value, onChange, cheque, showDefer, deferLabel = 'En fin de séjour', showPending = false, pendingLabel = 'En attente', showEnd = false, endLabel = 'En fin de séance', disabled = false, cardApp = null, children = null,
}) {
  const optButton = (key, label) => (
    <Button
      variant={value === key ? 'contained' : 'outlined'}
      color={key === 'defer' || key === 'end' || key === 'pending' ? 'inherit' : 'primary'}
      disabled={disabled}
      aria-pressed={value === key}
      onClick={() => {
        // Another method drops the planned date of a cheque (cheque-planned-bank-date §6).
        if (value === 'cheque') { cheque.onChange(null); cheque.onNumberChange(''); }
        onChange(value === key ? (showDefer ? 'defer' : null) : key);
      }}
      sx={{ flex: { sm: '1 1 0' }, minHeight: 44 }}
    >
      {label}
    </Button>
  );
  const row = (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ width: '100%' }}>
      {optButton('card', 'CB')}
      {optButton('cheque', CHEQUE_TEXTS.choice)}
      {optButton('cash', 'Payé en liquide')}
      {showPending && optButton('pending', pendingLabel)}
      {showDefer && optButton('defer', deferLabel)}
      {showEnd && optButton('end', endLabel)}
    </Stack>
  );
  const tapToPay = value === 'card' && cardApp;
  if (!children && !tapToPay && value !== 'cheque') return row;
  return (
    <Stack useFlexGap spacing={1} sx={{ width: '100%' }}>
      {row}
      {value === 'cheque' && <ChequeDateField
        value={cheque.value} error={cheque.error} disabled={disabled} onChange={cheque.onChange} sx={{ mt: 1.5 }}
        number={cheque.number} numberError={cheque.numberError} onNumberChange={cheque.onNumberChange}
      />}
      {tapToPay && <TapToPayBlock
        {...cardApp} disabled={disabled || cardApp.disabled}
        onRefuse={() => { cardApp.onAnswer(null); onChange(showDefer ? 'defer' : null); }}
      />}
      {children}
    </Stack>
  );
}
