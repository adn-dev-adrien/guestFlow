/**
 * PaceMonthRows — twelve standing bars, one per month of « Réservations à venir, à date »
 * (specs/pricing/booking-pace-readability.md rule 6-7): the écart above, a sand track (last year's final), a fir
 * fill rising from the bottom (booked today), a 2 px ink tick (last year at the same date, only when the server
 * sends it), the month and « booked / last year's final » under. Every figure, height, tone, label and flag
 * (`past`: month over, muted) comes from the server; the whole column is the target (≥ 44 px wide, Enter / Space),
 * `aria-expanded` says its list of stays is open. From `sm` the twelve share the card's width; on `xs` the row scrolls
 * sideways inside itself (52 px columns, opened on the first month not over). Feature-local.
 *
 * Props:
 *   months:        pace.months — { month, past, tick, figures, bar: { final, current, tick }, deltaLabel, tone, ariaLabel }
 *   selected:      string | null   the open month
 *   panelId:       string          the id of that month's list (`aria-controls`)
 *   onSelectMonth: (month) => void
 */
import React, { useEffect, useRef } from 'react';
import { Box } from '@mui/material';
import { chart as c } from '../utils/chartColors';

const TONE_COLOR = { success: 'success.main', error: 'error.main' };
const TRACK_HEIGHT = 88;

export default function PaceMonthRows({ months, selected, panelId, onSelectMonth }) {
  const ref = useRef(null);
  const firstMonth = months[0] && months[0].month;
  useEffect(() => {
    const el = ref.current;
    const target = el && el.querySelector('[data-past="false"]');
    if (target) el.scrollLeft = target.offsetLeft;
  }, [firstMonth]);

  return (
    <Box
      ref={ref}
      data-testid="pace-rows"
      sx={{
        position: 'relative',
        display: 'flex',
        gap: 0.5,
        minWidth: 0,
        overflowX: { xs: 'auto', lg: 'visible' },
        scrollSnapType: { xs: 'x proximity', lg: 'none' },
        pb: 0.5,
      }}
    >
      {months.map((m) => (
        <Box
          key={m.month}
          component="button"
          type="button"
          data-past={m.past ? 'true' : 'false'}
          data-month={m.month}
          aria-expanded={selected === m.month}
          aria-controls={selected === m.month ? panelId : undefined}
          aria-label={m.ariaLabel}
          onClick={() => onSelectMonth(m.month)}
          sx={{
            flex: { xs: '0 0 52px', lg: '1 1 0' },
            minWidth: 0,
            scrollSnapAlign: 'start',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 0.5,
            px: 0.25,
            py: 0.5,
            border: 0,
            borderRadius: '10px',
            bgcolor: selected === m.month ? c.selected : 'transparent',
            color: 'inherit',
            font: 'inherit',
            cursor: 'pointer',
            WebkitTapHighlightColor: 'transparent',
            '@media (hover: hover)': { '&:hover': { bgcolor: selected === m.month ? c.selected : c.cursor } },
            '&:focus-visible': { outline: `2px solid ${c.current}`, outlineOffset: -2 },
          }}
        >
          <Box sx={{ opacity: m.past ? 0.6 : 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.5, width: '100%', minWidth: 0 }}>
            <Box sx={{ height: 16, fontWeight: 600, fontSize: 12, lineHeight: '16px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: TONE_COLOR[m.tone] || 'text.secondary' }}>{m.deltaLabel}</Box>
            <Box sx={{ position: 'relative', width: '60%', maxWidth: 30, height: TRACK_HEIGHT }} aria-hidden="true">
              {m.bar.final != null && <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: `${m.bar.final}%`, bgcolor: c.lastYear, opacity: 0.6, borderRadius: '5px' }} data-testid="pace-bar-final" />}
              <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '100%', bgcolor: c.current, borderRadius: '5px', transformOrigin: 'bottom', transform: `scaleY(${m.bar.current / 100})`, '@media (prefers-reduced-motion: no-preference)': { transition: 'transform .25s cubic-bezier(.2,0,0,1)' } }} data-testid="pace-bar-current" />
              {m.bar.tick != null && <Box sx={{ position: 'absolute', left: -3, right: -3, bottom: `calc(${m.bar.tick}% - 1px)`, height: 2, bgcolor: c.value }} data-testid="pace-bar-tick" />}
            </Box>
            <Box sx={{ fontWeight: 600, fontSize: 12.5, whiteSpace: 'nowrap' }}>{m.tick}</Box>
            <Box sx={{ fontSize: 11, color: 'text.secondary', fontVariantNumeric: 'tabular-nums', textAlign: 'center', overflowWrap: 'anywhere' }}>{m.figures}</Box>
          </Box>
        </Box>
      ))}
    </Box>
  );
}
