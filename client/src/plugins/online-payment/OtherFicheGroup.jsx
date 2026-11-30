/**
 * OtherFicheGroup — the « Autres fiches » group of the linking dialog (specs/accounting/reconciliation-link-any-fiche.md rules 1–5):
 * one heading per fiche found by the search (client, booking number, property, dates, platform, « Hors période »), and under it the
 * rows of that fiche a credit can be linked to. Page-specific: the rows themselves are drawn by the dialog (`renderRow`), the words
 * and the amounts are the server's.
 *
 * Props: fiches (the server's `otherFiches.items`), renderRow(row, fiche) → node
 */
import React from 'react';
import { Box, Stack, Typography } from '@mui/material';
import { PlatformChip, StatusBadge } from '../sdk';

export default function OtherFicheGroup({ fiches, renderRow }) {
  return (
    <Box>
      {fiches.map((fiche) => {
        const r = fiche.reservation;
        return (
          <Box key={r.id} sx={{ mt: 1.5 }}>
            <Stack direction="row" gap={1} sx={{ justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <Box sx={{ minWidth: 0 }}>
                <Typography component="div" variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                  {r.clientName || 'Client'}{r.reservationNumber ? ` · ${r.reservationNumber}` : ''}
                  <PlatformChip platform={r.platform} sx={{ ml: 1 }} />
                </Typography>
                <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
                  {[r.propertyName, r.datesLabel].filter(Boolean).join(' · ')}
                </Typography>
              </Box>
              {r.outOfPeriod && <StatusBadge status="warning" label="Hors période" />}
            </Stack>
            <Box>{fiche.rows.map((row) => renderRow(row, fiche))}</Box>
          </Box>
        );
      })}
    </Box>
  );
}
