/**
 * FicheSectionCard — one section card of a booking fiche (reservation fiche, session fiche): outlined card, the
 * fiche's content padding and the `sectionHeader` title, with an optional aside on the title's row.
 * specs/resources/outside-booking-fiche-page.md rules 22-23.
 *
 * `ficheSectionCardSx` / `ficheSectionContentSx` are exported for the sections that draw their own
 * `<Card>` (they receive them through the fiche's form context) so every card of a fiche shares one look.
 *
 * Props:
 *   title?      ReactNode   section title (`sectionHeader` variant); omitted → no header row
 *   aside?      ReactNode   shown on the title's row (« Capacité : 6 personnes », « Actualiser tarifs »)
 *   asidePlacement?  'beside' | 'end'   beside the title, baseline-aligned (default, the capacity) or pushed to the
 *                    row's end, centred (an action button)
 *   children    ReactNode   card body
 *   cardSx?     object      extra sx merged onto the card (e.g. a locked section's look)
 *   contentSx?  object      extra sx merged onto the card content
 *   headerMb?   number      title bottom margin in theme spacing (default 2)
 *   ...rest                 forwarded to the `Card` (data-testid, id, ref…)
 */
import React from 'react';
import { Box, Card, CardContent, Typography } from '@mui/material';

export const ficheSectionCardSx = {
  bgcolor: 'background.paper',
  borderRadius: 2,
  overflow: 'hidden',
};

export const ficheSectionContentSx = {
  p: { xs: 1.5, sm: 2 },
  '&:last-child': { pb: { xs: 1.5, sm: 2 } },
};

export default function FicheSectionCard({ title, aside, asidePlacement = 'beside', children, cardSx, contentSx, headerMb = 2, ...rest }) {
  return (
    <Card variant="outlined" sx={{ ...ficheSectionCardSx, ...cardSx }} {...rest}>
      <CardContent sx={{ ...ficheSectionContentSx, ...contentSx }}>
        {title && aside ? (
          <Box sx={asidePlacement === 'end'
            ? { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mb: headerMb }
            : { display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1, mb: headerMb }}>
            <Typography variant="sectionHeader" sx={asidePlacement === 'end' ? { mb: 0 } : undefined}>{title}</Typography>
            {aside}
          </Box>
        ) : title ? (
          <Typography variant="sectionHeader" sx={{ mb: headerMb }}>{title}</Typography>
        ) : null}
        {children}
      </CardContent>
    </Card>
  );
}
