/**
 * ChoiceCardStrip — a one-row, scroll-snapping strip of selectable cards, one of them selected: a filter
 * that also shows a figure per option (specs/accounting/finance-dashboard-redesign.md rule 12 — the logements
 * strip). Generic: any « pick one of N, each with its number » filter. A « Précédent » / « Suivant » pair of icon
 * buttons sits at its right end, each disabled at its end of the strip, both hidden when every card fits
 * (specs/accounting/finance-channels-and-stays.md rule 9). The selected card is scrolled into view on load.
 *
 * Props:
 *   items:     Array<{ value, label, figure, caption?, color? }>   `value` null/'' = « all »
 *   selected:  the selected item's value
 *   onSelect:  (value) => void
 *   ariaLabel: string
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, ButtonBase, IconButton, Tooltip, Typography } from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';

const ARROW_SX = { width: 44, height: 44, flex: 'none' };

export default function ChoiceCardStrip({ items, selected, onSelect, ariaLabel }) {
  const scroller = useRef(null);
  const [edges, setEdges] = useState({ overflow: false, atStart: true, atEnd: true });

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const overflow = el.scrollWidth - el.clientWidth > 1;
    setEdges({ overflow, atStart: el.scrollLeft <= 1, atEnd: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 });
  }, []);

  useEffect(() => {
    measure();
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure, items.length]);

  useEffect(() => {
    const el = scroller.current;
    const on = el && el.querySelector('[aria-checked="true"]');
    if (on && typeof on.scrollIntoView === 'function') on.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, []);

  const step = (direction) => {
    const el = scroller.current;
    if (!el) return;
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: reduced ? 'auto' : 'smooth' });
  };

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1.5 }}>
      <Box
        ref={scroller}
        role="radiogroup"
        aria-label={ariaLabel}
        onScroll={measure}
        sx={{
          flex: 1, minWidth: 0, display: 'flex', gap: 1.5, overflowX: 'auto', pb: 0.75, px: 0.25, pt: 0.25,
          scrollSnapType: 'x proximity', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' },
        }}
      >
        {items.map((item) => {
          const on = (selected ?? '') === (item.value ?? '');
          return (
            <ButtonBase
              key={item.value ?? 'all'}
              role="radio"
              aria-checked={on}
              onClick={() => onSelect(item.value ?? null)}
              sx={{
                flex: '0 0 auto', minWidth: 172, minHeight: 44, display: 'block', textAlign: 'left', scrollSnapAlign: 'start',
                bgcolor: on ? 'rgba(47,93,70,0.06)' : 'background.paper', borderRadius: '10px', px: 1.5, py: 1.25,
                border: '1.5px solid', borderColor: on ? 'primary.main' : 'transparent',
                boxShadow: '0 2px 10px rgba(60,54,36,0.07)', transition: 'border-color .15s, transform .1s',
                '&:hover': { transform: 'translateY(-1px)' },
                '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' } },
              }}
            >
              <Typography variant="body2" sx={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 0.75 }}>
                {item.color && <Box component="span" sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: item.color }} />}
                {item.label}
              </Typography>
              <Typography sx={{ fontWeight: 700, fontSize: '1.05rem', fontVariantNumeric: 'tabular-nums' }}>{item.figure}</Typography>
              {item.caption && <Typography variant="caption" color="text.secondary">{item.caption}</Typography>}
            </ButtonBase>
          );
        })}
      </Box>
      {edges.overflow && (
        <Box sx={{ display: 'flex', flex: 'none' }}>
          <Tooltip title="Précédent">
            <span>
              <IconButton aria-label="Précédent" onClick={() => step(-1)} disabled={edges.atStart} sx={ARROW_SX}><ChevronLeftIcon /></IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Suivant">
            <span>
              <IconButton aria-label="Suivant" onClick={() => step(1)} disabled={edges.atEnd} sx={ARROW_SX}><ChevronRightIcon /></IconButton>
            </span>
          </Tooltip>
        </Box>
      )}
    </Box>
  );
}
