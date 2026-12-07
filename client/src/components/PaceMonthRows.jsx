/**
 * PaceMonthRows — one bullet row per stay month of « Réservations à venir, à date »
 * (specs/pricing/booking-pace-readability.md rule 6-7): the month and « booked / last year's final »,
 * a sand track (last year's final), a fir fill (booked today), a 2 px ink tick (last year at the same date,
 * only when the server sends it) and the écart on the right. Every figure, width, tone and aria label comes
 * from the server; the whole row is the target (≥ 44 px, Enter / Space), `aria-pressed` says it is the
 * open month. Feature-local.
 *
 * Props:
 *   months:        pace.months — { month, tick, figures, bar: { final, current, tick }, deltaLabel, tone, ariaLabel }
 *   selected:      string | null   the open month
 *   onSelectMonth: (month) => void
 */
import React from 'react';
import { Box } from '@mui/material';
import { chart as c } from '../utils/chartColors';

const TONE_COLOR = { success: 'success.main', error: 'error.main' };

export default function PaceMonthRows({ months, selected, onSelectMonth }) {
  return (
    <Box data-testid="pace-rows" sx={{ display: 'flex', flexDirection: 'column' }}>
      {months.map((m) => (
        <Box
          key={m.month}
          component="button"
          type="button"
          aria-pressed={selected === m.month}
          aria-label={m.ariaLabel}
          onClick={() => onSelectMonth(m.month)}
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '78px 1fr 70px', sm: '92px 1fr 96px' },
            gap: 1.25,
            alignItems: 'center',
            width: '100%',
            minHeight: 44,
            px: 0.75,
            py: 0.5,
            border: 0,
            borderRadius: '10px',
            bgcolor: selected === m.month ? c.selected : 'transparent',
            color: 'inherit',
            font: 'inherit',
            textAlign: 'left',
            cursor: 'pointer',
            WebkitTapHighlightColor: 'transparent',
            '@media (hover: hover)': { '&:hover': { bgcolor: selected === m.month ? c.selected : c.cursor } },
            '&:focus-visible': { outline: `2px solid ${c.current}`, outlineOffset: -2 },
          }}
        >
          <Box sx={{ minWidth: 0 }}>
            <Box sx={{ fontWeight: 600, fontSize: 14 }}>{m.tick}</Box>
            <Box sx={{ fontSize: 12.5, color: 'text.secondary', fontVariantNumeric: 'tabular-nums', whiteSpace: { xs: 'normal', sm: 'nowrap' }, overflowWrap: 'anywhere' }}>{m.figures}</Box>
          </Box>
          <Box sx={{ position: 'relative', height: 18 }} aria-hidden="true">
            {m.bar.final != null && <Box sx={{ position: 'absolute', top: 3, bottom: 3, left: 0, width: `${m.bar.final}%`, bgcolor: c.lastYear, opacity: 0.6, borderRadius: '4px' }} data-testid="pace-bar-final" />}
            <Box sx={{ position: 'absolute', top: 3, bottom: 3, left: 0, width: `${m.bar.current}%`, bgcolor: c.current, borderRadius: '4px', '@media (prefers-reduced-motion: no-preference)': { transition: 'width .2s cubic-bezier(.2,0,0,1)' } }} data-testid="pace-bar-current" />
            {m.bar.tick != null && <Box sx={{ position: 'absolute', top: 0, bottom: 0, left: `calc(${m.bar.tick}% - 1px)`, width: 2, bgcolor: c.value }} data-testid="pace-bar-tick" />}
          </Box>
          <Box sx={{ textAlign: 'right', fontWeight: 600, fontSize: 14, fontVariantNumeric: 'tabular-nums', color: TONE_COLOR[m.tone] || 'text.secondary' }}>{m.deltaLabel}</Box>
        </Box>
      ))}
    </Box>
  );
}
