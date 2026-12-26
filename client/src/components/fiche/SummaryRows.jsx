/**
 * SummaryRows — the primitives of a booking fiche's « Résumé tarifaire » card (reservation fiche, session fiche),
 * so both summaries read and behave alike. specs/resources/outside-booking-fiche-page.md rules 22-23, 27.
 * They print figures the server computed; nothing here adds up anything.
 *
 * - `SummaryCard`        sticky side column + card + « Résumé tarifaire » title + subtitle + held notice + children
 *     title?, subtitle, held? (the fiche is not the server's: per-line controls take no click), heldReason?,
 *     topNotice?, children
 * - `SummaryRow`         `label … amount` line. label, amount (number, printed in absolute value), sign? (« − » / « + »),
 *                        strong? (the total's weight), color? (palette colour of the amount), pt? (top padding),
 *                        coverage? (the server's `{ lineId, state, settledCents, totalCents, payments }` of the line: see `CoverageFrame`)
 * - `CoverageFrame`      wraps any line of a summary with what paid it (specs/payments/fiche-payment-coverage.md rules 7-9): a paid line on `success.soft`, its amount in
 *                        `success.text` (the amount carries `className="coverage-amount"`), a muted caption naming its payments (« CB · 12/12 »), « 20,00 € sur 35,00 € » when only
 *                        part is paid; with a payment picked in `PaymentCoverageChips` the lines it paid are outlined, the others muted. coverage? (null → children as they are), captionPrefix? (words that open the one caption line, « 2 nuits » → « 2 nuits · 20,00 € sur 35,00 € · CB · 12/12 »;
 *                        alone when nothing covers the line), children
 * - `CoverageContext`    `{ selected: { paymentKey, lineIds } | null, select(payment) }` — provided by `SummaryCard`, read by `CoverageFrame` and `PaymentCoverageChips`
 * - `SummaryGroupLabel`  the small upper-case caption of a group (« Options »)
 * - `OfferButton`        the « Offrir » / « ✓ Offert » toggle of a line. offered, onClick, label? (e.g. « Comprise »),
 *                        disabled? (pass the held flag: `HeldContext` value of the summary)
 * - `OfferedAmount`      a line's amount, struck through and dimmed when `offered`. amount
 * - `HeldContext`        true while the fiche is held; per-line controls read it
 */
import React, { createContext, useContext, useMemo, useState } from 'react';
import { Box, Button, Card, Typography } from '@mui/material';
import { formatCurrency } from '../../utils/formatters';

// specs/pricing/pricing-components.md rule 101 (reading 2026-11-17, loop t16 UI16-1) — while the fiche is not the server's, every
// per-line control of the summary reads and takes no click: one flag, read by each control.
export const HeldContext = createContext(false);

// specs/payments/fiche-payment-coverage.md rule 9 — the payment picked in the chips of the summary (local state, nothing is written).
export const CoverageContext = createContext({ selected: null, select: () => {} });

const dayMonth = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().slice(0, 2).join('/') : '');
export const paymentWords = (payment) => [payment.label, dayMonth(payment.paidAt)].filter(Boolean).join(' · ');

const MOTION = { transition: 'background-color 150ms ease-out, opacity 150ms ease-out, outline-color 150ms ease-out', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } };

export function CoverageFrame({ coverage, captionPrefix = null, children }) {
  const { selected } = useContext(CoverageContext);
  if (!coverage) {
    return captionPrefix ? (<>{children}<Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{captionPrefix}</Typography></>) : children;
  }
  const paid = coverage.state === 'paid';
  const partial = coverage.state === 'partial';
  const picked = Boolean(selected) && selected.lineIds.includes(coverage.lineId);
  const muted = Boolean(selected) && !picked;
  const words = coverage.payments.map(paymentWords).join(' + ');
  return (
    <Box
      data-coverage={coverage.state}
      data-picked={picked || undefined}
      sx={(t) => ({
        mx: -1,
        px: 1,
        py: paid || partial ? 0.5 : 0,
        borderRadius: 1,
        bgcolor: paid ? t.palette.success.soft : 'transparent',
        outline: '1px solid',
        outlineColor: picked ? t.palette.success.main : 'transparent',
        opacity: muted ? 0.45 : 1,
        '& .coverage-amount': paid ? { color: t.palette.success.text } : {},
        ...MOTION,
      })}
    >
      {children}
      {(paid || partial || captionPrefix) && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
          {captionPrefix}
          {captionPrefix && (partial || words) ? ' · ' : null}
          {partial ? `${formatCurrency(coverage.settledCents / 100)} sur ${formatCurrency(coverage.totalCents / 100)}` : null}
          {partial && words ? ' · ' : null}
          {words}
        </Typography>
      )}
    </Box>
  );
}

export function SummaryCard({ title = 'Résumé tarifaire', subtitle, held = false, heldReason = null, topNotice = null, children }) {
  const [selected, setSelected] = useState(null);
  const picking = useMemo(() => ({
    selected,
    select: (payment) => setSelected((now) => (now && now.paymentKey === payment.paymentKey ? null : { paymentKey: payment.paymentKey, lineIds: payment.lineIds })),
  }), [selected]);
  return (
    <CoverageContext.Provider value={picking}>
      <HeldContext.Provider value={held}>
        <Box
          sx={{
            // Beside the form from lg (the fiche's two-column breakpoint), in the page flow below it.
            position: { xs: 'static', lg: 'sticky' },
            top: { lg: 148 },
            // Desktop: the summary becomes its own scroll area so the wheel/trackpad scrolls inside the
            // panel rather than the page when the cursor sits over it. We leave the mobile flow alone
            // (`xs` keeps the natural page scroll).
            // 200px: the panel's top at scroll 0 (action bar + page header), so its footer is in view before the page scrolls.
            maxHeight: { lg: 'calc(100vh - 200px - 16px)' },
            overflowY: { lg: 'auto' },
            // Hint browsers/scroll-snap engines to keep the inner scroll independent of the page.
            overscrollBehavior: 'contain',
          }}
        >
          {/* overflow visible: Card's default `hidden` would become the scroll container a sticky footer sticks to */}
          <Card variant="outlined" sx={{ bgcolor: 'background.paper', p: 2, overflow: 'visible' }}>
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
    </CoverageContext.Provider>
  );
}

export function SummaryRow({ label, amount, sign = '', strong = false, color, pt = false, coverage = null }) {
  return (
    <CoverageFrame coverage={coverage}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, ...(pt ? { pt: 0.5 } : {}) }}>
        <Typography variant={strong ? 'subtitle2' : 'body2'} color={strong ? 'text.primary' : 'text.secondary'} sx={{ minWidth: 0, overflowWrap: 'anywhere', ...(strong ? { fontWeight: 700 } : {}) }}>{label}</Typography>
        {/* sign + amount kept on a single line for readability (no wrap in the narrow column). */}
        <Typography className="coverage-amount" variant={strong ? 'subtitle2' : 'body2'} sx={{ fontWeight: strong ? 700 : 600, color: color || 'inherit', whiteSpace: 'nowrap' }}>{sign}{formatCurrency(Math.abs(amount))}</Typography>
      </Box>
    </CoverageFrame>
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
      className="coverage-amount"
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
