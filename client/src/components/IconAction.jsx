/**
 * IconAction — an icon-only button that names itself twice: `aria-label` for assistive tech and a Tooltip
 * for the mouse (DESIGN.md « Before the PR »: every icon-only button has a French tooltip).
 *
 * Props: `label` (string, required — the tooltip and the accessible name), plus every IconButton prop.
 * The button always sits in a span: the tooltip still shows when it is disabled, and the button is not
 * remounted when it becomes disabled (a stepper reaching its bound keeps its element).
 */
import React, { forwardRef } from 'react';
import { IconButton, Tooltip } from '@mui/material';

// The Tooltip would stamp its title as an aria-label on the wrapper too: the button alone carries the name.
const Anchor = forwardRef(function Anchor({ 'aria-label': _name, title: _title, ...rest }, ref) {
  return <span ref={ref} style={{ display: 'inline-flex' }} {...rest} />;
});

export default function IconAction({ label, disabled, ...rest }) {
  return (
    <Tooltip title={label} enterDelay={500} enterNextDelay={500}>
      <Anchor><IconButton aria-label={label} disabled={disabled} {...rest} /></Anchor>
    </Tooltip>
  );
}
