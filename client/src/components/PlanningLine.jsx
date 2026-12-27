/**
 * PlanningLine — the one line of the planning (specs/planning/planning-two-views.md rules 9, 10, 15): the time on the left in
 * tabular figures, a pictogram on a soft tinted background, the name, one grey line, the tick on a 44 px target. It draws an
 * arrival, a departure, a breakfast, an option to prepare, a session, a laundry trip, a guest order — on the planning, the home
 * and « Réservations à venir ». It decides nothing: the caller passes what the server said.
 *
 * Props:
 *   time?     string                  the hour (or « 10:00–11:30 »), as the server sends it; omitted → an empty column
 *   icon      ReactNode               the pictogram (a 18 px MUI icon)
 *   tone?     'success' | 'info' | 'warning' | 'neutral'   tint of the pictogram (default 'neutral'); a done line turns 'success'
 *   title     ReactNode               the name (guest, option, trip)
 *   meta?     ReactNode               the grey line (property · platform · party)
 *   badges?   [{ label, status, title? }]   soft badges under the grey line — what needs action stays visible on the closed line
 *   ticks?    [{ label, checked, onChange, disabled?, tooltip?, caption? }]
 *                                     one 44 px tick per task; `label` is its accessible name, `caption` a short word
 *                                     under it (« Prêt », « Arrivé ») drawn only when the line carries several ticks
 *   actions?  ReactNode               what sits before the tick (the arrival / departure launcher); on a phone it takes its own row
 *   detail?   ReactNode               folded detail: the line becomes a button (`aria-expanded`) that opens it one level below;
 *                                     with an `onClick` too, the click is the caller's (the home, « Réservations à venir ») and the
 *                                     detail stays drawn under the line, never folded
 *   detailSummary? string             with an `onClick` AND a `detail`: the detail folds behind a summary row (« Lits, options, note ») whose
 *                                     whole width is a 44 px button with a chevron (`aria-expanded`), the click on the line still being the
 *                                     caller's; absent → the detail stays drawn under the line (the other callers)
 *   status?   ReactNode               drawn under the line and never folded: what asks for action (« À encaisser »)
 *   defaultOpen? boolean              the detail starts open (a card whose figures are the task: the laundry trip)
 *   onClick?  () => void              what a click on the line does (opens a fiche); on a line with a detail it replaces the fold
 *   done?     boolean                 quiet line: no background, muted name
 *   stripe?   ReactNode               a plugin chip drawn between the grey line and the badges (« Arrivé 16 h 42 »)
 *   ...rest                           `data-*` and `id` of the root
 *
 * `LineDetails` draws the folded detail as a label / value list.
 */
import React, { useId, useState } from 'react';
import {
  Box, ButtonBase, Collapse, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import StatusBadge from './StatusBadge';

const GLYPH_TONES = ['success', 'info', 'warning'];
const EXPAND_EASING = 'cubic-bezier(0.2, 0, 0, 1)';
const FOCUS_SX = { '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } };

function Glyph({ icon, tone }) {
  return (
    <Box
      aria-hidden="true"
      sx={(t) => ({
        width: 32,
        height: 32,
        flexShrink: 0,
        borderRadius: 1,
        display: 'grid',
        placeItems: 'center',
        bgcolor: GLYPH_TONES.includes(tone) ? t.palette[tone].soft : alpha(t.palette.text.secondary, 0.12),
        color: GLYPH_TONES.includes(tone) ? t.palette[tone].main : 'text.secondary',
        '& svg': { fontSize: 18 },
      })}
    >
      {icon}
    </Box>
  );
}

function Tick({ tick, caption }) {
  const { label, checked, onChange, disabled = false, tooltip } = tick;
  const button = (
    <ButtonBase
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      sx={{ width: 44, height: 44, borderRadius: '50%', flexShrink: 0, ...FOCUS_SX, '&.Mui-disabled': { opacity: 0.5 } }}
    >
      <Box
        sx={(t) => ({
          width: 22,
          height: 22,
          borderRadius: '50%',
          border: '2px solid',
          borderColor: checked ? 'primary.main' : 'text.secondary',
          bgcolor: checked ? 'primary.main' : 'transparent',
          display: 'grid',
          placeItems: 'center',
          transition: t.transitions.create(['background-color', 'border-color'], { duration: 150, easing: 'ease-out' }),
          '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
          '&::after': checked ? {
            content: '""', width: 9, height: 5, borderLeft: '2px solid', borderBottom: '2px solid', borderColor: 'primary.contrastText', transform: 'rotate(-45deg) translateY(-1px)',
          } : undefined,
        })}
      />
    </ButtonBase>
  );
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0 }}>
      {/* The span keeps the reason reachable once the tick is disabled (a disabled control gets no pointer event). */}
      {tooltip ? <Tooltip title={tooltip}><span>{button}</span></Tooltip> : button}
      {caption && <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1, pb: 0.5 }}>{caption}</Typography>}
    </Box>
  );
}

export function LineDetails({ items }) {
  const rows = (items || []).filter(([, value]) => value != null && value !== '' && value !== false);
  if (rows.length === 0) return null;
  return (
    <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: 1.5, rowGap: 0.25 }}>
      {rows.map(([label, value]) => (
        <React.Fragment key={label}>
          <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{value}</Typography>
        </React.Fragment>
      ))}
    </Box>
  );
}

export default function PlanningLine({
  time, icon, tone = 'neutral', title, meta, badges = [], ticks = [], actions, detail, detailSummary, status, defaultOpen = false, onClick, done = false, stripe, ...rest
}) {
  const [open, setOpen] = useState(defaultOpen);
  const detailId = useId();
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const clickable = typeof onClick === 'function';
  const lineFolds = Boolean(detail) && !clickable;
  const rowFolds = Boolean(detail) && clickable && Boolean(detailSummary);
  const foldable = lineFolds || rowFolds;
  const pressable = lineFolds || clickable;
  const toggle = () => setOpen((value) => !value);
  const detailInset = { mx: { xs: 1, sm: 1.5 }, pl: { xs: 0, sm: '64px' } };
  const glyphTone = done ? 'success' : tone;

  const main = (
    <>
      <Typography
        component="span"
        variant="body2"
        sx={{ width: { xs: 44, sm: 52 }, flexShrink: 0, fontWeight: 600, lineHeight: 1.2, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere', color: done ? 'text.secondary' : 'text.primary' }}
      >
        {time || ''}
      </Typography>
      <Glyph icon={icon} tone={glyphTone} />
      <Box sx={{ minWidth: 0, flexGrow: 1 }}>
        <Typography component="span" variant="body1" sx={{ display: 'block', fontWeight: 600, overflowWrap: 'anywhere', color: done ? 'text.secondary' : 'text.primary' }}>{title}</Typography>
        {meta && <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>{meta}</Typography>}
        {stripe}
        {badges.length > 0 && (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
            {badges.map((badge) => <StatusBadge key={badge.label} status={badge.status} label={badge.label} wrap />)}
          </Box>
        )}
      </Box>
    </>
  );
  // Explicit cells: auto-placement would seat the actions and the tick first and push the line to the right.
  const mainSx = { gridColumn: 1, gridRow: 1, display: 'flex', alignItems: 'center', gap: { xs: 1, sm: 1.25 }, minWidth: 0, py: 1, pl: { xs: 1, sm: 1.5 }, pr: 0.5, textAlign: 'left', borderRadius: 1 };

  return (
    <Box
      data-testid="planning-line"
      data-done={done ? 'true' : 'false'}
      {...rest}
      sx={(t) => ({
        bgcolor: done ? 'transparent' : 'background.paper',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        mb: 1,
        transition: t.transitions.create(['background-color', 'border-color'], { duration: 150, easing: 'ease-out' }),
        '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
      })}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr) auto', sm: 'minmax(0, 1fr) auto auto' }, alignItems: 'center', columnGap: 0.5 }}>
        {pressable ? (
          <ButtonBase
            onClick={lineFolds ? toggle : onClick}
            {...(lineFolds ? { 'aria-expanded': open, ...(open && { 'aria-controls': detailId }) } : {})}
            sx={{ ...mainSx, width: '100%', justifyContent: 'flex-start', ...FOCUS_SX }}
          >
            {main}
          </ButtonBase>
        ) : (
          <Box sx={mainSx}>{main}</Box>
        )}
        {actions && (
          <Box sx={{ gridColumn: { xs: '1 / -1', sm: 2 }, gridRow: { xs: 2, sm: 1 }, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', pr: { xs: 0.5, sm: 0 }, pb: { xs: 0.5, sm: 0 } }}>
            {actions}
          </Box>
        )}
        {ticks.length > 0 && (
          <Box sx={{ gridColumn: { xs: 2, sm: 3 }, gridRow: 1, display: 'flex', alignItems: 'flex-start', pr: 0.5 }}>
            {ticks.map((tick) => <Tick key={tick.label} tick={tick} caption={ticks.length > 1 ? tick.caption : undefined} />)}
          </Box>
        )}
      </Box>
      {status && <Box sx={{ ...detailInset, pb: 1, '&:empty': { display: 'none' } }}>{status}</Box>}
      {rowFolds && (
        <ButtonBase
          onClick={toggle}
          aria-expanded={open}
          {...(open && { 'aria-controls': detailId })}
          sx={{ ...detailInset, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, minHeight: 44, borderTop: '1px solid', borderColor: 'divider', textAlign: 'left', ...FOCUS_SX }}
        >
          <Typography variant="body2" color="text.secondary">{detailSummary}</Typography>
          <ExpandMoreIcon
            aria-hidden="true"
            sx={{ color: 'text.secondary', transition: reduceMotion ? 'none' : `transform 200ms ${EXPAND_EASING}`, transform: open ? 'rotate(180deg)' : 'none' }}
          />
        </ButtonBase>
      )}
      {Boolean(detail) && !foldable && (
        <Box sx={{ borderTop: '1px solid', borderColor: 'divider', mx: { xs: 1, sm: 1.5 }, py: 1, pl: { xs: 0, sm: '64px' } }}>{detail}</Box>
      )}
      {foldable && (
        <Collapse in={open} timeout={reduceMotion ? 0 : 200} easing={EXPAND_EASING} unmountOnExit>
          <Box
            id={detailId}
            sx={{ ...(rowFolds ? {} : { borderTop: '1px solid', borderColor: 'divider' }), ...detailInset, py: 1 }}
          >
            {detail}
          </Box>
        </Collapse>
      )}
    </Box>
  );
}
