import React from 'react';
import { render, screen } from '@testing-library/react';

import { ReservationFormProvider } from '../ReservationFormContext';
import ExtrasSection from '../ExtrasSection';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

// specs/payments/cancellation-insurance.md §6.2 — a plugin-priced insurance shows the server's caption, never
// its static tariff of 0.
test('the server caption replaces the static rate of a plugin-priced insurance', () => {
  render(
    <ReservationFormProvider value={makeMockContext({
      propertyOptions: [{
        id: 42, title: 'Assurance annulation', price: 0, priceType: 'per_night', isCancellationInsurance: 1,
        priceCaption: '6,5 % de l’hébergement',
      }],
      displayableResources: [],
      form: { selectedOptions: [{ optionId: 42, quantity: 1, totalPrice: 26 }], customOptions: [], selectedResources: [] },
    })}>
      <ExtrasSection />
    </ReservationFormProvider>,
  );

  expect(screen.getByText('6,5 % de l’hébergement')).toBeInTheDocument();
  expect(screen.queryByText(/par jour/)).not.toBeInTheDocument();
});
