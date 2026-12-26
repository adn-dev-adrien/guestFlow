// specs/payments/quote-full-or-installments.md rule 31 — a devis offering its installments: no « Acompte 0,00 € », the single payment is « Paiement en une fois ».
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import PricingSummary from '../PricingSummary';
import { setViewport, resetViewport } from './viewportFixture';

afterEach(resetViewport);

const base = { finalPrice: 1934.4, totalPrice: 1934.4, touristTaxTotal: 0, depositAmount: 0, balanceAmount: 1934.4, nightlyBreakdown: [], payments: [] };
const form = { platform: 'direct', depositAmount: 0, balanceAmount: 1934.4, balanceDueDate: '2026-12-27', cautionAmount: 500 }; // date-literal-ok: fixed payload
const view = (quote, f = form) => render(<PricingSummary quote={quote} form={f} offeredOptionIds={new Set()} onToggleExtraGuestOffered={vi.fn()} />);

test('plan offered and no acompte: no « Acompte » line, the amount reads « Paiement en une fois »', () => {
  setViewport(1300);
  view({ ...base, paymentOffer: { full: { amount: 1934.4 }, installments: [{ number: 1 }, { number: 2 }] } });
  expect(screen.queryByText('Acompte')).not.toBeInTheDocument();
  expect(screen.getByText('Paiement en une fois')).toBeInTheDocument();
  expect(screen.queryByText('Solde')).not.toBeInTheDocument();
});

test('no plan offered: « Acompte » and « Solde » stay', () => {
  setViewport(1300);
  view({ ...base, paymentOffer: { full: { amount: 1934.4 }, installments: null } });
  expect(screen.getByText('Acompte')).toBeInTheDocument();
  expect(screen.getByText('Solde')).toBeInTheDocument();
});
