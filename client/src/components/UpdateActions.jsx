/**
 * UpdateActions — « Nouveautés » beside the button of an update, its notes unfolding in place
 * (specs/plugins/plugin-updates-signalled.md rules 2, 10). Draws a fragment: the parent is a wrapping flex row, the
 * notes take a whole line of it. Shared by the panel, the tiles and the plugin page.
 *
 * Props:
 *   name     string                          the component the update is of (screen readers)
 *   notes    [{ version, lines }]?           absent: no « Nouveautés »
 *   action?  ReactNode                       the button that installs
 *   newsSx?  object                          placement of « Nouveautés » in the parent row
 *   notesSx? object                          padding of the unfolded notes
 *
 * Also exports `offeredUpdate(plugin, manageable)`: the update a tile or a plugin page shows, or null.
 */
import React, { useState } from 'react';
import { Box, Button, Collapse, Typography, useMediaQuery } from '@mui/material';

export const offeredUpdate = (plugin, manageable) => (
  plugin.update && manageable && !plugin.outOfPlan && plugin.state !== 'incompatible' ? plugin.update : null
);

export default function UpdateActions({ name, notes, action, newsSx, notesSx }) {
  const [open, setOpen] = useState(false);
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  return (
    <>
      {notes && (
        <Button onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={`Nouveautés : ${name}`} sx={{ minHeight: 44, ...newsSx }}>
          Nouveautés
        </Button>
      )}
      {action}
      {notes && (
        <Collapse in={open} timeout={reduced ? 0 : 200} unmountOnExit sx={{ flexBasis: '100%', minWidth: 0, order: 2 }}>
          <Box sx={notesSx}>
            {notes.length === 0 && <Typography variant="body2" color="text.secondary">Aucune note pour cette version.</Typography>}
            {notes.map((entry) => (
              <Box key={entry.version}>
                {notes.length > 1 && <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{entry.version}</Typography>}
                <Box component="ul" sx={{ m: 0, pl: 2.5, overflowWrap: 'anywhere' }}>
                  {entry.lines.map((line) => <Typography component="li" variant="body2" key={line}>{line}</Typography>)}
                </Box>
              </Box>
            ))}
          </Box>
        </Collapse>
      )}
    </>
  );
}
