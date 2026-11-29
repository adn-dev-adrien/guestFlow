// specs/resources/per-person-equipment.md rule 20 — the equipment of a stay's sessions is one option line written by the server: while the resource that names it is on the stay,
// its row cannot be switched or typed by hand and says « Réglé par les séances. ».
import React from 'react';
import { render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import OptionRow from '../OptionRow';
import { ReservationFormProvider } from '../ReservationFormContext';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const ROBE = { id: 9, title: 'Peignoir', price: 8, priceType: 'per_stay', autoEnabled: 0 };
const BATH = { id: 3, name: 'Bain', equipmentArticleRef: 'option:9' };

function renderRow({ resources, selectedResources }) {
  const ctx = makeMockContext({
    propertyOptions: [ROBE],
    displayableResources: resources,
    form: { selectedOptions: [{ optionId: 9, quantity: 3, totalPrice: 24 }], customOptions: [], selectedResources },
  });
  render(<ReservationFormProvider value={ctx}><OptionRow opt={ROBE} /></ReservationFormProvider>);
}

test('rule 20 — the managed line is read-only and says by what it is settled', () => {
  renderRow({ resources: [BATH], selectedResources: [{ resourceId: 3, quantity: 1 }] });
  expect(screen.getByText('Réglé par les séances.')).toBeInTheDocument();
  expect(screen.getByRole('switch', { name: 'Peignoir' })).toBeDisabled();
  expect(screen.getByLabelText('Qté')).toBeDisabled();
});

test('rule 4 — without the resource on the stay, the article is an ordinary option', () => {
  renderRow({ resources: [BATH], selectedResources: [] });
  expect(screen.queryByText('Réglé par les séances.')).not.toBeInTheDocument();
  expect(screen.getByRole('switch', { name: 'Peignoir' })).toBeEnabled();
  expect(screen.getByLabelText('Qté')).toBeEnabled();
});
