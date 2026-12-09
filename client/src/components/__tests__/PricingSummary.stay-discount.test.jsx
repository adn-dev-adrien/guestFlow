import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

import PricingSummary from '../PricingSummary';

// specs/devis/devis-discount-line.md rule 10 — the stay discount line of the pricing summary: « <label> − X € » in the success colour, immediately
// before « Total du séjour », its words and figure read from the quote; no line when the quote carries none.

const FORM = {
  startDate: '2099-09-15', endDate: '2099-09-17', finalPrice: 270, customPrice: '',
  platform: 'direct', touristTaxTotal: 0, depositAmount: 81, balanceAmount: 189, cautionAmount: 0,
  depositPaid: 0, balancePaid: 0,
};

const STAY_DISCOUNT = { mode: 'percent', value: 10, label: 'Remise fidélité', displayLabel: 'Remise fidélité (10 %)', amount: 30, base: 300 };

function renderSummary(quoteExtra = {}) {
  return render(
    <PricingSummary
      quote={{
        finalPrice: 270, totalStayPrice: 270, nights: 2, touristTaxTotal: 0, touristTaxOriginalTotal: 0, resourceLines: [], optionLines: [],
        summaryCascade: { grossTotal: 270 },
        ...quoteExtra,
      }}
      form={FORM}
      selectedProperty={{ name: 'Villa A' }}
      offeredOptionIds={new Set()}
      propertyOptions={[]}
      availableResources={[]}
      parsedTotalPrice={300}
      accommodationDiscountedPriceDisplay={'300.00'}
      onToggleOptionOffered={vi.fn()}
    />,
  );
}

test('rule 10 — the discount line is printed with its label, a minus sign and the amount, in the success colour', () => {
  renderSummary({ stayDiscount: STAY_DISCOUNT });
  const amount = screen.getByText(/−\s*30,00/);
  expect(amount).toBeInTheDocument();
  expect(amount).toHaveStyle({ color: 'rgb(46, 125, 50)' });
  expect(screen.getByText(/^Remise fidélité \(10\s%\)$/)).toBeInTheDocument();
});

test('rule 10 — the line sits immediately before « Total du séjour »', () => {
  renderSummary({ stayDiscount: STAY_DISCOUNT });
  const label = screen.getByText(/^Remise fidélité \(10\s%\)$/);
  const total = screen.getByText('Total du séjour');
  expect(label.compareDocumentPosition(total) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(label.parentElement.nextElementSibling).toBe(total.parentElement);
});

test('rule 10 — an amount discount without a label reads « Réduction »', () => {
  renderSummary({ stayDiscount: { mode: 'amount', value: 25, label: null, displayLabel: 'Réduction', amount: 25, base: 300 } });
  expect(screen.getByText('Réduction')).toBeInTheDocument();
  expect(screen.getByText(/−\s*25,00/)).toBeInTheDocument();
});

test('rule 10 — a quote without a stay discount prints no line', () => {
  renderSummary();
  expect(screen.queryByText(/−\s*\d/)).toBeNull();
  expect(screen.queryByText(/Réduction/)).toBeNull();
});
