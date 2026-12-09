/**
 * ExtraGuestRow — one extra-guest supplement row: label + caption on the left, optional chip, « Offrir » toggle and the amount (struck through when offered) on the right.
 * Generic: the one-property fiche's « Surcoût voyageurs » and the per-property rows of a composed stay (specs/reservations/composed-stay-solo-parity.md rule 5bis) draw it.
 *
 * Props:
 *   label              string|node      the row's title
 *   caption            string|node      the line under it (« 1 pers. au-delà de 10 incluses × 25,00 €/nuit × 2 nuits »)
 *   amount             number           the real amount; struck through and shown beside 0 when `offered`
 *   offered            boolean          the supplement is offered
 *   onToggleOffered    () => void|null  null → no toggle (a part the platform already billed can't be offered)
 *   chip               node|null        a chip beside the label
 *   divider            boolean          a divider above the row (default true; off inside a list that has its own rhythm)
 */
import React, { useContext } from 'react';
import { Box, Divider, Typography } from '@mui/material';
import { HeldContext, OfferButton, OfferedAmount } from './fiche/SummaryRows';

export default function ExtraGuestRow({
  label, caption, amount, offered, onToggleOffered, chip = null, divider = true,
}) {
  const held = useContext(HeldContext);
  return (
    <>
      {divider && <Divider />}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" component="div" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            {label}
            {chip && <Box component="span" sx={{ ml: 1 }}>{chip}</Box>}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>{caption}</Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
          {onToggleOffered && <OfferButton offered={offered} onClick={onToggleOffered} disabled={held} />}
          <OfferedAmount amount={amount} offered={offered} />
        </Box>
      </Box>
    </>
  );
}
