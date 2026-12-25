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
  // jsdom ignores media queries: read the rule emotion injected for the footer's class.
  const css = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).map((r) => r.cssText).join('\n');
  expect(css).toMatch(/@media \(min-width:\s*1200px\)[^]*position:\s*sticky/);
  expect(footer).toContainElement(screen.getByTestId('summary-due'));
  expect(footer).toContainElement(screen.getByRole('button', { name: 'Encaisser · Solde 807,20 €' }));
});

test('rule 25 — below lg the summary does not scroll, so the footer is not sticky', () => {
  setViewport(390);
  const quote = { finalPrice: 907.2, totalPrice: 907.2, touristTaxTotal: 0, depositAmount: 100, balanceAmount: 807.2, nightlyBreakdown: [], payments: [] };
  render(
    <PricingSummary
      quote={quote}
      form={{ platform: 'direct', depositAmount: 100, balanceAmount: 807.2 }}
      offeredOptionIds={new Set()}
      onToggleExtraGuestOffered={vi.fn()}
      ledger={{ closing: { label: 'Reste à percevoir', amount: 807.2, tone: 'due' }, nextDueKey: 'balance', rows: [] }}
    />,
  );
  expect(getComputedStyle(screen.getByTestId('summary-closing')).position).not.toBe('sticky');
  expect(css()).not.toMatch(/(^|[^{]\s)position:\s*sticky/);
});
