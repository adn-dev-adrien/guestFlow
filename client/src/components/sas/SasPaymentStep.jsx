/**
 * SasPaymentStep — the « … à régler » step of an arrival SAS (specs/sas/collect-stay-payment-at-check-in.md §3.2, specs/resources/outside-booking-fiche-page.md rule 31): the amount
 * owed announced in the centre of the page, the section title, the settlement buttons (injected as children) and the caption of the chosen mode. It computes nothing: every figure
 * is handed in, already formatted from the server's answer.
 *
 * Props:
 *   title         « Séjour à régler : » / « Séance à régler : »
 *   amount        the formatted amount (« — » while unknown)
 *   lines         [{ label, text }] — secondary lines under the amount (« Acompte : … »)
 *   notice        ReactNode above the amount (the platform's warning)
 *   sectionTitle  « Règlement du séjour » / « Règlement de la séance »
 *   caption       what the chosen mode means
 *   pending       boolean — no answer yet: the page is `aria-busy`
 *   children      the settlement buttons
 */
import React from 'react';
import { Stack, Typography } from '@mui/material';

export default function SasPaymentStep({
  title, amount, lines = [], notice = null, sectionTitle, caption, pending = false, children,
}) {
  return (
    <Stack spacing={1.5} aria-busy={pending || undefined} data-pending-block={pending ? '' : undefined}>
      {notice}
      {/* Centred under the step's big icon, like the « Code portail » page: the amount IS the page. */}
      <Stack spacing={0.5} sx={{ alignItems: 'center', textAlign: 'center' }}>
        <Typography variant="body1">{title}</Typography>
        {/* Amounts never render in serif — kpiValue is the sans, tabular role. */}
        <Typography variant="kpiValue" sx={{ fontSize: { xs: '2rem', sm: '2.6rem' }, lineHeight: 1.1 }}>{amount}</Typography>
        {lines.length > 0 && (
          <Stack spacing={0.25} sx={{ alignItems: 'center' }}>
            {lines.map((line) => <Typography key={line.label} variant="body2" color="text.secondary">{line.label} : {line.text}</Typography>)}
          </Stack>
        )}
      </Stack>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{sectionTitle}</Typography>
      {children}
      <Typography variant="body2" color="text.secondary">{caption}</Typography>
    </Stack>
  );
}
