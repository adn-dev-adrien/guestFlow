/**
 * PendingChequesBlock — the money the month's journal leaves out (specs/payments/cheque-planned-bank-date.md rule 21): the cheques not credited by
 * the bank yet, muted, under the month's totals. Count, total, lines and where each one opens are the server's.
 *
 * Props:
 *   pending      { count, totalCents, items: [{ label, amountCents, receivedDate, plannedBankDate, chequeNumber, opens }] } | undefined — nothing when empty
 *   canOpen      whether this account may open what a line is about
 */
import React from 'react';
import { Box, Typography } from '@mui/material';
import { formatCurrency, displayDate, ReservationLinkLine } from '../sdk';

export default function PendingChequesBlock({ pending, canOpen }) {
  if (!pending || !pending.count) return null;
  return (
    <Box component="section" data-testid="pending-cheques" sx={{ mb: 3, color: 'text.secondary', px: { xs: 0.5, sm: 1 } }}>
      <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
        {pending.count} chèque{pending.count > 1 ? 's' : ''} en attente d’encaissement : {formatCurrency(pending.totalCents / 100)}
      </Typography>
      {pending.items.map((item, index) => (
        <ReservationLinkLine
          key={`${item.opens}-${index}`}
          to={item.opens || undefined}
          ariaLabel={`Ouvrir ${item.label}`}
          from="/comptabilite"
          disabled={!canOpen || !item.opens}
        >
          <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, columnGap: 2, flexWrap: 'wrap' }}>
            <Typography variant="body2" sx={{ flex: { sm: 1 } }}>{item.label}</Typography>
            <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(item.amountCents / 100)}</Typography>
            <Typography variant="body2">{item.chequeNumber ? `n° ${item.chequeNumber} · ` : ''}reçu le {displayDate(item.receivedDate)}</Typography>
            <Typography variant="body2">{item.plannedBankDate ? `encaissement prévu le ${displayDate(item.plannedBankDate)}` : 'sans date d’encaissement prévue'}</Typography>
          </Box>
        </ReservationLinkLine>
      ))}
    </Box>
  );
}
