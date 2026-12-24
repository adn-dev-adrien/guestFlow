/**
 * ChequeDateField — « Encaissement prévu le », the planned bank date of a cheque (specs/payments/cheque-planned-bank-date.md rules 3-4, §6).
 * One field for every place where « Chèque » can be chosen. It holds no rule: the date is prefilled with the received one and the server
 * validates it.
 *
 * Props:
 *   value         string | null — what the operator typed; null while untouched, the field then follows `receivedDate`
 *   receivedDate  `YYYY-MM-DD`, the day the cheque is received (default: today)
 *   onChange      (value: string) => void
 *   error         the server's refusal (field `plannedBankDate`), shown until the date is edited; clear it when a new attempt starts
 *   hint          what the field says instead of its help, e.g. why it cannot be edited
 *   disabled, autoFocus, sx
 */
import React, { useState } from 'react';
import DateField from './DateField';
import { CHEQUE_TEXTS } from '../constants/tenderMethods';
import { chequeDateOf } from '../utils/chequeDate';

export default function ChequeDateField({
  value = null, receivedDate, onChange, error = '', disabled = false, autoFocus = false, hint = '', sx,
}) {
  const shown = chequeDateOf(value, receivedDate);
  // A refusal is about the date it was given for: once edited it no longer applies.
  const [edited, setEdited] = useState('');
  if (!error && edited) setEdited('');
  const refusal = error && error !== edited ? error : '';
  const message = refusal || (shown || hint ? '' : CHEQUE_TEXTS.missing);
  return (
    <DateField
      label={CHEQUE_TEXTS.label}
      size="small"
      value={shown}
      disabled={disabled}
      autoFocus={autoFocus}
      onChange={(e) => { if (error) setEdited(error); onChange(e.target.value); }}
      error={Boolean(message)}
      helperText={message || hint || CHEQUE_TEXTS.help}
      sx={{ width: '100%', maxWidth: { sm: 200 }, ...sx }}
    />
  );
}
