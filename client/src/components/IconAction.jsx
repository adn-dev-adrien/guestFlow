/**
 * IconAction — an icon-only button that names itself twice: `aria-label` for assistive tech and a Tooltip
 * for the mouse (DESIGN.md « Before the PR »: every icon-only button has a French tooltip).
 *
 * Props: `label` (string, required — the tooltip and the accessible name), plus every IconButton prop.
 * A disabled button is wrapped in a span so the tooltip still shows.
 */
import React from 'react';
import { IconButton, Tooltip } from '@mui/material';

export default function IconAction({ label, disabled, ...rest }) {
  const button = <IconButton aria-label={label} disabled={disabled} {...rest} />;
  return (
    <Tooltip title={label} enterDelay={500} enterNextDelay={500}>
      {disabled ? <span>{button}</span> : button}
    </Tooltip>
  );
}
