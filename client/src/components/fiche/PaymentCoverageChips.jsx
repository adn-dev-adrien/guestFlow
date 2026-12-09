/**
 * PaymentCoverageChips — the payments of a fiche's « Résumé tarifaire », one chip each; picking one outlines the lines it paid and mutes the others (specs/payments/fiche-payment-coverage.md
 * rule 9). Nothing is written: the selection is the summary's own local state (`CoverageContext`, provided by `SummaryCard`), picking it again clears it. The payments, their dates and the
 * lines they paid are the server's — nothing is added up here.
 *
 * Props:
 *   payments  `[{ paymentKey, label, paidAt, amountCents, lineIds, scope? }]` — `scope` (« Séjour entier », « Taxe de séjour ») qualifies a payment that paid no line: it follows the chip's text in a lighter weight — the server's `summary.payments`, oldest first; empty → nothing is drawn
 *   title?    the group label above the chips (default « Paiements »)
 */
import React, { useContext, useEffect } from 'react';
import { Box, Chip } from '@mui/material';
import { CoverageContext, SummaryGroupLabel, paymentWords } from './SummaryRows';
import { formatCurrency } from '../../utils/formatters';
import { touchHitArea } from '../../utils/touchHitArea';

export default function PaymentCoverageChips({ payments = [], title = 'Paiements' }) {
  const { selected, select } = useContext(CoverageContext);
  // A payment that is no longer there (taken back, the fiche re-read) leaves no selection behind: it would mute every line.
  const gone = Boolean(selected) && !payments.some((payment) => payment.paymentKey === selected.paymentKey);
  useEffect(() => { if (gone) select(selected); }, [gone, select, selected]);
  if (!payments.length) return null;
  return (
    <Box sx={{ display: 'grid', gap: 0.75, pt: 0.5 }}>
      <SummaryGroupLabel>{title}</SummaryGroupLabel>
      <Box role="group" aria-label={title} sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
        {payments.map((payment) => {
          const on = Boolean(selected) && selected.paymentKey === payment.paymentKey;
          return (
            <Chip
              key={payment.paymentKey}
              clickable
              variant="outlined"
              aria-pressed={on}
              label={(
                <>
                  {`${paymentWords(payment)} · ${formatCurrency(payment.amountCents / 100)}`}
                  {payment.scope && <Box component="span" sx={{ color: 'text.secondary', fontWeight: 400 }}>{` · ${payment.scope}`}</Box>}
                </>
              )}
              onClick={() => select(payment)}
              sx={(t) => ({
                fontWeight: on ? 600 : 500,
                bgcolor: on ? t.palette.success.soft : t.palette.background.paper,
                color: on ? t.palette.success.text : t.palette.text.primary,
                borderColor: on ? t.palette.success.main : t.palette.divider,
                '&:hover': { bgcolor: on ? t.palette.success.soft : t.palette.action.hover },
                transition: 'background-color 150ms ease-out, border-color 150ms ease-out',
                '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
                ...touchHitArea,
              })}
            />
          );
        })}
      </Box>
    </Box>
  );
}
