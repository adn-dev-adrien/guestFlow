/**
 * SectionGlyph — the rounded tile that carries a section's icon (specs/pricing/closures-absences-split.md rules 1, 5):
 * the semantic soft background with the `main` icon, as the AttentionCard glyph.
 *
 * Props:
 *   icon:  ReactNode                                     the icon element
 *   tone:  'error' | 'warning' | 'info' | 'success'      the semantic colour
 *   size?: number                                        side in px (default 36)
 */
import React from 'react';
import { Box } from '@mui/material';

export default function SectionGlyph({ icon, tone, size = 36 }) {
  return (
    <Box
      aria-hidden
      sx={(t) => ({
        width: size, height: size, flex: 'none', borderRadius: `${Math.round(size / 3.6)}px`, display: 'grid', placeItems: 'center',
        bgcolor: t.palette[tone].soft, color: t.palette[tone].main, '& > svg': { fontSize: size * 0.55 },
      })}
    >
      {icon}
    </Box>
  );
}
