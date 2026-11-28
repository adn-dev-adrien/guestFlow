// specs/devis/devis-accept-to-reservation.md rule 11 — a bath session needs a reservation: the sessions
// picker the hourly-resources plugin draws under a resource line is hidden on a devis, shown on a stay.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

import ExtrasSection from '../ExtrasSection';
import { ReservationFormProvider } from '../ReservationFormContext';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../plugins/sdk/useSlot', () => ({
  useSlot: (name) => (name !== 'reservation.resourceLine' ? [] : [
    { key: 'sessions', pluginId: 'hourly-resources', appliesTo: (_r, { isDevis } = {}) => !isDevis, Component: () => <div>Sessions picker</div> },
    { key: 'stock', pluginId: 'guest-app', appliesTo: () => true, Component: () => <div>Stock : épuisé</div> },
  ]),
}));
vi.mock('../../../plugins/sdk/Slot', () => ({ Contribution: ({ children }) => <>{children}</> }));

const BAIN = {
  id: 2, name: 'Bain nordique', price: 30, priceType: 'per_hour', available: 1,
  showsPlanningCard: 1, isComplex: true, freeMinutes: 0, slotDuration: 60, minimumUsageMinutes: 60, openTime: '11:00', closeTime: '22:00',
};

function renderWith(isDevisMode) {
  const context = makeMockContext({
    displayableResources: [BAIN], isDevisMode,
    form: { selectedResources: [{ resourceId: 2, quantity: 1, totalPrice: 30, sessions: [] }] },
  });
  render(<ReservationFormProvider value={context}><ExtrasSection /></ReservationFormProvider>);
}

test('a stay shows the sessions picker under a sold bath', () => {
  renderWith(false);
  expect(screen.getByText('Sessions picker')).toBeInTheDocument();
});

test('a devis never shows it', () => {
  renderWith(true);
  expect(screen.getByLabelText(/Heures/i)).toBeInTheDocument();
  expect(screen.queryByText('Sessions picker')).not.toBeInTheDocument();
});

test('the stock warning stays on a devis resource line', () => {
  renderWith(true);
  expect(screen.getByText('Stock : épuisé')).toBeInTheDocument();
});
