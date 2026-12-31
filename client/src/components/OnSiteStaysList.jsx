/**
 * OnSiteStaysList — who is on site tonight, one row per stay, each opening its fiche
 * (specs/planning/dashboard-on-site-list-and-phone-scroll.md rule 6). Unfolded under the home's « Aujourd'hui » strip.
 *
 * Props:
 *   id:           string   the panel's id (the tile's aria-controls)
 *   stays:        [{ reservationId, clientName, propertyName, guests }]   in the server's order
 *   onOpenStay:   (reservationId) => void
 */
import React from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import Panel from './Panel';

export default function OnSiteStaysList({ id, stays, onOpenStay }) {
  return (
    <Box id={id}>
      <Panel sx={{ py: { xs: 0.5, sm: 0.5 } }}>
        <Box component="ul" aria-label="Sur place" sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {stays.map((stay) => (
            <Box component="li" key={stay.reservationId} sx={{ borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 } }}>
              <ButtonBase
                onClick={() => onOpenStay(stay.reservationId)}
                sx={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1.5,
                  width: '100%', minHeight: 44, py: 0.75, textAlign: 'left',
                  '&:hover': { bgcolor: 'action.hover' },
                  '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
                }}
              >
                <Box component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography variant="body2" component="span" sx={{ display: 'block', fontWeight: 700 }}>{stay.clientName}</Typography>
                  <Typography variant="caption" component="span" color="text.secondary" sx={{ display: 'block' }}>{stay.propertyName}</Typography>
                </Box>
                <Typography variant="body2" component="span" sx={{ flex: 'none', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{stay.guests} pers.</Typography>
              </ButtonBase>
            </Box>
          ))}
        </Box>
      </Panel>
    </Box>
  );
}
