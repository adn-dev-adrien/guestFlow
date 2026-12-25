import React from 'react';
import { Button } from '@mui/material';

/**
 * Text button that folds / unfolds a block of the reservation fiche (specs/reservations/reservation-fiche-declutter.md §6).
 *
 * It is a `span` with `role="button"` on purpose: the fiche of a closed (cancelled) stay sits in a disabled fieldset, which
 * disables every native button, and reading what is behind a fold must stay possible there. Keyboard (Enter, Space) comes
 * from MUI's ButtonBase.
 *
 * Props: expanded (bool, `aria-expanded`), onToggle (fn), children (label), plus any Button prop.
 */
export default function FoldToggle({ expanded, onToggle, children, sx, ...rest }) {
  return (
    <Button
      component="span"
      size="small"
      aria-expanded={expanded}
      onClick={onToggle}
      sx={{ minHeight: 44, ...sx }}
      {...rest}
    >
      {children}
    </Button>
  );
}
