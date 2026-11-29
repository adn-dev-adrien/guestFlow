// specs/reservations/multi-property-stays.md rules 15, 18 — on a composed stay the summary names the property of each option line and reads the cleanings of
// the properties as ONE « Ménage » line whose detail lists each property's amount, the server's `totalPrice` of each line.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';

import PricingSummary from '../PricingSummary';

const PROPERTY_OPTIONS = [
  { id: 10, title: 'Ménage', price: 90, priceType: 'per_stay', autoOptionType: 'cleaning' },
  { id: 12, title: 'Petit-déjeuner', price: 12, priceType: 'per_person_per_night' },
];
const FORM = {
  startDate: '2099-09-15', endDate: '2099-09-17', finalPrice: 500, customPrice: '',
  platform: 'direct', touristTaxTotal: 0, depositAmount: 150, balanceAmount: 350, cautionAmount: 0,
  depositPaid: 0, balancePaid: 0,
};
const COMPOSITION = { mode: 'multi', optionGroups: [{ propertyId: 1, name: 'La Granja' }, { propertyId: 2, name: 'Aventura Lodge' }] };

function renderSummary(optionLines) {
  return render(
    <PricingSummary
      quote={{
        finalPrice: 500, totalStayPrice: 500, nights: 2, touristTaxTotal: 0, touristTaxOriginalTotal: 0, optionLines, resourceLines: [], composition: COMPOSITION,
      }}
      form={FORM}
      selectedProperty={{ name: 'La Granja' }}
      offeredOptionIds={new Set()}
      propertyOptions={PROPERTY_OPTIONS}
      availableResources={[]}
      parsedTotalPrice={500}
      accommodationDiscountedPriceDisplay="500.00"
      onToggleOptionOffered={vi.fn()}
    />,
  );
}

test('rule 18 — the cleanings of two properties are one « Ménage » line: each property\'s amount in its detail, the sum in the amount column', () => {
  renderSummary([
    { optionId: 10, propertyId: 1, title: 'Ménage', quantity: 1, totalPrice: 90 },
    { optionId: 10, propertyId: 2, title: 'Ménage', quantity: 1, totalPrice: 60 },
  ]);
  const merged = screen.getByTestId('merged-cleaning');
  expect(within(merged).getByText('Ménage')).toBeInTheDocument();
  expect(within(merged).getByText(/La Granja 90,00\s*€ \+ Aventura Lodge 60,00\s*€/)).toBeInTheDocument();
  expect(within(merged).getByText(/150,00\s*€/)).toBeInTheDocument();
});

test('rule 15 — another option line is suffixed with the property it is sold on', () => {
  renderSummary([
    { optionId: 10, propertyId: 1, title: 'Ménage', quantity: 1, totalPrice: 90 },
    { optionId: 12, propertyId: 2, title: 'Petit-déjeuner', quantity: 1, totalPrice: 48 },
  ]);
  expect(screen.getByText('Petit-déjeuner — Aventura Lodge')).toBeInTheDocument();
  expect(screen.getByText('Ménage — La Granja')).toBeInTheDocument();
  expect(screen.queryByTestId('merged-cleaning')).toBeNull();
});
