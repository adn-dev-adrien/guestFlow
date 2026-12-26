// specs/reservations/reservation-fiche-declutter.md rule 26 — below lg the sticky bar names « Reste à percevoir », so the summary does not say it again.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import PricingSummary from '../PricingSummary';
import { setViewport, resetViewport } from './viewportFixture';

afterEach(resetViewport);

const quote = { finalPrice: 907.2, totalPrice: 907.2, touristTaxTotal: 0, depositAmount: 100, balanceAmount: 807.2, nightlyBreakdown: [], payments: [] };
const ledger = { closing: { label: 'Reste à percevoir', amount: 807.2, tone: 'due' }, nextDueKey: 'balance', rows: [] };
const collect = { label: 'Encaisser · Solde 807,20 €', onClick: vi.fn() };
const renderSummary = (props) => render(
  <PricingSummary quote={quote} form={{ platform: 'direct', depositAmount: 100, balanceAmount: 807.2 }} offeredOptionIds={new Set()} onToggleExtraGuestOffered={vi.fn()} {...props} />,
);

test('below lg, with something to collect, the summary ends without « Reste à percevoir »', () => {
  setViewport(390);
  renderSummary({ ledger, collect });
  expect(screen.queryByTestId('summary-due')).not.toBeInTheDocument();
});

test('from lg the summary still ends on « Reste à percevoir »', () => {
  setViewport(1300);
  renderSummary({ ledger, collect });
  expect(screen.getByTestId('summary-due')).toHaveTextContent(/Reste à percevoir.*807,20/);
});

test('below lg, with nothing to collect, the closing line stays (the bar carries the total instead)', () => {
  setViewport(390);
  renderSummary({ ledger: { closing: { label: 'Tout est perçu', amount: null, tone: 'done' }, nextDueKey: null, rows: [] }, collect: null });
  expect(screen.getByTestId('summary-due')).toHaveTextContent('Tout est perçu');
});
