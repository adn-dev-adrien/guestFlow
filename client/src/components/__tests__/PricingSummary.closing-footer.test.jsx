// specs/reservations/reservation-fiche-declutter.md rule 25 — « Reste à percevoir » and « Encaisser » stay in view at the foot of the summary's own scroll area.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import PricingSummary from '../PricingSummary';
import { setViewport, resetViewport } from './viewportFixture';

afterEach(resetViewport);

test('rule 25 — the closing block (due line + button) is one sticky footer', () => {
  setViewport(1300);
  const quote = { finalPrice: 907.2, totalPrice: 907.2, touristTaxTotal: 0, depositAmount: 100, balanceAmount: 807.2, nightlyBreakdown: [], payments: [] };
  render(
    <PricingSummary
      quote={quote}
      form={{ platform: 'direct', depositAmount: 100, balanceAmount: 807.2 }}
      offeredOptionIds={new Set()}
      onToggleExtraGuestOffered={vi.fn()}
      ledger={{ closing: { label: 'Reste à percevoir', amount: 807.2, tone: 'due' }, nextDueKey: 'balance', rows: [] }}
      collect={{ label: 'Encaisser · Solde 807,20 €', onClick: vi.fn() }}
    />,
  );
  const footer = screen.getByTestId('summary-closing');
  expect(getComputedStyle(footer).position).toBe('sticky');
  expect(getComputedStyle(footer).bottom).toBe('0px');
  expect(footer).toContainElement(screen.getByTestId('summary-due'));
  expect(footer).toContainElement(screen.getByRole('button', { name: 'Encaisser · Solde 807,20 €' }));
});
