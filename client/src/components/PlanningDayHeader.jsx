/**
 * PlanningDayHeader — the header of one planning day (specs/planning/planning-two-views.md rule 11): a serif title on the page
 * background, « Aujourd'hui » in the action green, the task counter as a discreet text (specs/planning/planning-day-task-count.md).
 * It sticks just under the page bar while the day's lines scroll beneath it (specs/planning/dashboard-planning-scroll.md rules 16, 17).
 * Each day is an `h2`.
 *
 * Props:
 *   label   string   the day, as the server wrote it (« mardi 3 novembre »), first letter capitalised
 *   isToday boolean  the title turns `primary` and says « Aujourd'hui »
 *   isPast  boolean  the title is muted
 *   done    number   tasks ticked
 *   total   number   tasks to tick
 *   allDone boolean  every task of the day is ticked: the counter turns `success`
 *
 * The page bar publishes its bottom edge as `--gf-page-bar-bottom`; the header sticks there. The opaque
 * backdrop keeps the lines from showing through.
 */
import React from 'react';
import { Box, Typography } from '@mui/material';
import { visuallyHidden } from '../utils/visuallyHidden';
import { TODAY_ACTION, taskCountLabel } from '../constants/planningCopy';

export default function PlanningDayHeader({ label, isToday, isPast, done, total, allDone }) {
  return (
    <Box
      data-testid="planning-day-header"
      data-tone={isToday ? 'today' : isPast ? 'past' : 'upcoming'}
      sx={{
        position: 'sticky',
        top: 'var(--gf-page-bar-bottom, 64px)',
        zIndex: 3,
        bgcolor: 'background.default',
        display: 'flex',
        alignItems: 'baseline',
        flexWrap: 'wrap',
        columnGap: 1.5,
        pt: 1.5,
        pb: 0.5,
      }}
    >
      <Typography
        component="h2"
        variant="sectionHeader"
        sx={{ color: isToday ? 'primary.main' : isPast ? 'text.secondary' : 'text.primary', '&::first-letter': { textTransform: 'uppercase' } }}
      >
        {label}
        {isToday && <Typography component="span" variant="inherit" sx={{ color: 'primary.main' }}>{` · ${TODAY_ACTION}`}</Typography>}
      </Typography>
      {total > 0 && (
        <Typography
          component="span"
          variant="body2"
          sx={{ color: allDone ? 'success.text' : 'text.secondary', fontVariantNumeric: 'tabular-nums' }}
        >
          <span aria-hidden="true">{`${done}/${total}`}</span>
          <Box component="span" sx={visuallyHidden}>{taskCountLabel(done, total)}</Box>
        </Typography>
      )}
    </Box>
  );
}
