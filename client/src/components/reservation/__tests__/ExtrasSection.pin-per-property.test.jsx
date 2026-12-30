// specs/options/option-pin-per-property.md rule 4 — the same option is pinned on one property's catalogue and folded on the other's:
// the server fills `alwaysVisible` of each property's options from that property's link.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ReservationFormProvider } from '../ReservationFormContext';
import ExtrasSection from '../ExtrasSection';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const PLANCHE = { id: 20, title: 'Planche S', price: 17, priceType: 'per_stay', category: 'Restauration' };
const catalogue = (alwaysVisible) => {
  const breakfast = { id: 30, title: 'Petit déjeuner', price: 12, priceType: 'per_person', category: 'Restauration', alwaysVisible };
  return { options: [breakfast, PLANCHE], groups: { ungrouped: [], groups: [{ category: 'Restauration', options: [breakfast, PLANCHE] }] } };
};
const show = ({ options, groups }) => render(
  <ReservationFormProvider value={makeMockContext({
    propertyOptions: options,
    propertyOptionGroups: groups,
    displayableResources: [],
    setOptionInComplement: () => {},
    setResourceInComplement: () => {},
    setAutoOptionInComplement: () => {},
    form: { selectedOptions: [], customOptions: [], selectedResources: [] },
  })}
  >
    <ExtrasSection />
  </ReservationFormProvider>,
);

test('pinned on the property: the breakfast shows above the fold', () => {
  show(catalogue(1));
  expect(screen.getByText('Petit déjeuner')).toBeInTheDocument();
  expect(screen.queryByText('Planche S')).not.toBeInTheDocument();
});

test('not pinned on the property: the breakfast folds with its category', () => {
  show(catalogue(0));
  expect(screen.queryByText('Petit déjeuner')).not.toBeInTheDocument();
  expect(screen.queryByText('Planche S')).not.toBeInTheDocument();
});
