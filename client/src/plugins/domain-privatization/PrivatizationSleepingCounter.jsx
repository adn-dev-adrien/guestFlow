/**
 * PrivatizationSleepingCounter — the sleeping counter of a privatization (specs/reservations/domain-privatization.md
 * rule 24), drawn in the strip stuck under the page bar (slot `reservation.stickyStrip`).
 *
 * One chip per band — « Adultes 15/15 », « Enfants 3/4 », « Bébés 1/1 » (placed / party): success when they are
 * equal, error otherwise, the gap as its tooltip. Tapping anywhere on the strip (44 px tall) scrolls to the placement card. Every number and
 * every gap text is the server's (`placement` of the live preview); the reason of a refused save sits under the
 * chips. Nothing is drawn while the fiche has no composition or no answer yet.
 *
 * Props (from the slot):
 *   pluginDrafts         the fiche's plugin drafts (the strip exists only with this plugin's)
 *   refusal              { code, message } of the save the composition refused, or null
 *   placementAnchorId    the id of the placement block to scroll to
 */
import React from 'react';
import { Box, ButtonBase, Tooltip, Typography } from '@mui/material';
import { StatusBadge } from '../sdk';
import { BANDS, PLUGIN_ID } from './constants';
import { usePreview } from './previewStore';

const prefersReducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export default function PrivatizationSleepingCounter({ pluginDrafts, refusal = null, placementAnchorId }) {
  const { data } = usePreview();
  const placement = data && data.placement;
  if (!pluginDrafts || !pluginDrafts[PLUGIN_ID] || !placement) return null;

  const goToPlacement = () => {
    const target = document.getElementById(placementAnchorId);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
    }
  };

  return (
    <Box
      data-testid="sleeping-counter"
      sx={{ bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider', px: { xs: 1.5, sm: 2, md: 3 } }}
    >
      <Box onClick={goToPlacement} sx={{ display: 'flex', alignItems: 'center', columnGap: 1, minHeight: 44, cursor: 'pointer' }}>
        {BANDS.map(({ key, label }) => {
          const band = placement[key];
          if (!band) return null;
          const gap = band.gapText || null;
          const text = `${label} ${band.placed}/${band.party}`;
          return (
            <Tooltip key={key} title={gap || 'Tout le monde est couché'}>
              <ButtonBase
                aria-label={gap ? `${text} — ${gap}` : text}
                sx={{ borderRadius: 999, minHeight: 44 }}
              >
                <StatusBadge status={gap ? 'error' : 'success'} label={text} />
              </ButtonBase>
            </Tooltip>
          );
        })}
      </Box>
      {refusal && refusal.message && (
        <Typography variant="caption" role="alert" sx={{ display: 'block', color: 'error.text', mt: 0.5, overflowWrap: 'anywhere' }}>
          {refusal.message}
        </Typography>
      )}
    </Box>
  );
}
