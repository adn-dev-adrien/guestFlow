/**
 * DaySummaryStrip — the home's « Aujourd'hui » strip (specs/planning/dashboard-day-strip-and-key-figures.md rules 6-9): four
 * tiles — arrivals, departures, stays in progress, people on site. Every label, count and caption comes from the server's
 * `daySummary`; the strip only lays them out (four in a row from `sm`, two per row on a phone). No amount: reception sees it.
 *
 * A tile is static, except « Sur place » when its entry carries `stays` (specs/planning/dashboard-on-site-list-and-phone-scroll.md
 * rules 5-9): one stay → the tile opens it; several → it unfolds their list under the strip.
 *
 * Props:
 *   summary      [{ key, label, count, caption, stays? }]   `GET /api/planning/today` → `daySummary`; empty or absent → nothing drawn
 *   onOpenStay?  (reservationId) => void                    omitted → every tile static
 */
import React, { useId, useState } from 'react';
import { Box } from '@mui/material';
import SelectableTile from './SelectableTile';
import OnSiteStaysList from './OnSiteStaysList';

export default function DaySummaryStrip({ summary, onOpenStay }) {
  const listId = useId();
  const [unfolded, setUnfolded] = useState(false);
  const stays = (onOpenStay && summary?.find((item) => item.key === 'guests')?.stays) || [];
  const several = stays.length > 1;
  // A reload that leaves a single stay folds the list for good: it does not come back open with the next arrival.
  if (unfolded && !several) setUnfolded(false);
  const open = unfolded && several;

  if (!summary || summary.length === 0) return null;

  const actionOf = (item) => {
    if (item.key !== 'guests' || stays.length === 0) return {};
    if (!several) return { onClick: () => onOpenStay(stays[0].reservationId), actionName: `${item.label} : ouvrir la réservation` };
    return {
      onClick: () => setUnfolded((v) => !v),
      selected: open,
      controls: open ? listId : undefined,
      actionName: `${item.label} : ${open ? 'masquer' : 'afficher'} le détail`,
    };
  };

  return (
    <Box sx={{ mb: 2 }}>
      <Box
        component="section"
        aria-label="Aujourd'hui"
        data-testid="day-summary-strip"
        sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(4, minmax(0, 1fr))' }, gap: { xs: 1, sm: 1.5 } }}
      >
        {summary.map((item) => (
          <SelectableTile key={item.key} label={item.label} value={String(item.count)} caption={item.caption} {...actionOf(item)} />
        ))}
      </Box>
      {open && (
        // The tile's pointer reaches 9 px under it from `sm`: the panel starts below.
        <Box sx={{ mt: { xs: 1, sm: 1.5 } }}>
          <OnSiteStaysList id={listId} stays={stays} onOpenStay={onOpenStay} />
        </Box>
      )}
    </Box>
  );
}
