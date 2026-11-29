/**
 * PrivatizationSleepingCounter — the sleeping strip of a privatization (specs/reservations/domain-privatization.md
 * rule 24), drawn under the page bar (slot `reservation.stickyStrip`).
 *
 * One sentence, the server's (`summary` of the live preview): « 14 personnes, toutes couchées · 2 logements occupés »
 * with a success mark, or the first gap with an error mark. The whole strip is a 44 px tap target: it scrolls to the
 * suggestion (or the plan) of the card. The reason of a refused save sits under the sentence. Nothing is drawn while
 * the fiche has no composition or no answer yet.
 *
 * Props (from the slot):
 *   pluginDrafts         the fiche's plugin drafts (the strip exists only with this plugin's)
 *   refusal              { code, message } of the save the composition refused, or null
 *   placementAnchorId    the id of the placement block to scroll to
 */
import React from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import { PLUGIN_ID } from './constants';
import { usePreview } from './previewStore';

const prefersReducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export default function PrivatizationSleepingCounter({ pluginDrafts, refusal = null, placementAnchorId }) {
  const { data } = usePreview();
  const summary = data && data.summary;
  if (!pluginDrafts || !pluginDrafts[PLUGIN_ID] || !summary) return null;

  const goToPlan = () => {
    const target = document.getElementById(placementAnchorId);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
    }
  };
  const Mark = summary.ok ? CheckCircleIcon : ErrorIcon;

  return (
    <Box
      data-testid="sleeping-counter"
      sx={{ bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider', px: { xs: 1.5, sm: 2, md: 3 } }}
    >
      <ButtonBase
        onClick={goToPlan}
        aria-label={summary.ok ? summary.text : `${summary.text} · toucher pour régler`}
        sx={{ display: 'flex', width: '100%', justifyContent: 'flex-start', alignItems: 'center', columnGap: 1, minHeight: 44, textAlign: 'left' }}
      >
        <Mark fontSize="small" sx={{ color: summary.ok ? 'success.main' : 'error.main', flexShrink: 0 }} aria-hidden="true" />
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {summary.text}
          {!summary.ok && <Typography component="span" variant="body2" color="text.secondary">{' · toucher pour régler'}</Typography>}
        </Typography>
      </ButtonBase>
      {refusal && refusal.message && (
        <Typography variant="caption" role="alert" sx={{ display: 'block', color: 'error.text', mt: 0.5, overflowWrap: 'anywhere' }}>
          {refusal.message}
        </Typography>
      )}
    </Box>
  );
}
