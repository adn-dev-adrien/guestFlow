/**
 * PlanningLegendToggle — the « Légende » button the two « Occupation » views carry on the right of « Aujourd'hui »
 * (specs/planning/planning-two-views.md rule 19): the colours are learnt once, so the legend stays folded behind it.
 *
 * Props:
 *   open      boolean              the legend below is shown
 *   onToggle  () => void
 *   controls  string               id of the folded legend (aria-controls)
 */
import React from 'react';
import { Button } from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';

export default function PlanningLegendToggle({ open, onToggle, controls }) {
  return (
    <Button
      size="small"
      variant="text"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={controls}
      endIcon={<ExpandMoreIcon sx={{ transition: 'transform 200ms ease-out', transform: open ? 'rotate(180deg)' : 'none', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />}
      sx={{ minHeight: 44 }}
    >
      Légende
    </Button>
  );
}
