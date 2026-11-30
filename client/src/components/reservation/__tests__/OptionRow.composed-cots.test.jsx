// specs/reservations/composed-stay-shared-options.md rule 16 — the « Lits bébé » counter of a composed fiche sits in the property's card: third counter of its « Linge de lit »
// line, or on its « Lit bébé » row when its catalogue has no linen option; the number, bound, price and note are the server's, typing goes to that property.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { ReservationFormProvider } from '../ReservationFormContext';
import OptionRow from '../OptionRow';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const LINEN = { id: 11, title: 'Linge de lit', price: 15, priceType: 'per_person', countsAsBedLinen: 1 };
const COT = {
  id: 12, title: 'Lit bébé', price: 5, priceType: 'per_stay', autoEnabled: 1, autoOptionType: 'baby_bed', countsAsBedLinen: 0,
};
const BEDS = {
  doubleBeds: 3, singleBeds: 1, typed: false, suggestedFor: 6, maxDoubleBeds: 4, maxSingleBeds: 2, hasLinen: true,
  cots: { value: 2, max: 2, typed: false, price: 5, helper: 'Un par bébé · 5,00 € / lit' },
};

function renderRow(opt, composedBeds) {
  const ctx = makeMockContext({
    form: { selectedOptions: [{ optionId: opt.id, quantity: 1, propertyId: 1 }] },
    mandatoryOptionIds: new Set([11]),
    composedBeds,
  });
  render(<ReservationFormProvider value={ctx}><OptionRow opt={opt} /></ReservationFormProvider>);
}

test('rule 16 — the cot counter is the third counter of the linen line, with the server\'s helper', () => {
  renderRow(LINEN, { ...BEDS, onChange: vi.fn() });
  expect(screen.getByLabelText('Lits bébé')).toHaveValue('2');
  expect(screen.getByText('Un par bébé · 5,00 € / lit')).toBeInTheDocument();
  expect(screen.getByLabelText('Lits doubles')).toBeInTheDocument();
});

test('rule 16 — a number typed goes to that property as babyBeds, and the note of a lowered number replaces the helper', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  renderRow(LINEN, { ...BEDS, cotsNote: 'Ramené à 1 : 1 bébé + 0 enfant ici.', onChange });
  expect(screen.getByText('Ramené à 1 : 1 bébé + 0 enfant ici.')).toBeInTheDocument();
  const field = screen.getByLabelText('Lits bébé');
  await user.clear(field);
  await user.type(field, '1');
  await user.tab();
  expect(onChange).toHaveBeenLastCalledWith({ babyBeds: 1 });
});

test('rule 16 — no counter where the server gave none (nobody it could serve)', () => {
  renderRow(LINEN, { ...BEDS, cots: null, onChange: vi.fn() });
  expect(screen.queryByLabelText('Lits bébé')).toBeNull();
  expect(screen.getByLabelText('Lits doubles')).toBeInTheDocument();
});

test('rule 16 — a property with no linen option has the counter on its « Lit bébé » row, and not twice when it has one', () => {
  renderRow(COT, { ...BEDS, hasLinen: false, onChange: vi.fn() });
  expect(screen.getByTestId('composed-cots')).toBeInTheDocument();
  expect(screen.getByLabelText('Lits bébé')).toHaveValue('2');
});

test('rule 16 — the « Lit bébé » row of a property that has linen carries no counter of its own', () => {
  renderRow(COT, { ...BEDS, onChange: vi.fn() });
  expect(screen.queryByLabelText('Lits bébé')).toBeNull();
});
