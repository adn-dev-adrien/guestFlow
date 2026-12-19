/**
 * DayNumberLink — the number of a calendar day as a link to that day in the planning's « À faire » view
 * (specs/planning/planning-two-views.md rule 6). A real anchor (address, middle click, keyboard) whose plain click
 * opens the day without reaching the cell around it: pressing it never starts a drag nor opens a stay.
 *
 * Props:
 *   date      'YYYY-MM-DD'      the day, for the accessible name
 *   href      string            the address of that day in « À faire »
 *   onOpen    () => void        in-app navigation
 *   children  ReactNode         the number (or the day title)
 *   sx?       object            the caller's own typography
 */
import React from 'react';
import { Box } from '@mui/material';
import { OPEN_DAY_ACTION } from '../constants/planningCopy';

export default function DayNumberLink({ date, href, onOpen, children, sx }) {
  const stop = (e) => e.stopPropagation();
  return (
    <Box
      component="a"
      href={href}
      data-day-link={date}
      title={OPEN_DAY_ACTION}
      onMouseDown={stop}
      onClick={(e) => {
        e.stopPropagation();
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
        e.preventDefault();
        onOpen();
      }}
      sx={{ color: 'inherit', textDecoration: 'none', pointerEvents: 'auto', borderRadius: 0.5, '&:hover': { textDecoration: 'underline' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1 }, ...sx }}
    >
      {children}
    </Box>
  );
}
