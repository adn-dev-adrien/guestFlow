/**
 * FicheLayout — the page frame of a booking fiche (reservation fiche, session fiche): the centred grid
 * (one column, then `minmax(0, 1fr) 320px` from lg), the fiche's input background overrides, the summary
 * column, the history slot, and — below lg — the `StickyTotalBar` that keeps the server's headline figure on
 * screen. specs/resources/outside-booking-fiche-page.md rules 22-23.
 *
 * Props:
 *   children          ReactNode   the left column (section cards)
 *   summary           ReactNode   the summary card; rendered in the right column from lg and in the
 *                                 sheet of the sticky bar below lg
 *   history?          ReactNode   full-width slot under the columns (the `HistoryPanel`); omitted → none
 *   headline?         { label, amount, secondary? }   the server's headline figure; omitted → no sticky bar
 *   action?           { label, onClick }   the filled button the sticky bar carries beside the figure (« Encaisser · … »)
 *   pinTotalOnPhone?  boolean     false → the sticky bar scrolls with the page on a phone (default true)
 *   sheetTitle?       string      accessible name of the sticky bar's sheet (default « Résumé tarifaire »)
 */
import React from 'react';
import { Box } from '@mui/material';
import StickyTotalBar from '../StickyTotalBar';

export default function FicheLayout({ children, summary, history = null, headline = null, action = null, sheetTitle = 'Résumé tarifaire', pinTotalOnPhone = true }) {
  return (
    <>
      <Box
        sx={{
          maxWidth: 1300,
          mx: 'auto',
          px: 2,
          py: 3,
          display: 'grid',
          // Two columns from lg only: at 900 px the form and the summary side by side overflowed the
          // page (specs/design-system/review-2026-10-18-reservations.md rule 6). minmax(0, …) lets a long value
          // ellipsise instead of widening the track.
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 320px' },
          gap: 3,
          '& .MuiOutlinedInput-root': {
            bgcolor: 'background.paper',
          },
          '& .MuiFilledInput-root': {
            bgcolor: 'background.paper',
          },
          '& .MuiInputBase-root.Mui-disabled': {
            bgcolor: 'background.paper',
          },
        }}
      >
        {children}

        {summary}

        {history && (
          <Box sx={{ gridColumn: { xs: '1 / -1', md: '1 / 2' } }}>
            {history}
          </Box>
        )}
      </Box>

      {headline && (
        <StickyTotalBar
          label={headline.label}
          amount={headline.amount}
          secondary={headline.secondary}
          action={action}
          sheetTitle={sheetTitle}
          pinOnPhone={pinTotalOnPhone}
          showBelow="lg"
          // The page padding of the app's main area (App.jsx): flush with the screen's edges and bottom.
          bleed={{ x: { xs: 1.5, sm: 2, md: 3 }, bottom: { xs: 2, md: 3 } }}
        >
          {summary}
        </StickyTotalBar>
      )}
    </>
  );
}
