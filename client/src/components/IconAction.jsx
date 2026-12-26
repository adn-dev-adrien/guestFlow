/**
 * IconAction — an icon-only button that names itself twice: `aria-label` for assistive tech and a Tooltip
 * for the mouse (DESIGN.md « Before the PR »: every icon-only button has a French tooltip).
 *
 * Props: `label` (string, required — the tooltip and the accessible name), plus every IconButton prop.
 * The button always sits in a span: the tooltip still shows when it is disabled, and the button is not
 * remounted when it becomes disabled (a stepper reaching its bound keeps its element).
 */
import React, { forwardRef } from 'react';
import { Box, IconButton, Tooltip } from '@mui/material';

// The span is the grid or flex item: placement and margins from the caller's `sx` belong to it, the look to the button.
const OUTER_KEYS = /^(display|grid(Column|Row|Area)?|justifySelf|alignSelf|order|m[trblxy]?|margin\w*)$/;

function splitSx(sx) {
  if (!sx || typeof sx !== 'object' || Array.isArray(sx)) return [{}, sx];
  const outer = {};
  const inner = {};
  Object.entries(sx).forEach(([key, value]) => {
    if (OUTER_KEYS.test(key)) outer[key] = value;
    else if (key.startsWith('@') && value && typeof value === 'object') {
      const [o, i] = splitSx(value);
      if (Object.keys(o).length) outer[key] = o;
      if (Object.keys(i).length) inner[key] = i;
    } else inner[key] = value;
  });
  return [outer, inner];
}

// The Tooltip would stamp its title as an aria-label on the wrapper too: the button alone carries the name.
const Anchor = forwardRef(function Anchor({ 'aria-label': _name, title: _title, outerSx, ...rest }, ref) {
  return <Box ref={ref} component="span" sx={{ display: 'inline-flex', ...outerSx }} {...rest} />;
});

export default function IconAction({ label, disabled, sx, ...rest }) {
  const [outerSx, innerSx] = splitSx(sx);
  return (
    <Tooltip title={label} enterDelay={500} enterNextDelay={500}>
      <Anchor outerSx={outerSx}><IconButton aria-label={label} disabled={disabled} sx={innerSx} {...rest} /></Anchor>
    </Tooltip>
  );
}
