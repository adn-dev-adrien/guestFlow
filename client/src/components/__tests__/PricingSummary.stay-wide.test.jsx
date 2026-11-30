// specs/reservations/composed-stay-shared-options.md rule 11 — in the summary, a line bought for the whole stay reads its title alone, while a property's line keeps
// the property it is sold on.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

import PricingSummary from '../PricingSummary';

const PROPERTY_OPTIONS = [
  { id: 10, title: 'Ménage', price: 90, priceType: 'per_stay', autoOptionType: 'cleaning' },
  { id: 12, title: 'Petit-déjeuner', price: 10, priceType: 'per_person_per_night', stayWide: 1 },
];
const FORM = {
  startDate: '2099-09-15', endDate: '2099-09-17', finalPrice: 500, customPrice: '',
  platform: 'direct', touristTaxTotal: 0, depositAmount: 150, balanceAmount: 350, cautionAmount: 0,
  depositPaid: 0, balancePaid: 0, selectedOptions: [],
};
const COMPOSITION = { mode: 'multi', optionGroups: [{ propertyId: 1, name: 'La Granja' }, { propertyId: 2, name: 'Aventura Lodge' }] };

test('rule 11 — a stay-wide line has no property suffix; a property line keeps its own', () => {
  render(
    <PricingSummary
      quote={{
        finalPrice: 500, totalStayPrice: 500, nights: 2, touristTaxTotal: 0, touristTaxOriginalTotal: 0, resourceLines: [], composition: COMPOSITION,
        optionLines: [
          { optionId: 10, propertyId: 1, title: 'Ménage', quantity: 1, totalPrice: 90 },
          { optionId: 12, stayWide: true, title: 'Petit-déjeuner', quantity: 20, totalPrice: 200 },
        ],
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
  expect(screen.getByText(/^Petit-déjeuner ×20/)).toBeInTheDocument();
  expect(screen.queryByText(/Petit-déjeuner —/)).toBeNull();
  expect(screen.getByText('Ménage — La Granja')).toBeInTheDocument();
});
