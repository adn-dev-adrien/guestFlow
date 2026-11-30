import React from 'react';
import { TextField } from '@mui/material';

/**
 * TimeField — a native time input (`<input type="time">`) or, with `type="datetime-local"`, a native date-and-time
 * input. The title always stays raised: the browser shows its own placeholder (`--:--`), which a title resting inside
 * the box would overprint.
 *
 * Props: identical to MUI `TextField`, plus `type` limited to "time" (default) or "datetime-local". A caller's
 * `slotProps.inputLabel` is merged, `shrink` is forced.
 */
export default function TimeField({ type = 'time', slotProps, ...props }) {
  return (
    <TextField
      {...props}
      type={type}
      slotProps={{ ...slotProps, inputLabel: { ...slotProps?.inputLabel, shrink: true } }}
    />
  );
}
