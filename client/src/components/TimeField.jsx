import React from 'react';
import { TextField } from '@mui/material';

/**
 * TimeField — a native time input (`<input type="time">`) or, with `dateTime`, a native date-and-time
 * input (`type="datetime-local"`). The title always stays raised: the browser shows its own placeholder (`--:--`),
 * which a title resting inside the box would overprint.
 *
 * Props: identical to MUI `TextField` (its `type` is forced), plus `dateTime` (boolean, default false). A caller's
 * `slotProps.inputLabel` is merged, `shrink` is forced.
 */
export default function TimeField({ dateTime = false, slotProps, ...props }) {
  return (
    <TextField
      {...props}
      type={dateTime ? 'datetime-local' : 'time'}
      slotProps={{ ...slotProps, inputLabel: { ...slotProps?.inputLabel, shrink: true } }}
    />
  );
}
