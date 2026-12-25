/**
 * SectionNav — the side sub-menu of a page that holds several sections (specs/pricing/closures-absences-split.md rules 1, 3):
 * one row per section with its glyph, name, one-line description and the count of what is current or upcoming.
 * From `md` it is a column beside the content; below, the page shows it alone as the list of sections (`chevron`).
 *
 * Props:
 *   items:    Array<{ key, label, description, icon (ReactNode), tone, count? }>   `count` omitted while unknown
 *   value?:   string                  the open section's key; null on the phone's list
 *   onSelect: (key) => void
 *   chevron?: boolean                 a chevron in place of the count (the phone's list)
 *   ariaLabel: string
 */
import React from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { visuallyHidden } from '../utils/visuallyHidden';
import SectionGlyph from './SectionGlyph';

export default function SectionNav({ items, value = null, onSelect, chevron = false, ariaLabel }) {
  return (
    <Box component="nav" aria-label={ariaLabel} sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      {items.map((item) => {
        const selected = item.key === value;
        return (
          <ButtonBase
            key={item.key}
            onClick={() => onSelect(item.key)}
            aria-current={selected ? 'page' : undefined}
            sx={(t) => ({
              display: 'grid', gridTemplateColumns: '36px minmax(0, 1fr) auto', gap: 1.5, alignItems: 'center', textAlign: 'left',
              p: 1.25, minHeight: 56, width: '100%', borderRadius: '14px', border: '1px solid transparent',
              bgcolor: chevron ? 'background.paper' : 'transparent',
              ...(chevron ? { borderColor: 'divider' } : {}),
              transition: 'background-color 150ms ease-out, border-color 150ms ease-out',
              '&:hover': { bgcolor: chevron ? 'background.paper' : 'action.hover' },
              ...(selected ? { bgcolor: 'background.paper', borderColor: 'divider', boxShadow: t.shadows[1], '&:hover': { bgcolor: 'background.paper' } } : {}),
              '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
            })}
          >
            <SectionGlyph icon={item.icon} tone={item.tone} />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600, color: selected ? 'primary.dark' : 'text.primary' }}>{item.label}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.3 }}>{item.description}</Typography>
            </Box>
            {chevron ? <ChevronRightIcon color="action" /> : (
              item.count == null ? null : (
                <Box
                  component="span"
                  sx={{
                    minWidth: 24, height: 22, px: 0.875, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: '0.78rem', fontWeight: 600,
                    bgcolor: 'grey.200', color: 'text.secondary', fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <span aria-hidden="true">{item.count}</span>
                  <Box component="span" sx={visuallyHidden}>{`${item.count} en cours ou à venir`}</Box>
                </Box>
              )
            )}
          </ButtonBase>
        );
      })}
    </Box>
  );
}
