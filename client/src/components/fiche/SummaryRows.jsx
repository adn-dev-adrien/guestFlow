/**
 * SummaryRows — the primitives of a booking fiche's « Résumé tarifaire » card (reservation fiche, session fiche),
 * so both summaries read and behave alike. specs/resources/outside-booking-fiche-page.md rules 22-23, 27.
 * They print figures the server computed; nothing here adds up anything.
 *
 * - `SummaryCard`        sticky side column + card + « Résumé tarifaire » title + subtitle + held notice + children
 *     title?, subtitle, held? (the fiche is not the server's: per-line controls take no click), heldReason?,
 *     topNotice?, children
 * - `SummaryRow`         `label … amount` line. label, amount (number, printed in absolute value), sign? (« − » / « + »),
 *                        strong? (the total's weight), color? (palette colour of the amount), pt? (top padding)
 * - `SummaryGroupLabel`  the small upper-case caption of a group (« Options »)
 * - `OfferButton`        the « Offrir » / « ✓ Offert » toggle of a line. offered, onClick, label? (e.g. « Comprise »),
 *                        disabled? (pass the held flag: `HeldContext` value of the summary)
 * - `OfferedAmount`      a line's amount, struck through and dimmed when `offered`. amount
 * - `HeldContext`        true while the fiche is held; per-line controls read it
 */
import React, { createContext } from 'react';
import { Box, Button, Card, Typography } from '@mui/material';
import { formatCurrency } from '../../utils/formatters';

// specs/pricing/pricing-components.md rule 101 (reading 2026-11-17, loop t16 UI16-1) — while the fiche is not the server's, every
// per-line control of the summary reads and takes no click: one flag, read by each control.
export const HeldContext = createContext(false);

export function SummaryCard({ title = 'Résumé tarifaire', subtitle, held = false, heldReason = null, topNotice = null, children }) {
  return (
    <HeldContext.Provider value={held}>
      <Box
        sx={{
          // Beside the form from lg (the fiche's two-column breakpoint), in the page flow below it.
          position: { xs: 'static', lg: 'sticky' },
          top: { lg: 148 },
          // Desktop: the summary becomes its own scroll area so the wheel/trackpad scrolls inside the
          // panel rather than the page when the cursor sits over it. We leave the mobile flow alone
          // (`xs` keeps the natural page scroll).
          maxHeight: { lg: 'calc(100vh - 148px - 16px)' },
          overflowY: { lg: 'auto' },
          // Hint browsers/scroll-snap engines to keep the inner scroll independent of the page.
          overscrollBehavior: 'contain',
        }}
      >
        <Card variant="outlined" sx={{ bgcolor: 'background.paper', p: 2 }}>
          <Typography variant="sectionHeader" sx={{ mb: 2 }}>
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: held ? 0.5 : 2, overflowWrap: 'anywhere' }}>
            {subtitle}
          </Typography>
          {held && (
            <Typography variant="caption" color="text.secondary" role="status" sx={{ display: 'block', mb: 2 }}>
              {heldReason}
            </Typography>
          )}

          {topNotice}

          {children}
        </Card>
      </Box>
    </HeldContext.Provider>
  );
}

export function SummaryRow({ label, amount, sign = '', strong = false, color, pt = false }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, ...(pt ? { pt: 0.5 } : {}) }}>
      <Typography variant={strong ? 'subtitle2' : 'body2'} color={strong ? 'text.primary' : 'text.secondary'} sx={{ minWidth: 0, overflowWrap: 'anywhere', ...(strong ? { fontWeight: 700 } : {}) }}>{label}</Typography>
      {/* sign + amount kept on a single line for readability (no wrap in the narrow column). */}
      <Typography variant={strong ? 'subtitle2' : 'body2'} sx={{ fontWeight: strong ? 700 : 600, color: color || 'inherit', whiteSpace: 'nowrap' }}>{sign}{formatCurrency(Math.abs(amount))}</Typography>
    </Box>
  );
}

export function SummaryGroupLabel({ children }) {
  return (
    <Typography variant="caption" sx={{ fontWeight: 600, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.5 }}>
      {children}
    </Typography>
  );
}

export function OfferButton({ offered, onClick, label = null, disabled = false }) {
  return (
    <Button
      size="small"
      variant={offered ? 'contained' : 'outlined'}
      color={offered ? 'success' : 'inherit'}
      onClick={onClick}
      disabled={disabled}
      sx={{ minWidth: 60, fontSize: 11, textTransform: 'none' }}
    >
      {label || (offered ? '✓ Offert' : 'Offrir')}
    </Button>
  );
}

export function OfferedAmount({ amount, offered = false }) {
  return (
    <Typography
      variant="body2"
      sx={{
        fontWeight: 600,
        whiteSpace: 'nowrap',
        // Offered and included-in-rate alike: the real price, struck through.
        textDecoration: offered ? 'line-through' : 'none',
        opacity: offered ? 0.6 : 1,
        color: offered ? 'text.secondary' : 'inherit',
      }}
    >
      {formatCurrency(amount)}
    </Typography>
  );
}
