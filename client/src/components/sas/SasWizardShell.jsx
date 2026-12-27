/**
 * SasWizardShell — the frame of an arrival / departure SAS wizard (specs/sas/arrival-departure-sas.md §6, specs/resources/outside-booking-fiche-page.md rules 31, 35): the coloured header
 * band (step icon, upper-case title, subtitle, « Fiche », ✕), the progress bar with « n sur N », the body region and the footer actions, full screen on a phone.
 * Generic and prop-driven: it knows no stay, session or plugin; the wizard owns its steps and tells the shell what to draw.
 *
 * Props:
 *   open, onClose   the dialog; `onClose` is ignored while `closing`
 *   closing         boolean — a commit is in flight: ✕ and « Précédent » are disabled, the dialog cannot be dismissed
 *   color           the band's colour (the mode accent)
 *   Icon, title     the step's icon component and its title (drawn upper-case)
 *   stepKey         the step's key, exposed as `data-step` for tests and focus
 *   subtitle        string — « Client · lieu » under the title, optional
 *   onFiche         () => void — draws the « Fiche » link; omit to hide it (no access to the fiche)
 *   onBack          () => void — draws the « Précédent » arrow; omit on the first step
 *   progress        { number, total } | null — « n sur N » under the bar; null with `showProgress` draws an empty bar
 *   showProgress    boolean — draw the bar (a step of the wizard) or not (a page outside the numbering)
 *   titleRef, bandRef, footerRef   refs of the title, the band and the footer, for the wizard's focus and measurements
 *   actions         ReactNode — the footer's buttons; the primary one last (it lands under the thumb on a phone)
 *   error           string — a failure shown under the body
 *   children        the step's body (see SasStepBody)
 *   extras          ReactNode rendered after the dialog (confirm dialogs…)
 */
import React, { useId } from 'react';
import {
  Box, Dialog, DialogContent, LinearProgress, Link, Stack, Typography, useMediaQuery,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CloseIcon from '@mui/icons-material/Close';
import FocusKeeper from '../FocusKeeper';
import { MoneyActions } from '../../hooks/useMoneyCommit';
import IconAction from '../IconAction';

export default function SasWizardShell({
  open, onClose, closing = false, color, Icon, title, stepKey, subtitle = null, onFiche = null, onBack = null, progress = null, showProgress = true,
  titleRef, bandRef, footerRef, actions, error = null, children, extras = null,
}) {
  // The dialog is named by its step title and described by its subtitle (client · place) — screen readers and tests find it by name.
  const titleId = useId();
  const subtitleId = useId();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  return (
    <>
      {/* Focus trap fully relinquished (disableAutoFocus + disableEnforceFocus + disableRestoreFocus): on mobile Safari / an installed iOS PWA, MUI's focus trap intermittently
          re-steals focus on open / re-render, leaving the « Suivant » & answer buttons unresponsive. A SAS wizard needs no auto-focus (arrival-departure-sas.md §6). */}
      <Dialog open={open} onClose={closing ? undefined : onClose} maxWidth="sm" fullWidth fullScreen={fullScreen} disableAutoFocus disableEnforceFocus disableRestoreFocus aria-labelledby={titleId} aria-describedby={subtitle ? subtitleId : undefined}>
        <Box ref={bandRef} sx={{ bgcolor: color, color: 'common.white', px: { xs: 2, sm: 3 }, pt: 1.5, pb: showProgress ? 1 : 1.5 }}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
            {onBack && (
              <IconAction onClick={onBack} disabled={closing} sx={{ color: 'common.white', ml: -0.5 }} label="Précédent"><ArrowBackIcon /></IconAction>
            )}
            {Icon && <Icon sx={{ fontSize: 28 }} />}
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography id={titleId} ref={titleRef} tabIndex={-1} data-testid="sas-step-title" data-step={stepKey} variant="sectionHeader" sx={{ display: 'block', lineHeight: 1.2, textTransform: 'uppercase', letterSpacing: 0.5, color: 'inherit', outline: 'none' }}>{title}</Typography>
              {subtitle && <Typography id={subtitleId} variant="caption" noWrap sx={{ display: 'block', opacity: 0.9 }}>{subtitle}</Typography>}
            </Box>
            {onFiche && (
              <Link component="button" type="button" variant="caption" underline="hover" sx={{ color: 'common.white', whiteSpace: 'nowrap' }} onClick={onFiche}>Fiche</Link>
            )}
            <IconAction onClick={onClose} disabled={closing} sx={{ color: 'common.white', ml: 0.5 }} label="Quitter"><CloseIcon /></IconAction>
          </Stack>
          {showProgress && (
            <Box sx={{ mt: 1 }}>
              <LinearProgress variant="determinate" value={progress ? (progress.number / progress.total) * 100 : 0}
                sx={(t) => ({ height: 6, borderRadius: 3, bgcolor: alpha(t.palette.common.white, 0.3), '& .MuiLinearProgress-bar': { bgcolor: 'common.white' } })} />
              {/* « 3 sur 9 »: the total counts the questions, so a page an answer opens never makes it grow (ui-review-2026-10-19-operations.md rule 3). */}
              {progress && (
                <Typography variant="caption" sx={{ opacity: 0.95, mt: 0.5, display: 'block', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                  {progress.number} sur {progress.total}
                </Typography>
              )}
            </Box>
          )}
        </Box>
        {/* The body is a focus region too: a page replaced while its control held the focus leaves the focus in the dialog, never on the page (plugins-phase-1-sdk.md rule 58, I4). */}
        <FocusKeeper component={DialogContent} dividers sx={{ p: { xs: 2, sm: 3 }, minHeight: 240 }}>
          {children}
          {error && <Typography color="error" variant="body2" sx={{ mt: 2 }}>{error}</Typography>}
        </FocusKeeper>
        {/* Reading order on a phone: the primary action, rendered last, lands at the bottom under the thumb (ui-review-2026-10-19-operations.md rule 1); on the right from sm. */}
        <MoneyActions ref={footerRef} sx={{ p: { xs: 2, sm: 2 }, pb: 2, gap: 1, flexDirection: { xs: 'column', sm: 'row' }, justifyContent: { sm: 'flex-end' }, '& > :not(style) ~ :not(style)': { ml: 0 }, '& .MuiButton-root': { width: { xs: '100%', sm: 'auto' }, py: 1.5, fontSize: '1rem', minHeight: 48 } }}>
          {actions}
        </MoneyActions>
      </Dialog>
      {extras}
    </>
  );
}
