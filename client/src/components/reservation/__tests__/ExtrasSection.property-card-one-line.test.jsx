// specs/reservations/multi-property-stays.md rule 38 (loop dec3 hourly-gift-9) — on a quote or a fiche being created, each property's options card is one line with « Modifier »;
// only the lead property's card is open at once. A stored reservation keeps its own fold (reservation-fiche-declutter rule 8).
import React from 'react';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import { ReservationFormProvider } from '../ReservationFormContext';
import ExtrasSection from '../ExtrasSection';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const CLEANING = { id: 10, title: 'Ménage', price: 90, priceType: 'per_stay', autoOptionType: 'cleaning' };
const LINEN = { id: 11, title: 'Linge de lit', price: 15, priceType: 'per_person', countsAsBedLinen: 1 };
const BREAKFAST = { id: 12, title: 'Petit-déjeuner', price: 12, priceType: 'per_person_per_night' };
const GRANJA = { propertyId: 1, name: 'La Granja', persons: 6, defaults: [], catalogue: { options: [CLEANING, LINEN], optionGroups: null } };
const LODGE = { propertyId: 2, name: 'Aventura Lodge', persons: 2, defaults: [], catalogue: { options: [CLEANING, BREAKFAST], optionGroups: null } };

function renderExtras(overrides = {}) {
  const ctx = makeMockContext({
    stayComposed: true, composedLeadId: 1, optionPropertyGroups: [GRANJA, LODGE], mandatoryOptionLines: [], setOptionInComplement: vi.fn(), ...overrides,
  });
  render(<ReservationFormProvider value={ctx}><ExtrasSection /></ReservationFormProvider>);
}
const cardOf = (name) => screen.getAllByTestId('option-property-card').find((c) => within(c).queryByRole('heading', { name }));

test('the lead property is open, the others are one line naming what they carry, « Modifier » opens them', () => {
  renderExtras({ form: { selectedOptions: [{ optionId: 12, quantity: 1, propertyId: 2 }] } });
  expect(within(cardOf('La Granja')).getByRole('switch', { name: 'Ménage' })).toBeInTheDocument();
  const lodge = within(cardOf('Aventura Lodge'));
  expect(lodge.queryByRole('switch')).toBeNull();
  expect(lodge.getByText(/2 personnes · Petit-déjeuner/)).toBeInTheDocument();
  fireEvent.click(lodge.getByRole('button', { name: 'Modifier' }));
  expect(lodge.getByRole('switch', { name: 'Petit-déjeuner' })).toBeChecked();
  expect(lodge.getByRole('button', { name: 'Replier' })).toBeInTheDocument();
});

test('a stored reservation keeps its own fold: no « Modifier » on the cards', () => {
  renderExtras({ reservationId: 5 });
  expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull();
});
