// specs/reservations/composed-stay-shared-options.md rules 12-13 — the doubles and singles of a composed fiche sit in each property's « Linge de lit » line: the server's counts and
// inventory as helper, « Suggéré pour N personnes » until typed, « Tapé à la main » after, the warning under the counters, typing a number goes to that property.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { ReservationFormProvider } from '../ReservationFormContext';
import OptionRow from '../OptionRow';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const LINEN = { id: 11, title: 'Linge de lit', price: 15, priceType: 'per_person', countsAsBedLinen: 1 };
const BEDS = {
  doubleBeds: 3, singleBeds: 1, typed: false, suggestedFor: 6, maxDoubleBeds: 4, maxSingleBeds: 2, suggested: { doubleBeds: 3, singleBeds: 1 },
};

function renderRow(composedBeds, overrides = {}) {
  const ctx = makeMockContext({
    form: { selectedOptions: [{ optionId: 11, quantity: 1, propertyId: 1 }] },
    mandatoryOptionIds: new Set([11]),
    composedBeds,
    ...overrides,
  });
  render(<ReservationFormProvider value={ctx}><OptionRow opt={LINEN} /></ReservationFormProvider>);
  return ctx;
}

test('rule 12 — the counters show under the line with the property\'s inventory as helper', () => {
  renderRow({ ...BEDS, onChange: vi.fn() });
  expect(screen.getByLabelText('Lits doubles')).toHaveValue('3');
  expect(screen.getByLabelText('Lits simples')).toHaveValue('1');
  expect(screen.getByText('4 dans le logement')).toBeInTheDocument();
  expect(screen.getByText('2 dans le logement')).toBeInTheDocument();
});

test('rule 13 — « Suggéré pour 6 personnes » until typed, « Tapé à la main » after', () => {
  renderRow({ ...BEDS, onChange: vi.fn() });
  expect(screen.getByText('Suggéré pour 6 personnes')).toBeInTheDocument();
});

test('rule 13 — a typed count says so, and a number typed goes to that property', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  renderRow({ ...BEDS, typed: true, onChange });
  expect(screen.getByText('Tapé à la main')).toBeInTheDocument();
  const field = screen.getByLabelText('Lits doubles');
  await user.clear(field);
  await user.type(field, '2');
  await user.tab();
  expect(onChange).toHaveBeenLastCalledWith({ doubleBeds: 2 });
});

test('rule 12 — « N personnes sans lit. » is a warning under the counters, not a refusal', () => {
  renderRow({ ...BEDS, note: '2 personnes sans lit.', onChange: vi.fn() });
  expect(screen.getByRole('status')).toHaveTextContent('2 personnes sans lit.');
});

test('a one-property fiche keeps the linen card\'s own bed inputs (no composed counters)', () => {
  renderRow(undefined, { mandatoryOptionIds: undefined, firstEnabledBedLinenOptionId: 11, maxDoubleBeds: 2, maxSingleBeds: 2 });
  expect(screen.queryByTestId('composed-beds')).toBeNull();
  expect(screen.getByText('Configuration des lits')).toBeInTheDocument();
});
