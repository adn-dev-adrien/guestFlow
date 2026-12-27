/**
 * ChequeDateField — « Encaissement prévu le », the planned bank date of a cheque (specs/payments/cheque-planned-bank-date.md rules 3-4, §6), and
 * beside it « N° de chèque (facultatif) » (specs/reservations/reservation-fiche-declutter.md rule 14).
 * One field for every place where « Chèque » can be chosen. It holds no rule: the date is prefilled with the received one and the server
 * validates both.
 *
 * Props:
 *   value         string | null — what the operator typed; null while untouched, the field then follows `receivedDate`
 *   receivedDate  `YYYY-MM-DD`, the day the cheque is received (default: today)
 *   onChange      (value: string) => void
 *   error         the server's refusal (field `plannedBankDate`), shown until the date is edited; clear it when a new attempt starts
 *   number        string — the cheque number typed (digits only, as text); omitted with `onNumberChange` = no number field
 *   onNumberChange (value: string) => void
 *   numberError   the server's refusal (field `chequeNumber`), shown until the number is edited
 *   disabled, autoFocus, sx
 */
import React, { useState } from 'react';
import { Box, TextField } from '@mui/material';
import DateField from './DateField';
import { CHEQUE_TEXTS } from '../constants/tenderMethods';
import { chequeDateOf } from '../utils/chequeDate';

export default function ChequeDateField({
  value = null, receivedDate, onChange, error = '', number = '', onNumberChange = null, numberError = '', disabled = false, autoFocus = false, sx,
}) {
  const shown = chequeDateOf(value, receivedDate);
  // A refusal is about the date it was given for: once edited it no longer applies.
  const [edited, setEdited] = useState('');
  if (!error && edited) setEdited('');
  const refusal = error && error !== edited ? error : '';
  const message = refusal || (shown ? '' : CHEQUE_TEXTS.missing);
  const [editedNumber, setEditedNumber] = useState('');
  if (!numberError && editedNumber) setEditedNumber('');
  const numberRefusal = numberError && numberError !== editedNumber ? numberError : '';
  return (
    <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1.5, alignItems: { sm: 'flex-start' }, ...sx }}>
      <DateField
        label={CHEQUE_TEXTS.label}
        size="small"
        value={shown}
        disabled={disabled}
        autoFocus={autoFocus}
        onChange={(e) => { if (error) setEdited(error); onChange(e.target.value); }}
        error={Boolean(message)}
        helperText={message || CHEQUE_TEXTS.help}
        sx={{ width: '100%', maxWidth: { sm: 200 } }}
      />
      {onNumberChange && (
        <TextField
          label={CHEQUE_TEXTS.numberLabel}
          size="small"
          value={number}
          disabled={disabled}
          onChange={(e) => { if (numberError) setEditedNumber(numberError); onNumberChange(e.target.value); }}
          error={Boolean(numberRefusal)}
          helperText={numberRefusal || CHEQUE_TEXTS.numberHelp}
          slotProps={{ htmlInput: { inputMode: 'numeric', autoComplete: 'off' } }}
          sx={{ width: '100%', maxWidth: { sm: 260 } }}
        />
      )}
    </Box>
  );
}
