import React from 'react';
import { Typography } from '@mui/material';

/**
 * FieldNote — a note about a group of fields or a switch (a note about one field is that field's `helperText`).
 * Helper-text typography and a fixed 4px gap above. Under fields it takes the same 14px inline inset as a helper, so
 * it lines up with their text; under a switch or a checkbox (`flush`) it starts at the control's edge. Never a negative
 * margin.
 *
 * Props: `children` (the note), `flush` (no inline inset — under a switch or checkbox), `id` (for `aria-describedby`),
 * `color` (default `text.secondary`), `sx` (merged after the defaults), and any other Typography prop (`role`,
 * `data-testid`…).
 */
export default function FieldNote({ children, flush = false, color = 'text.secondary', sx, ...props }) {
  return (
    <Typography variant="caption" component="p" color={color} {...props} sx={{ display: 'block', mt: 0.5, mx: flush ? 0 : '14px', mb: 0, ...sx }}>
      {children}
    </Typography>
  );
}
