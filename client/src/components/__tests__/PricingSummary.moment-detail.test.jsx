// specs/options/option-day-evening-prices.md rules 7, 10 — the summary prints what the server says of a line priced by moment: the units grouped by price, the moment used while unplanned.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

import PricingSummary from '../PricingSummary';

const FORM = {
  startDate: '2099-09-15', endDate: '2099-09-17', finalPrice: 242, customPrice: '', platform: 'direct', touristTaxTotal: 0,
  depositAmount: 0, balanceAmount: 242, cautionAmount: 0, depositPaid: 0, balancePaid: 0, selectedOptions: [{ optionId: 7, quantity: 3 }],
};
const quoteWith = (line) => ({
  finalPrice: 242, totalStayPrice: 200, nights: 2, touristTaxTotal: 0, touristTaxOriginalTotal: 0, resourceLines: [],
  optionLines: [{
    optionId: 7, title: 'Plateau', quantity: 3, billedUnits: 3, unitPrice: 12, totalPrice: 42, ...line,
  }],
});
const show = (line) => render(
  <PricingSummary
    quote={quoteWith(line)}
    form={FORM}
    selectedProperty={{ name: 'La Granja' }}
    offeredOptionIds={new Set()}
    propertyOptions={[{ id: 7, title: 'Plateau', priceType: 'per_stay', price: 12 }]}
    availableResources={[]}
    parsedTotalPrice={242}
    accommodationDiscountedPriceDisplay="200.00"
    onToggleExtraGuestOffered={vi.fn()}
  />,
);

test('a line whose occurrences differ in price prints its units grouped by price', () => {
  show({ priceDetail: [{ label: 'Journée · semaine', count: 2, unitPrice: 12 }, { label: 'Soirée · semaine', count: 1, unitPrice: 18 }] });
  expect(screen.getByTestId('price-detail').textContent.replace(/\s/g, ' ')).toBe('2 × 12,00 € · 1 × 18,00 €');
});

test('an unplanned line says which moment was used', () => {
  show({ toBeScheduled: true, priceMoment: 'Journée · semaine (à planifier)' });
  expect(screen.getByTestId('price-moment')).toHaveTextContent('Journée · semaine (à planifier)');
});

test('a line with nothing to say about its moment prints neither', () => {
  show({});
  expect(screen.queryByTestId('price-detail')).toBeNull();
  expect(screen.queryByTestId('price-moment')).toBeNull();
});
