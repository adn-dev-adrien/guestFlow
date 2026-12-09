/**
 * DayEventTile — one thing that happens on the home's « Événements à venir » list
 * (specs/planning/dashboard-upcoming-events.md rules 9-11): a header band — what it is (« Départ » / « Arrivée » / « Séance »),
 * where, and at what hour, tinted by kind — over a body the caller draws. A done event is greyed, a ready one tinted green.
 * The tile decides nothing: the server sent the kind, the place, the hour and whether it is done.
 *
 * Props:
 *   kind        'departure' | 'arrival' | 'session'   picks the label and the tone of the band
 *   place       string                                the property, or the resource of a booking outside a stay
 *   time        string                                the hour, as the server sends it
 *   done?       boolean                               greys the tile
 *   ready?      boolean                               tints the body green (a stay ready to welcome)
 *   onClick?    () => void                            makes the whole tile one button; a click on a check box inside never reaches it
 *   title?      string                                tooltip of the tile (the reason it is locked, for instance)
 *   action?     ReactNode                             one action (the SAS button) drawn at the end of the body, outside the tile's click: touching it never opens the tile
 *   children    ReactNode                             the body
 */
import React from 'react';
import { Box, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { EVENT_KIND_LABELS } from '../constants/planningCopy';

const BAND_PALETTE = { departure: 'warning', arrival: 'primary', session: 'info' };
const STOPS_CLICK = 'input[type="checkbox"], .MuiCheckbox-root, [data-no-open]';

export default function DayEventTile({
  kind, place, time, done = false, ready = false, onClick, title, action, children,
}) {
  const palette = BAND_PALETTE[kind] || 'primary';
  const open = (e) => {
    if (e.target.closest && e.target.closest(STOPS_CLICK)) return;
    onClick();
  };
  return (
    <Box
      data-testid="day-event-tile"
      data-kind={kind}
      data-done={done ? 'true' : 'false'}
      title={title || undefined}
      {...(onClick ? {
        role: 'button',
        tabIndex: 0,
        onClick: open,
        onKeyDown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick(); } },
      } : {})}
      sx={(t) => ({
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 2,
        overflow: 'hidden',
        bgcolor: 'background.paper',
        ...(done && { bgcolor: alpha(t.palette.grey[500], 0.18) }),
        ...(!done && ready && { bgcolor: alpha(t.palette.success.main, 0.1) }),
        ...(onClick && { cursor: 'pointer', '&:hover': { borderColor: 'primary.main' }, '&:focus-visible': { outline: 2, outlineColor: 'primary.main' } }),
      })}
    >
      <Box
        sx={(t) => ({
          display: 'flex', alignItems: 'baseline', gap: 1, px: 1.5, py: 0.75, minHeight: 36,
          bgcolor: alpha(t.palette[palette].main, done ? 0.08 : 0.14), color: done ? 'text.secondary' : t.palette[palette].dark,
        })}
      >
        <Typography component="span" variant="overline" sx={{ fontWeight: 800, lineHeight: 1.6 }}>{EVENT_KIND_LABELS[kind] || kind}</Typography>
        <Typography component="span" variant="body2" sx={{ fontWeight: 700, minWidth: 0, overflowWrap: 'anywhere', flexGrow: 1 }}>{place}</Typography>
        <Typography component="span" variant="body2" sx={{ fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{time}</Typography>
      </Box>
      <Box sx={{ p: { xs: 1.5, sm: 2 }, display: 'flex', gap: 1, alignItems: { xs: 'flex-start', md: 'center' } }}>
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>{children}</Box>
        {action && <Box data-no-open sx={{ flexShrink: 0, my: -0.75, mr: { xs: -0.75, md: -0.5 } }}>{action}</Box>}
      </Box>
    </Box>
  );
}
